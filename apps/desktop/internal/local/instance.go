package local

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

// Single instance: the first process listens on a Unix domain socket (also
// available on Windows 10 1803+) next to its data directory. A second launch
// for the same data directory sends it its arguments and exits, so double
// clicking a book while the app is open imports and opens it in the window
// that is already there.

// ErrForwarded is returned by Claim when another instance took the message.
var ErrForwarded = errors.New("local: handed over to the running instance")

// Message is what a second launch hands to the first.
type Message struct {
	Args []string `json:"args"`
	// Dir is the second launch's working directory, for relative paths.
	Dir string `json:"dir"`
}

// Instance is the running (first) instance.
type Instance struct {
	ln   net.Listener
	path string
	once sync.Once
	wg   sync.WaitGroup
}

// SocketPath is the instance socket for a data directory. Socket paths are
// limited to about 100 bytes, so a long data directory uses a hashed name in
// the temporary directory instead.
func SocketPath(dataDir string) string {
	p := filepath.Join(dataDir, "instance.sock")
	if len(p) <= 100 {
		return p
	}
	h := sha256.Sum256([]byte(dataDir))
	return filepath.Join(os.TempDir(), "qingjian-"+hex.EncodeToString(h[:8])+".sock")
}

// Claim makes this process the instance for dataDir, or hands m to the
// instance that already runs and returns ErrForwarded.
func Claim(dataDir string, m Message) (*Instance, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, err
	}
	path := SocketPath(dataDir)
	for attempt := 0; attempt < 3; attempt++ {
		err := send(path, m)
		if err == nil {
			return nil, ErrForwarded
		}
		// Nobody answers: a socket left by a crash, or none at all.
		_ = os.Remove(path)
		ln, lerr := net.Listen("unix", path)
		if lerr == nil {
			if runtime.GOOS != "windows" {
				_ = os.Chmod(path, 0o600)
			}
			return &Instance{ln: ln, path: path}, nil
		}
		// Lost a race with another launch: talk to it on the next round.
		time.Sleep(50 * time.Millisecond)
	}
	return nil, fmt.Errorf("local: cannot claim %s", path)
}

func send(path string, m Message) error {
	c, err := net.DialTimeout("unix", path, time.Second)
	if err != nil {
		return err
	}
	defer func() { _ = c.Close() }()
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	if err := json.NewEncoder(c).Encode(m); err != nil {
		return err
	}
	line, err := bufio.NewReader(c).ReadString('\n')
	if err != nil {
		return err
	}
	if line != "ok\n" {
		return fmt.Errorf("local: instance answered %q", line)
	}
	return nil
}

// Serve accepts messages from later launches until Close; handle runs on
// its own goroutine for each one, after the sender got its answer.
func (i *Instance) Serve(handle func(Message)) {
	i.wg.Add(1)
	go func() {
		defer i.wg.Done()
		for {
			c, err := i.ln.Accept()
			if err != nil {
				return
			}
			_ = c.SetDeadline(time.Now().Add(5 * time.Second))
			var m Message
			if err := json.NewDecoder(bufio.NewReader(c)).Decode(&m); err != nil {
				_ = c.Close()
				continue
			}
			_, _ = c.Write([]byte("ok\n"))
			_ = c.Close()
			i.wg.Add(1)
			go func() {
				defer i.wg.Done()
				handle(m)
			}()
		}
	}()
}

// Close stops listening and removes the socket.
func (i *Instance) Close() {
	i.once.Do(func() {
		_ = i.ln.Close()
		i.wg.Wait()
		_ = os.Remove(i.path)
	})
}
