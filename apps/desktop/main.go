// Command qingjian-desktop is the 青简 desktop app (Wails v3): the Web UI in
// a native window, on the server core running in-process in a per-user data
// directory. Local mode: no sign-in, no server to configure, fully offline.
//
//	qingjian-desktop [book or folder ...]   open the window (and these books)
//	qingjian-desktop --serve 127.0.0.1:PORT headless, for tests in a browser
package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"
	"time"

	"github.com/bishuan/Qingjian/apps/desktop/internal/local"
	"github.com/bishuan/Qingjian/server/pkg/engine"
)

//go:embed build/appicon.png
var appIcon []byte

// errSandbox: the explanation was already shown (ShowSandboxError).
var errSandbox = errors.New("WebKit's sandbox cannot start (see above)")

// executable is this program's path as AppArmor matches it (symlinks resolved).
func executable() string {
	exe, err := os.Executable()
	if err != nil {
		return "qingjian-desktop"
	}
	if r, err := filepath.EvalSymlinks(exe); err == nil {
		exe = r
	}
	return exe
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "qingjian-desktop:", err)
		os.Exit(1)
	}
}

func run() error {
	args, err := local.ParseArgs(os.Args[1:], os.Stderr)
	if errors.Is(err, local.ErrHelp) {
		return nil
	}
	if err != nil {
		return err
	}
	if args.Version {
		fmt.Println("qingjian-desktop", engine.Version)
		return nil
	}
	if args.AppArmorProfile {
		p, err := local.AppArmorProfile(executable())
		if err != nil {
			return err
		}
		fmt.Print(p)
		return nil
	}
	dir := args.DataDir
	if dir == "" {
		if dir, err = local.DataDir(); err != nil {
			return err
		}
	}
	level := slog.LevelInfo
	if os.Getenv("QINGJIAN_DEBUG") != "" {
		level = slog.LevelDebug
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level}))
	slog.SetDefault(log)

	wd, _ := os.Getwd()
	inst, err := local.Claim(dir, local.Message{Args: args.Paths, Dir: wd})
	if errors.Is(err, local.ErrForwarded) {
		log.Info("qingjian-desktop: handed over to the window that is already open")
		return nil
	}
	if err != nil {
		return err
	}
	defer inst.Close()

	// The window needs WebKitGTK's sandbox: say so plainly (and how to fix
	// it) when AppArmor will stop it, rather than crash with SIGTRAP.
	if args.Serve == "" && runtime.GOOS == "linux" {
		var sbErr *local.SandboxError
		if err := local.CheckWebKitSandbox(local.SystemSandboxProbe(), executable()); errors.As(err, &sbErr) {
			local.ShowSandboxError(sbErr)
			return errSandbox
		}
	}

	ctx := context.Background()
	app, err := local.Start(ctx, local.Options{DataDir: dir, Log: log})
	if err != nil {
		return err
	}
	defer func() { _ = app.Close() }()
	route := local.LastRoute(app.Open(ctx, wd, args.Paths))

	if args.Serve != "" {
		return headless(app, inst, args.Serve, route)
	}
	return gui(app, inst, route, log)
}

// headless serves the same handler on a fixed loopback address and prints
// the launch URL (with this launch's secret) for the test browser.
func headless(app *local.App, inst *local.Instance, addr, route string) error {
	srv, err := local.Serve(app, addr, engine.Version, nil)
	if err != nil {
		return err
	}
	defer func() { _ = srv.Close() }()
	inst.Serve(func(m local.Message) {
		if r := local.LastRoute(app.Open(context.Background(), m.Dir, m.Args)); r != "" {
			fmt.Println("QINGJIAN_OPEN=" + srv.URL(r))
		}
	})
	// The update check runs here too (tests point it at a mock with QINGJIAN_UPDATE_URL).
	app.CheckUpdatesLater(context.Background(), time.Second)
	fmt.Println("QINGJIAN_URL=" + srv.LaunchURL(route))
	fmt.Println("QINGJIAN_DATA=" + app.DataDir)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	<-ctx.Done()
	return nil
}
