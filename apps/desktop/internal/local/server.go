package local

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// The window loads the Web UI from the engine over loopback HTTP
// (127.0.0.1, a random port). Every request needs this launch's secret: the
// window's first URL carries it as ?qj_desktop=…, which is traded for a
// SameSite=Strict cookie. Other local programs and web pages in a browser
// cannot use the server; requests with a foreign Host header (DNS rebinding)
// are refused as well.
const (
	SecretParam  = "qj_desktop"
	secretCookie = "qj_desktop"
	// ScriptPath is added to every HTML page so the Web UI knows it runs in
	// the desktop app (window.__QINGJIAN_DESKTOP__).
	ScriptPath = "/desktop/desktop.js"
)

// Native is what only the GUI can do. Nil in headless mode. (Importing
// files needs nothing native: the Web UI's file input and drag and drop work
// in every system WebView.)
type Native interface {
	// PickFolder shows the system folder dialog; "" means cancelled.
	PickFolder() (string, error)
	// OpenURL opens a web page in the system browser.
	OpenURL(url string) error
	// HasTray says whether a system tray icon is shown (not every Linux
	// desktop has a tray); close-to-tray needs one.
	HasTray() bool
}

// Server serves one App on loopback.
type Server struct {
	app     *App
	native  Native
	version string
	secret  string
	base    string
	srv     *http.Server
	ln      net.Listener
}

// Serve listens on addr (default 127.0.0.1:0, a random port) and serves the
// Web UI and the API of a in the background.
func Serve(a *App, addr, version string, native Native) (*Server, error) {
	if addr == "" {
		addr = "127.0.0.1:0"
	}
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	if ip := net.ParseIP(host); host != "localhost" && (ip == nil || !ip.IsLoopback()) {
		return nil, fmt.Errorf("local: refusing to listen on %s: only loopback addresses", addr)
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return nil, err
	}
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		_ = ln.Close()
		return nil, err
	}
	s := &Server{app: a, native: native, version: version, secret: hex.EncodeToString(b), ln: ln,
		base: "http://" + ln.Addr().String()}
	s.srv = &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	go func() { _ = s.srv.Serve(ln) }()
	return s, nil
}

// Base is http://127.0.0.1:<port>.
func (s *Server) Base() string { return s.base }

// LaunchURL is the URL the window opens first: route (default "/") with this
// launch's secret, which signs the window in.
func (s *Server) LaunchURL(route string) string {
	if route == "" {
		route = "/"
	}
	sep := "?"
	if strings.Contains(route, "?") {
		sep = "&"
	}
	return s.base + route + sep + SecretParam + "=" + s.secret
}

// URL is an address inside the app once the window holds the cookie.
func (s *Server) URL(route string) string {
	if route == "" {
		route = "/"
	}
	return s.base + route
}

// Close stops the HTTP server.
func (s *Server) Close() error {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	return s.srv.Shutdown(ctx)
}

func (s *Server) hostOK(h string) bool {
	_, port, _ := net.SplitHostPort(s.ln.Addr().String())
	return h == "127.0.0.1:"+port || h == "localhost:"+port || h == "[::1]:"+port
}

func (s *Server) authorized(r *http.Request) bool {
	if c, err := r.Cookie(secretCookie); err == nil && subtle.ConstantTimeCompare([]byte(c.Value), []byte(s.secret)) == 1 {
		return true
	}
	return false
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !s.hostOK(r.Host) {
		http.Error(w, "forbidden host", http.StatusForbidden)
		return
	}
	if v := r.URL.Query().Get(SecretParam); v != "" {
		if subtle.ConstantTimeCompare([]byte(v), []byte(s.secret)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		// Plain HTTP on loopback: Secure would drop the cookie.
		http.SetCookie(w, &http.Cookie{ //nolint:gosec // G124: loopback HTTP, HttpOnly + SameSite=Strict
			Name: secretCookie, Value: s.secret, Path: "/", HttpOnly: true,
			SameSite: http.SameSiteStrictMode})
		q := r.URL.Query()
		q.Del(SecretParam)
		u := url.URL{Path: r.URL.Path, RawQuery: q.Encode()}
		http.Redirect(w, r, u.String(), http.StatusFound)
		return
	}
	if !s.authorized(r) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte("青简桌面端：请从应用窗口打开。\nQingjian desktop: open it from the app window.\n"))
		return
	}
	p := r.URL.Path
	switch {
	case p == ScriptPath:
		s.script(w)
		return
	case strings.HasPrefix(p, "/desktop/api/"):
		s.desktopAPI(w, r)
		return
	case p == "/api/auth/logout":
		// Local mode has no sign-in: keep the session.
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// Every API call is the local user's.
	r.Header.Set("Authorization", "Bearer "+s.app.token)
	if strings.HasPrefix(p, "/api/") {
		s.app.Engine.Handler().ServeHTTP(w, r)
		return
	}
	// Pages get the desktop script tag; take them uncompressed and whole.
	r.Header.Del("Accept-Encoding")
	r.Header.Del("If-None-Match")
	r.Header.Del("If-Modified-Since")
	iw := &injectWriter{w: w}
	s.app.Engine.Handler().ServeHTTP(iw, r)
	iw.finish()
}

// Info is window.__QINGJIAN_DESKTOP__.
type Info struct {
	Version string `json:"version"`
	// Native is false in the headless test server (no dialogs).
	Native  bool   `json:"native"`
	DataDir string `json:"dataDir"`
	// Tray: a system tray icon is shown (close-to-tray can be offered).
	Tray bool `json:"tray"`
}

func (s *Server) info() Info {
	return Info{Version: s.version, Native: s.native != nil, DataDir: s.app.DataDir,
		Tray: s.native != nil && s.native.HasTray()}
}

func (s *Server) script(w http.ResponseWriter) {
	b, _ := json.Marshal(s.info())
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = fmt.Fprintf(w, "window.__QINGJIAN_DESKTOP__=%s;\n", b)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// PickResult answers POST /desktop/api/pick-folder.
type PickResult struct {
	Cancelled bool   `json:"cancelled"`
	Path      string `json:"path,omitempty"`
}

func (s *Server) desktopAPI(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/desktop/api/info":
		writeJSON(w, http.StatusOK, s.info())
	case "/desktop/api/pick-folder":
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		if s.native == nil {
			writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "no native dialogs in headless mode"})
			return
		}
		dir, err := s.native.PickFolder()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, PickResult{Cancelled: dir == "", Path: dir})
	default:
		s.moreAPI(w, r)
	}
}

// injectWriter holds an HTML response and adds the desktop script to its
// <head>; anything else passes straight through.
type injectWriter struct {
	w      http.ResponseWriter
	status int
	html   bool
	buf    bytes.Buffer
	done   bool
}

func (iw *injectWriter) Header() http.Header { return iw.w.Header() }

func (iw *injectWriter) WriteHeader(code int) {
	if iw.status != 0 {
		return
	}
	iw.status = code
	ct := iw.w.Header().Get("Content-Type")
	iw.html = strings.HasPrefix(ct, "text/html") && code == http.StatusOK && iw.w.Header().Get("Content-Encoding") == ""
	if !iw.html {
		iw.w.WriteHeader(code)
	}
}

func (iw *injectWriter) Write(b []byte) (int, error) {
	if iw.status == 0 {
		if iw.w.Header().Get("Content-Type") == "" {
			iw.w.Header().Set("Content-Type", http.DetectContentType(b))
		}
		iw.WriteHeader(http.StatusOK)
	}
	if iw.html {
		return iw.buf.Write(b)
	}
	return iw.w.Write(b)
}

func (iw *injectWriter) Flush() {
	if f, ok := iw.w.(http.Flusher); ok && !iw.html {
		f.Flush()
	}
}

var headClose = []byte("</head>")

func (iw *injectWriter) finish() {
	if !iw.html || iw.done {
		return
	}
	iw.done = true
	body := iw.buf.Bytes()
	tag := []byte(`<script src="` + ScriptPath + `"></script>`)
	if i := bytes.Index(body, headClose); i >= 0 {
		body = append(append(append([]byte{}, body[:i]...), tag...), body[i:]...)
	} else {
		body = append(tag, body...)
	}
	iw.w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	iw.w.Header().Del("ETag")
	iw.w.WriteHeader(iw.status)
	_, _ = iw.w.Write(body)
}
