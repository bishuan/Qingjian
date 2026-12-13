package remote

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/bishuan/Qingjian/server/pkg/engine"
	"github.com/bishuan/Qingjian/server/pkg/syncclient"
)

// Book files in connection mode. Replication never copies books: progress
// and notes travel for the books both sides have (matched by content hash).
// On request (or automatically, when the user turned it on) a book only on
// the server is downloaded into the local library, and a book only here is
// uploaded to the server. Either way the copy has the same content, so it
// matches by hash: nothing is duplicated, and the next replication links the
// two and carries their progress and notes.

// Transfer directions and states.
const (
	Download = "download"
	Upload   = "upload"

	TransferQueued  = "queued"
	TransferRunning = "running"
	TransferDone    = "done"
	TransferFailed  = "failed"
)

// Transfer is one book file on its way (GET /desktop/api/sync/transfers).
type Transfer struct {
	// ID is the book on the side it comes from: the server's id for a
	// download, the local id for an upload.
	ID        string `json:"id"`
	Direction string `json:"direction"`
	Title     string `json:"title"`
	State     string `json:"state"`
	// Done and Total are bytes (Total -1: unknown yet).
	Done  int64  `json:"done"`
	Total int64  `json:"total"`
	Error string `json:"error,omitempty"`
	// LocalID is the book in the local library once a download is done.
	LocalID string `json:"localId,omitempty"`
	// Auto: started by the automatic download / upload setting.
	Auto bool  `json:"auto"`
	At   int64 `json:"at"`

	hash   string
	format string
}

// ServerBook is a book only on the server.
type ServerBook struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Authors  []string `json:"authors"`
	Type     string   `json:"type"`
	Format   string   `json:"format"`
	Hash     string   `json:"hash"`
	HasCover bool     `json:"hasCover"`
}

// BooksView is GET /desktop/api/sync/books: which books are where.
type BooksView struct {
	Connected bool `json:"connected"`
	// Remote: books only on the server (downloadable).
	Remote []ServerBook `json:"remote"`
	// LocalOnly: local book ids the server does not have (uploadable).
	LocalOnly []string `json:"localOnly"`
	// Linked: local book ids that are on both sides.
	Linked    []string   `json:"linked"`
	Transfers []Transfer `json:"transfers"`
	// Error: the server's shelf could not be read (offline, signed out).
	Error string `json:"error,omitempty"`
}

// AutoFunc says whether new server books are downloaded and local books
// uploaded without asking (the desktop's settings; both off by default).
type AutoFunc func() (download, upload bool)

type transfers struct {
	mu     sync.Mutex
	list   []*Transfer // newest last
	queue  []*Transfer
	busy   bool
	ctx    context.Context
	cancel context.CancelFunc
	auto   AutoFunc
}

func key(dir, id string) string { return dir + ":" + id }

// SetAuto installs the automatic transfer settings.
func (m *Manager) SetAuto(f AutoFunc) {
	m.tr.mu.Lock()
	m.tr.auto = f
	m.tr.mu.Unlock()
}

// Transfers lists the transfers of this session, newest first.
func (m *Manager) Transfers() []Transfer {
	m.tr.mu.Lock()
	defer m.tr.mu.Unlock()
	out := make([]Transfer, 0, len(m.tr.list))
	for i := len(m.tr.list) - 1; i >= 0; i-- {
		out = append(out, *m.tr.list[i])
	}
	return out
}

func (m *Manager) find(dir, id string) *Transfer {
	for _, t := range m.tr.list {
		if key(t.Direction, t.ID) == key(dir, id) {
			return t
		}
	}
	return nil
}

// Books compares the local library with the server's shelf by content hash.
func (m *Manager) Books(ctx context.Context) (BooksView, error) {
	v := BooksView{Remote: []ServerBook{}, LocalOnly: []string{}, Linked: []string{}, Transfers: m.Transfers()}
	m.mu.Lock()
	ok := m.conn != nil && m.token != ""
	var remote *syncclient.Client
	if ok {
		remote = m.remote()
	}
	m.mu.Unlock()
	if !ok {
		return v, nil
	}
	v.Connected = true
	local, err := m.engine.LocalBooks(ctx)
	if err != nil {
		return v, err
	}
	rbooks, err := remote.Books(ctx)
	if err != nil {
		v.Error = err.Error()
		return v, nil
	}
	have := map[string]bool{}
	for _, b := range rbooks {
		if b.Hash != "" && b.Error == "" {
			have[strings.ToLower(b.Hash)] = true
		}
	}
	mine := map[string]bool{}
	for _, b := range local {
		h := strings.ToLower(b.Hash)
		mine[h] = true
		if h != "" && have[h] {
			v.Linked = append(v.Linked, b.ID)
		} else if h != "" {
			v.LocalOnly = append(v.LocalOnly, b.ID)
		}
	}
	for _, b := range rbooks {
		h := strings.ToLower(b.Hash)
		// An older server lists no hashes: those books cannot be matched, so they are not offered.
		if h == "" || mine[h] || b.Error != "" {
			continue
		}
		mine[h] = true // the same content twice on the server is offered once
		v.Remote = append(v.Remote, ServerBook{ID: b.ID, Title: b.Title, Authors: b.Authors, Type: b.Type,
			Format: b.Format, Hash: h, HasCover: b.HasCover})
	}
	return v, nil
}

// ErrNotConnected: there is no sync server to move books to or from.
var ErrNotConnected = errors.New("没有连接同步服务器")

// StartDownload queues the download of a book only on the server.
func (m *Manager) StartDownload(ctx context.Context, remoteID string) (Transfer, error) {
	return m.start(ctx, Download, remoteID, false, nil)
}

// StartUpload queues the upload of a local book the server does not have.
func (m *Manager) StartUpload(ctx context.Context, localID string) (Transfer, error) {
	return m.start(ctx, Upload, localID, false, nil)
}

// start queues one transfer; v is a fresh Books view (nil: read it now).
func (m *Manager) start(ctx context.Context, dir, id string, auto bool, v *BooksView) (Transfer, error) {
	if v == nil {
		fresh, err := m.Books(ctx)
		if err != nil {
			return Transfer{}, err
		}
		v = &fresh
	}
	if !v.Connected {
		return Transfer{}, ErrNotConnected
	}
	if v.Error != "" {
		return Transfer{}, errors.New(v.Error)
	}
	t := &Transfer{ID: id, Direction: dir, State: TransferQueued, Total: -1, Auto: auto}
	switch dir {
	case Download:
		for _, b := range v.Remote {
			if b.ID == id {
				t.Title, t.hash, t.format = b.Title, b.Hash, b.Format
			}
		}
		if t.hash == "" {
			return Transfer{}, errors.New("这本书已经在本机，或服务器上没有它")
		}
	case Upload:
		only := false
		for _, l := range v.LocalOnly {
			only = only || l == id
		}
		if !only {
			return Transfer{}, errors.New("这本书已经在服务器上，或本机没有它")
		}
		books, err := m.engine.LocalBooks(ctx)
		if err != nil {
			return Transfer{}, err
		}
		for _, b := range books {
			if b.ID == id {
				t.Title, t.hash = b.Title, strings.ToLower(b.Hash)
			}
		}
	}
	return m.enqueue(t), nil
}

// enqueue adds t unless the same book is already waiting or moving (a
// failed or finished transfer is replaced by the new one).
func (m *Manager) enqueue(t *Transfer) Transfer {
	m.tr.mu.Lock()
	defer m.tr.mu.Unlock()
	if old := m.find(t.Direction, t.ID); old != nil {
		if old.State == TransferQueued || old.State == TransferRunning {
			return *old
		}
		for i, x := range m.tr.list {
			if x == old {
				m.tr.list = append(m.tr.list[:i], m.tr.list[i+1:]...)
				break
			}
		}
	}
	t.At = time.Now().UnixMilli()
	m.tr.list = append(m.tr.list, t)
	m.tr.queue = append(m.tr.queue, t)
	if m.tr.ctx == nil {
		m.tr.ctx, m.tr.cancel = context.WithCancel(context.Background())
	}
	if !m.tr.busy {
		m.tr.busy = true
		go m.work()
	}
	return *t
}

// work moves the queued files one at a time.
func (m *Manager) work() {
	for {
		m.tr.mu.Lock()
		if len(m.tr.queue) == 0 {
			m.tr.busy = false
			m.tr.mu.Unlock()
			return
		}
		ctx := m.tr.ctx
		t := m.tr.queue[0]
		m.tr.queue = m.tr.queue[1:]
		t.State, t.At = TransferRunning, time.Now().UnixMilli()
		m.tr.mu.Unlock()

		var localID string
		var err error
		if t.Direction == Download {
			localID, err = m.download(ctx, t)
		} else {
			err = m.upload(ctx, t)
		}

		m.tr.mu.Lock()
		t.At = time.Now().UnixMilli()
		if err != nil {
			t.State, t.Error = TransferFailed, transferError(err)
			m.log.Warn("sync: transfer failed", "direction", t.Direction, "book", t.Title, "err", err)
		} else {
			t.State, t.LocalID, t.Error = TransferDone, localID, ""
			if t.Total < 0 {
				t.Total = t.Done
			}
			m.log.Info("sync: transferred", "direction", t.Direction, "book", t.Title)
		}
		m.tr.mu.Unlock()
		if err == nil {
			m.requestSync() // link the two copies and carry progress and notes
		}
	}
}

func transferError(err error) string {
	var he *syncclient.HTTPError
	switch {
	case errors.Is(err, syncclient.ErrUnauthorized):
		return "登录已失效，请重新连接"
	case errors.As(err, &he) && he.Detail != "":
		return he.Detail
	case errors.Is(err, context.Canceled):
		return "已取消"
	}
	return err.Error()
}

func (m *Manager) progress(t *Transfer) syncclient.Progress {
	return func(done, total int64) {
		m.tr.mu.Lock()
		t.Done, t.Total = done, total
		m.tr.mu.Unlock()
	}
}

func (m *Manager) remoteClient() (*syncclient.Client, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.conn == nil || m.token == "" {
		return nil, ErrNotConnected
	}
	return m.remote(), nil
}

// download fetches the server's file into a temporary directory, checks its
// hash and imports it into the local library (the upload library).
func (m *Manager) download(ctx context.Context, t *Transfer) (string, error) {
	remote, err := m.remoteClient()
	if err != nil {
		return "", err
	}
	base := filepath.Join(m.dir, "transfers")
	if err := os.MkdirAll(base, 0o700); err != nil {
		return "", err
	}
	tmp, err := os.MkdirTemp(base, "download-")
	if err != nil {
		return "", err
	}
	defer func() { _ = os.RemoveAll(tmp) }()
	part := filepath.Join(tmp, "book.part")
	f, err := os.Create(part) //nolint:gosec // G304: our own temporary file
	if err != nil {
		return "", err
	}
	h := sha256.New()
	name, err := remote.Download(ctx, t.ID, io.MultiWriter(f, h), m.progress(t))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", err
	}
	if got := hex.EncodeToString(h.Sum(nil)); got != t.hash {
		return "", fmt.Errorf("文件校验不符（%s…，应为 %s…）", got[:12], t.hash[:min(12, len(t.hash))])
	}
	name = fileName(name, t.Title, t.format)
	final := filepath.Join(tmp, name)
	if err := os.Rename(part, final); err != nil {
		return "", err
	}
	b, err := m.engine.ImportFile(ctx, final)
	if err != nil {
		if errors.Is(err, engine.ErrUnsupported) {
			return "", fmt.Errorf("本机不支持这种文件：%s", name)
		}
		return "", err
	}
	return b.ID, nil
}

// fileName is a safe local file name for a downloaded book with the
// extension of its format.
func fileName(name, title, format string) string {
	// path.Base, not filepath.Base: on Windows "a:b" would be read as a volume.
	name = strings.TrimSpace(path.Base(strings.ReplaceAll(name, "\\", "/")))
	if name == "" || name == "." || name == "/" || strings.HasPrefix(name, ".") {
		name = strings.TrimSpace(title)
	}
	name = strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '_'
		}
		return r
	}, name)
	if r := []rune(name); len(r) > 120 {
		name = string(r[:120])
	}
	if name == "" {
		name = "book"
	}
	if ext := "." + strings.ToLower(format); format != "" && !strings.EqualFold(path.Ext(name), ext) {
		name += ext
	}
	return name
}

// upload streams the local file to the server's shelf.
func (m *Manager) upload(ctx context.Context, t *Transfer) error {
	remote, err := m.remoteClient()
	if err != nil {
		return err
	}
	path, name, err := m.engine.LocalBookFile(ctx, t.ID)
	if err != nil {
		return err
	}
	f, err := os.Open(path) //nolint:gosec // G304: a book of the local library
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	m.progress(t)(0, st.Size())
	res, err := remote.Upload(ctx, name, f, st.Size(), m.progress(t))
	if err != nil {
		return err
	}
	if t.hash != "" && res.Book.Hash != "" && !strings.EqualFold(res.Book.Hash, t.hash) {
		return fmt.Errorf("服务器上的文件校验不符")
	}
	return nil
}

// requestSync asks the live connection for a replication soon.
func (m *Manager) requestSync() {
	m.mu.Lock()
	l := m.live
	m.mu.Unlock()
	if l != nil {
		l.request(DelayRemote)
	}
}

// autoTransfers queues what the automatic settings ask for: every book only
// on the server (download) and every book only here (upload). A book whose
// automatic transfer failed is not retried until the app starts again (the
// user can retry it by hand).
func (m *Manager) autoTransfers(ctx context.Context) {
	m.tr.mu.Lock()
	f := m.tr.auto
	m.tr.mu.Unlock()
	if f == nil {
		return
	}
	down, up := f()
	if !down && !up {
		return
	}
	v, err := m.Books(ctx)
	if err != nil || !v.Connected || v.Error != "" {
		return
	}
	queue := func(dir, id string) {
		m.tr.mu.Lock()
		seen := m.find(dir, id) != nil
		m.tr.mu.Unlock()
		if !seen {
			if _, err := m.start(ctx, dir, id, true, &v); err != nil {
				m.log.Debug("sync: automatic transfer", "direction", dir, "book", id, "err", err)
			}
		}
	}
	if down {
		for _, b := range v.Remote {
			queue(Download, b.ID)
		}
	}
	if up {
		for _, id := range v.LocalOnly {
			queue(Upload, id)
		}
	}
}

// AutoNow runs the automatic transfers once (after the setting was turned on).
func (m *Manager) AutoNow() {
	go m.autoTransfers(context.Background())
}

// stopTransfers cancels the running transfer and drops the queue.
func (m *Manager) stopTransfers() {
	m.tr.mu.Lock()
	if m.tr.cancel != nil {
		m.tr.cancel()
	}
	m.tr.ctx, m.tr.cancel = nil, nil
	for _, t := range m.tr.queue {
		t.State, t.Error = TransferFailed, "已取消"
	}
	m.tr.queue = nil
	m.tr.mu.Unlock()
}
