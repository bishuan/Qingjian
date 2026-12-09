// Command qingjian runs the 青简 self-hosted reader server.
//
//	qingjian            start the server (same as `qingjian serve`)
//	qingjian openapi    print the OpenAPI 3.1 document
//	qingjian version    print the version
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/bishuan/Qingjian/server/pkg/engine"
)

func main() {
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	var err error
	switch cmd {
	case "serve":
		err = serve()
	case "openapi":
		var b []byte
		if b, err = engine.OpenAPI(); err == nil {
			_, err = os.Stdout.Write(b)
		}
	case "version", "--version", "-v":
		fmt.Println("qingjian", engine.Version)
	case "help", "--help", "-h":
		fmt.Println("usage: qingjian [serve|openapi|version]\n\nConfiguration: environment variables QJ_* (see README) override <data dir>/config.yaml.")
	default:
		err = fmt.Errorf("unknown command %q", cmd)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "qingjian:", err)
		os.Exit(1)
	}
}

func serve() error {
	cfg, err := engine.LoadConfig()
	if err != nil {
		return err
	}
	var level slog.Level
	if err := level.UnmarshalText([]byte(strings.ToUpper(cfg.LogLevel))); err != nil {
		level = slog.LevelInfo
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level}))
	slog.SetDefault(log)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	e, err := engine.New(ctx, cfg, log)
	if err != nil {
		return err
	}
	defer func() { _ = e.Close() }()
	if err := e.Start(ctx); err != nil {
		return err
	}

	srv := &http.Server{Addr: cfg.Listen, Handler: e.Handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	errc := make(chan error, 1)
	go func() { errc <- srv.ListenAndServe() }()
	log.Info("qingjian started", "version", engine.Version, "listen", cfg.Listen, "data", cfg.DataDir, "config", cfg.Path)

	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		log.Info("shutting down")
		sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(sctx)
	}
	return nil
}
