package local

import (
	"os"
	"strings"
)

// BypassProxyForLoopback keeps a proxy from the environment away from the
// window's requests to the embedded server: WebKitGTK honours http_proxy,
// and a proxy cannot reach this machine's 127.0.0.1.
func BypassProxyForLoopback() {
	for _, k := range []string{"no_proxy", "NO_PROXY"} {
		_ = os.Setenv(k, withLoopback(os.Getenv(k)))
	}
}

func withLoopback(v string) string {
	have := map[string]bool{}
	for _, h := range strings.Split(v, ",") {
		have[strings.TrimSpace(h)] = true
	}
	out := strings.TrimSpace(v)
	for _, h := range []string{"127.0.0.1", "localhost", "::1"} {
		if have[h] || have["*"] {
			continue
		}
		if out != "" {
			out += ","
		}
		out += h
	}
	return out
}
