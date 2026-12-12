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
	"syscall"

	"github.com/bishuan/Qingjian/apps/desktop/internal/local"
	"github.com/bishuan/Qingjian/server/pkg/engine"
)

//go:embed build/appicon.png
var appIcon []byte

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
	fmt.Println("QINGJIAN_URL=" + srv.LaunchURL(route))
	fmt.Println("QINGJIAN_DATA=" + app.DataDir)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	<-ctx.Done()
	return nil
}
