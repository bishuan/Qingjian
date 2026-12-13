// Package update asks GitHub whether a newer 青简 release is out. It only
// tells: the window shows a notice with a link to the release page, and the
// user downloads and installs it themselves (the packages are not signed, so
// the app never replaces itself).
package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DefaultEndpoint is the latest release of the repository.
const DefaultEndpoint = "https://api.github.com/repos/bishuan/Qingjian/releases/latest"

// EnvEndpoint overrides the endpoint (tests).
const EnvEndpoint = "QINGJIAN_UPDATE_URL"

// ReleasesPage is where a notice links when the release has no usable page.
const ReleasesPage = "https://github.com/bishuan/Qingjian/releases/latest"

// releasePrefix is the only kind of link a notice opens.
const releasePrefix = "https://github.com/bishuan/Qingjian/releases/"

// Result is the outcome of the last check.
type Result struct {
	Current string `json:"current"`
	Latest  string `json:"latest,omitempty"`
	// URL is the release page (always under github.com/bishuan/Qingjian/releases/).
	URL string `json:"url,omitempty"`
	// Newer: Latest is a newer version than Current.
	Newer     bool   `json:"newer"`
	CheckedAt int64  `json:"checkedAt"`
	Error     string `json:"error,omitempty"`
}

// Checker checks an endpoint and remembers the last result.
type Checker struct {
	Current  string
	Endpoint string
	HTTP     *http.Client

	mu   sync.Mutex
	last *Result
}

// New makes a checker for this build's version.
func New(current string) *Checker {
	ep := os.Getenv(EnvEndpoint)
	if ep == "" {
		ep = DefaultEndpoint
	}
	return &Checker{Current: current, Endpoint: ep, HTTP: &http.Client{Timeout: 15 * time.Second}}
}

// Last is the result of the last check (nil: none yet).
func (c *Checker) Last() *Result {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.last == nil {
		return nil
	}
	r := *c.last
	return &r
}

// Check asks the endpoint now. A failed check is kept as a result with Error.
func (c *Checker) Check(ctx context.Context) Result {
	r := Result{Current: c.Current, CheckedAt: time.Now().UnixMilli()}
	tag, page, err := c.fetch(ctx)
	if err != nil {
		r.Error = err.Error()
	} else {
		r.Latest, r.URL = tag, page
		r.Newer = Compare(tag, c.Current) > 0
	}
	c.mu.Lock()
	c.last = &r
	c.mu.Unlock()
	return r
}

func (c *Checker) fetch(ctx context.Context) (tag, page string, err error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.Endpoint, nil)
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "qingjian-desktop/"+c.Current)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return "", "", err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("update: %s answered HTTP %d", c.Endpoint, res.StatusCode)
	}
	var rel struct {
		TagName    string `json:"tag_name"`
		HTMLURL    string `json:"html_url"`
		Draft      bool   `json:"draft"`
		Prerelease bool   `json:"prerelease"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&rel); err != nil {
		return "", "", fmt.Errorf("update: %w", err)
	}
	if rel.Draft || rel.Prerelease || parse(rel.TagName) == nil {
		return "", "", errors.New("update: no release version in the answer")
	}
	page = rel.HTMLURL
	if !SafeURL(page) {
		page = ReleasesPage
	}
	return rel.TagName, page, nil
}

// SafeURL says whether a notice may open u: a release page of this project.
func SafeURL(u string) bool {
	return strings.HasPrefix(u, releasePrefix) && !strings.ContainsAny(u, " \t\r\n\"'<>\\")
}

// version is MAJOR.MINOR.PATCH with an optional pre-release; a
// `git describe` suffix (-N-gHASH: N commits after the tag) counts as after it.
type version struct {
	n     [3]int
	pre   string
	after int
}

func parse(s string) *version {
	s = strings.TrimPrefix(strings.TrimSpace(s), "v")
	if i := strings.IndexByte(s, '+'); i >= 0 {
		s = s[:i]
	}
	core, pre, _ := strings.Cut(s, "-")
	parts := strings.Split(core, ".")
	if len(parts) != 3 {
		return nil
	}
	v := &version{}
	for i, p := range parts {
		n, err := strconv.Atoi(p)
		if err != nil || n < 0 {
			return nil
		}
		v.n[i] = n
	}
	// git describe: v1.2.3-4-gabcdef0 or v1.2.3-rc1-4-gabcdef0
	if f := strings.Split(pre, "-"); len(f) >= 2 && strings.HasPrefix(f[len(f)-1], "g") {
		if n, err := strconv.Atoi(f[len(f)-2]); err == nil {
			v.after = n
			pre = strings.Join(f[:len(f)-2], "-")
		}
	}
	v.pre = pre
	return v
}

// Compare orders two versions like semver (-1, 0, 1); a version that does
// not parse is older than any that does.
func Compare(a, b string) int {
	va, vb := parse(a), parse(b)
	switch {
	case va == nil && vb == nil:
		return 0
	case va == nil:
		return -1
	case vb == nil:
		return 1
	}
	for i := range 3 {
		if va.n[i] != vb.n[i] {
			return cmp(va.n[i], vb.n[i])
		}
	}
	if va.pre != vb.pre {
		switch {
		case va.pre == "":
			return 1
		case vb.pre == "":
			return -1
		}
		return comparePre(va.pre, vb.pre)
	}
	return cmp(va.after, vb.after)
}

func comparePre(a, b string) int {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < len(pa) && i < len(pb); i++ {
		na, ea := strconv.Atoi(pa[i])
		nb, eb := strconv.Atoi(pb[i])
		switch {
		case ea == nil && eb == nil:
			if na != nb {
				return cmp(na, nb)
			}
		case ea == nil:
			return -1
		case eb == nil:
			return 1
		default:
			if c := strings.Compare(pa[i], pb[i]); c != 0 {
				return c
			}
		}
	}
	return cmp(len(pa), len(pb))
}

func cmp(a, b int) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}
