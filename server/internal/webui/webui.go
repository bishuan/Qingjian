// Package webui serves the embedded Web build (apps/web/dist, copied here by
// `make web`) as a single-page app, with a strict Content-Security-Policy.
package webui

import (
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var dist embed.FS

// CSP allows scripts only from our own origin, so scripts inside EPUB
// content (rendered by foliate-js in blob: iframes that inherit this policy)
// never execute. Styles may be inline because book CSS is injected.
// 'wasm-unsafe-eval' lets pdf.js compile its WebAssembly image decoders
// (JPEG 2000, JBIG2); it does not allow eval() of JavaScript.
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' blob:; " +
	"img-src 'self' blob: data:; font-src 'self' blob: data:; media-src 'self' blob:; " +
	"frame-src 'self' blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; " +
	"object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"

func init() {
	// Not in every system mime table; with nosniff a wrong type breaks the
	// PWA manifest and the .ico favicon.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
	_ = mime.AddExtensionType(".ico", "image/x-icon")
}

// Handler serves static files and falls back to index.html for client routes.
func Handler() http.Handler {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	files := http.FileServer(http.FS(sub))
	index, _ := fs.ReadFile(sub, "index.html")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", CSP)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p != "" && p != "index.html" {
			if st, err := fs.Stat(sub, p); err == nil && !st.IsDir() {
				if strings.HasPrefix(p, "assets/") {
					h.Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				files.ServeHTTP(w, r)
				return
			}
			if path.Ext(p) != "" { // a missing asset, not a client route
				http.NotFound(w, r)
				return
			}
		}
		if index == nil {
			h.Set("Content-Type", "text/plain; charset=utf-8")
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = w.Write([]byte("青简 Web UI is not built into this binary. Run `make build` (or `pnpm build` then `make server`).\n"))
			return
		}
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("Cache-Control", "no-cache")
		_, _ = w.Write(index)
	})
}
