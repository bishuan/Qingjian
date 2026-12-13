package update

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCompare(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"v0.3.1", "v0.3.0", 1},
		{"v0.3.1", "0.3.1", 0},
		{"v0.10.0", "v0.9.9", 1},
		{"v1.0.0", "v1.0.0-rc.1", 1},
		{"v1.0.0-rc.2", "v1.0.0-rc.10", -1},
		{"v1.0.0-beta", "v1.0.0-alpha", 1},
		{"v0.3.1", "v0.3.1-12-g91be39d", -1}, // a build after the tag
		{"v0.3.2", "v0.3.1-12-g91be39d", 1},
		{"v0.3.1", "0.1.0-dev", 1},
		{"garbage", "v0.0.1", -1},
	}
	for _, c := range cases {
		if got := Compare(c.a, c.b); got != c.want {
			t.Errorf("Compare(%q, %q) = %d, want %d", c.a, c.b, got, c.want)
		}
		if got := Compare(c.b, c.a); got != -c.want {
			t.Errorf("Compare(%q, %q) = %d, want %d", c.b, c.a, got, -c.want)
		}
	}
}

func TestCheck(t *testing.T) {
	body := `{"tag_name":"v0.4.0","html_url":"https://github.com/bishuan/Qingjian/releases/tag/v0.4.0"}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("User-Agent") == "" {
			w.WriteHeader(400)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()
	c := New("v0.3.1")
	c.Endpoint = srv.URL
	if c.Last() != nil {
		t.Fatal("result before a check")
	}
	r := c.Check(context.Background())
	if !r.Newer || r.Latest != "v0.4.0" || r.URL != "https://github.com/bishuan/Qingjian/releases/tag/v0.4.0" || r.Error != "" {
		t.Fatalf("%+v", r)
	}
	c.Current = "v0.4.0"
	if r := c.Check(context.Background()); r.Newer {
		t.Fatalf("same version is newer: %+v", r)
	}
	// A page elsewhere is never linked.
	body = `{"tag_name":"v9.0.0","html_url":"https://evil.example/x"}`
	if r := c.Check(context.Background()); r.URL != ReleasesPage || !r.Newer {
		t.Fatalf("%+v", r)
	}
	body = `{"tag_name":"v9.0.0","prerelease":true}`
	if r := c.Check(context.Background()); r.Error == "" || r.Newer {
		t.Fatalf("prerelease: %+v", r)
	}
	srv.Close()
	if r := c.Check(context.Background()); r.Error == "" || r.Newer || c.Last().Error == "" {
		t.Fatalf("offline: %+v", r)
	}
}
