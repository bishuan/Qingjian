package engine

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/files"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/bishuan/Qingjian/server/internal/upload"
)

// Local (single-user, sign-in free) mode for apps that embed the engine, such
// as the desktop app. The server binary never calls these.

// LocalUserName is the account local mode creates on first start.
const LocalUserName = "local"

const (
	settingLocalUser    = "local.user_id"
	settingLocalSession = "local.session_hash"
)

// ErrNotLocal is returned by LocalSession when the data directory already
// has accounts that local mode did not create (a server's data directory).
var ErrNotLocal = errors.New("engine: this data directory belongs to a server with its own accounts")

// LocalSession makes sure the only account of a local data directory exists
// (an admin with a random password nobody types) and returns a fresh session
// token for it. The previous local session is revoked, so tokens do not pile
// up across launches.
func (e *Engine) LocalSession(ctx context.Context) (string, error) {
	u, err := e.localUser(ctx)
	if err != nil {
		return "", err
	}
	if old, err := e.store.Setting(ctx, settingLocalSession); err == nil && old != "" {
		_ = e.store.DeleteSession(ctx, old)
	}
	token, hash, err := auth.NewToken()
	if err != nil {
		return "", err
	}
	if err := e.store.CreateSession(ctx, store.Session{TokenHash: hash, UserID: u.ID,
		ExpiresAt: store.Now() + e.cfg.SessionTTL.Milliseconds()}, "qingjian-desktop"); err != nil {
		return "", err
	}
	if err := e.store.SetSetting(ctx, settingLocalSession, hash); err != nil {
		return "", err
	}
	return token, nil
}

func (e *Engine) localUser(ctx context.Context) (*store.User, error) {
	if id, err := e.store.Setting(ctx, settingLocalUser); err == nil && id != "" {
		if u, err := e.store.UserByID(ctx, id); err == nil {
			return u, nil
		}
	}
	n, err := e.store.CountUsers(ctx)
	if err != nil {
		return nil, err
	}
	if n > 0 {
		return nil, ErrNotLocal
	}
	token, _, err := auth.NewToken() // a random password nobody needs
	if err != nil {
		return nil, err
	}
	hash, err := auth.HashPassword(token)
	if err != nil {
		return nil, err
	}
	u := &store.User{Name: LocalUserName, PasswordHash: hash}
	if err := e.store.CreateFirstAdmin(ctx, u); err != nil {
		return nil, err
	}
	if err := e.store.SetSetting(ctx, settingLocalUser, u.ID); err != nil {
		return nil, err
	}
	return u, nil
}

// ImportedBook is a book that ImportFile added or found on the shelf.
type ImportedBook struct {
	ID     string
	Title  string
	Type   string // novel / pro / comic
	Format string
	// Existed is true when the same content was already on the shelf.
	Existed bool
}

// Route is the Web UI path that opens the book.
func (b *ImportedBook) Route() string {
	if b.Type == "comic" {
		return "/comic/" + b.ID
	}
	return "/read/" + b.ID
}

// ErrUnsupported is returned by ImportFile for a file type the shelf does not take.
var ErrUnsupported = errors.New("engine: unsupported file type")

// ImportFile copies a local file into the upload library (like an upload
// from the Web UI) and indexes it. A file whose content is already on the
// shelf returns that book with Existed set.
func (e *Engine) ImportFile(ctx context.Context, path string) (*ImportedBook, error) {
	if !upload.Allowed(filepath.Ext(path)) {
		return nil, fmt.Errorf("%w: %s", ErrUnsupported, filepath.Base(path))
	}
	f, err := os.Open(path) //nolint:gosec // G304: the user chose this file
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	if st, err := f.Stat(); err != nil {
		return nil, err
	} else if st.IsDir() {
		return nil, fmt.Errorf("%w: %s is a directory", ErrUnsupported, path)
	}
	res, err := e.uploads.Import(ctx, filepath.Base(path), f)
	if err != nil {
		return nil, err
	}
	return &ImportedBook{ID: res.Book.ID, Title: res.Book.Title, Type: res.Book.Type, Format: res.Book.Format,
		Existed: res.Outcome == upload.Exists}, nil
}

// AddLibrary registers a local directory as a library (books stay where they
// are) and starts scanning it. It returns the library ID.
func (e *Engine) AddLibrary(ctx context.Context, dir string) (string, error) {
	lib, err := e.library.Add(ctx, "", dir, "mixed", true)
	if err != nil {
		return "", err
	}
	return lib.ID, nil
}

// Extensions are the file extensions the shelf accepts (lower case, with the dot).
func Extensions() []string { return append([]string(nil), upload.Extensions...) }

// LocalBook is a book of the local shelf as the desktop app needs it.
type LocalBook struct {
	ID    string
	Title string
	Type  string // novel / pro / comic
	// Hash is the SHA-256 of the file (matches the same book on a sync server).
	Hash string
	// ReadAt is when it was last read (unix ms); 0 when never opened.
	ReadAt int64
}

// Route is the Web UI path that opens the book.
func (b *LocalBook) Route() string {
	return (&ImportedBook{ID: b.ID, Type: b.Type}).Route()
}

// LocalBooks lists the local user's shelf (books whose file is present),
// most recently read first, then most recently added.
func (e *Engine) LocalBooks(ctx context.Context) ([]LocalBook, error) {
	u, err := e.localUser(ctx)
	if err != nil {
		return nil, err
	}
	bs, err := e.store.ListBooks(ctx, store.BookFilter{UserID: u.ID})
	if err != nil {
		return nil, err
	}
	out := make([]LocalBook, 0, len(bs))
	for i := range bs {
		b := &bs[i]
		if b.Missing {
			continue
		}
		lb := LocalBook{ID: b.ID, Title: b.Title, Type: b.Type, Hash: b.FileHash}
		if b.Progress != nil {
			lb.ReadAt = b.Progress.UpdatedAt
		}
		out = append(out, lb)
	}
	return out, nil
}

// LocalBookFile is the original file of a local book: its path on disk and
// its file name (for an upload to a sync server).
func (e *Engine) LocalBookFile(ctx context.Context, id string) (path, name string, err error) {
	b, err := e.store.BookByID(ctx, id)
	if err != nil {
		return "", "", err
	}
	if b.Missing {
		return "", "", fmt.Errorf("engine: the file of %q is missing", b.Title)
	}
	p, err := files.BookPath(b)
	if err != nil {
		return "", "", err
	}
	return p, filepath.Base(b.FilePath), nil
}

// LocalChanges notifies (with the new sync cursor) whenever the local user's
// data or a library changes, as the sync event stream does; call cancel to stop.
func (e *Engine) LocalChanges(ctx context.Context) (<-chan int64, func(), error) {
	u, err := e.localUser(ctx)
	if err != nil {
		return nil, nil, err
	}
	ch, cancel := e.broker.Subscribe(u.ID)
	return ch, cancel, nil
}
