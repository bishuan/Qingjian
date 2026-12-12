// Package local is the desktop app's local mode without any GUI code: the
// embedded server core in a per-user data directory, the sign-in free local
// session, importing files given on the command line, and handing them to an
// instance that is already running. The Wails window (package main) and the
// headless test server (--serve) both run on it.
package local

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
)

// AppDirName is the folder under the user's data directory.
const AppDirName = "Qingjian"

// EnvDataDir overrides the data directory (tests, portable installs).
const EnvDataDir = "QINGJIAN_DESKTOP_DATA"

// DataDir returns where the desktop app keeps its library database, the
// imported books and the AI key's master key:
//
//	Linux    $XDG_DATA_HOME/Qingjian (default ~/.local/share/Qingjian)
//	macOS    ~/Library/Application Support/Qingjian
//	Windows  %LOCALAPPDATA%\Qingjian (books are large; not the roaming profile)
func DataDir() (string, error) {
	return dataDir(runtime.GOOS, os.Getenv, os.UserHomeDir, os.UserConfigDir)
}

func dataDir(goos string, getenv func(string) string, home, config func() (string, error)) (string, error) {
	if d := getenv(EnvDataDir); d != "" {
		return filepath.Abs(d)
	}
	switch goos {
	case "linux", "freebsd", "openbsd", "netbsd", "dragonfly":
		if d := getenv("XDG_DATA_HOME"); d != "" && filepath.IsAbs(d) {
			return filepath.Join(d, AppDirName), nil
		}
		h, err := home()
		if err != nil {
			return "", err
		}
		return filepath.Join(h, ".local", "share", AppDirName), nil
	case "windows":
		if d := getenv("LOCALAPPDATA"); d != "" {
			return filepath.Join(d, AppDirName), nil
		}
	}
	c, err := config()
	if err != nil {
		return "", err
	}
	if c == "" {
		return "", errors.New("local: no user data directory")
	}
	return filepath.Join(c, AppDirName), nil
}
