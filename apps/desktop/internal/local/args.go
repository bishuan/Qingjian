package local

import (
	"errors"
	"flag"
	"io"
	"strings"
)

// Args are the parsed command line: qingjian-desktop [flags] [book or folder ...].
type Args struct {
	DataDir string
	// Serve runs headless: the same server on this loopback address, no
	// window (end-to-end tests and development in a browser).
	Serve   string
	Version bool
	// AppArmorProfile prints the AppArmor profile for this binary (Linux;
	// see sandbox.go) and exits.
	AppArmorProfile bool
	Paths           []string
}

// ErrHelp is returned for -h / --help after the usage was written.
var ErrHelp = flag.ErrHelp

// ParseArgs parses os.Args[1:]. macOS adds -psn_… when Finder starts an app;
// it is dropped.
func ParseArgs(argv []string, usage io.Writer) (Args, error) {
	var a Args
	fs := flag.NewFlagSet("qingjian-desktop", flag.ContinueOnError)
	fs.SetOutput(usage)
	fs.StringVar(&a.DataDir, "data", "", "data directory (default: the per-user Qingjian folder; env "+EnvDataDir+")")
	fs.StringVar(&a.Serve, "serve", "", "headless: serve on this loopback address (e.g. 127.0.0.1:18090) instead of opening a window")
	fs.BoolVar(&a.Version, "version", false, "print the version")
	fs.BoolVar(&a.AppArmorProfile, "apparmor-profile", false, "Linux: print the AppArmor profile that lets WebKit's sandbox run on Ubuntu 23.10+ (for /etc/apparmor.d/"+AppArmorProfileName+")")
	fs.Usage = func() {
		_, _ = io.WriteString(usage, "usage: qingjian-desktop [flags] [book or folder ...]\n\nBooks (.epub .cbz .cbr .cb7 .pdf .txt .mobi .azw3 .fb2) are imported and opened;\nfolders are added as libraries.\n\n")
		fs.PrintDefaults()
	}
	clean := make([]string, 0, len(argv))
	for _, s := range argv {
		if strings.HasPrefix(s, "-psn_") {
			continue
		}
		clean = append(clean, s)
	}
	if err := fs.Parse(clean); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return a, ErrHelp
		}
		return a, err
	}
	a.Paths = fs.Args()
	return a, nil
}
