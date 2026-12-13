package main

import (
	"context"
	"log/slog"
	"runtime"
	"sync/atomic"
	"time"

	"github.com/bishuan/Qingjian/apps/desktop/internal/local"
	"github.com/bishuan/Qingjian/server/pkg/engine"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// native implements local.Native with Wails dialogs.
type native struct {
	app  *application.App
	tray *atomic.Bool
}

func (n native) OpenURL(url string) error { return n.app.Browser.OpenURL(url) }
func (n native) HasTray() bool            { return n.tray.Load() }

func (n native) PickFolder() (string, error) {
	return n.app.Dialog.OpenFile().
		SetTitle("添加书库文件夹").
		CanChooseFiles(false).
		CanChooseDirectories(true).
		CanCreateDirectories(false).
		PromptForSingleSelection()
}

func gui(core *local.App, inst *local.Instance, route string, log *slog.Logger) error {
	local.BypassProxyForLoopback()
	// quitting: the user asked to quit (tray, menu, ⌘Q), so closing the
	// window must not just hide it.
	var quitting, hasTray atomic.Bool
	app := application.New(application.Options{
		Name:        "青简",
		Description: "开源、可自托管的小说与漫画阅读器",
		Icon:        appIcon,
		Logger:      log,
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		Linux: application.LinuxOptions{ProgramName: "qingjian-desktop"},
		ShouldQuit: func() bool {
			quitting.Store(true)
			return true
		},
	})
	srv, err := local.Serve(core, "", engine.Version, native{app: app, tray: &hasTray})
	if err != nil {
		return err
	}
	defer func() { _ = srv.Close() }()

	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "main",
		Title:            "青简",
		Width:            1280,
		Height:           860,
		MinWidth:         420,
		MinHeight:        520,
		URL:              srv.LaunchURL(route),
		BackgroundColour: application.NewRGB(0xF6, 0xF5, 0xF1),
	})

	// The system tray (when this desktop has one) and close-to-tray, off
	// by default: closing the window quits unless the user turned it on.
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	if t := newTray(app, core, win, srv, &quitting, log); t != nil {
		hasTray.Store(true)
		t.watch(ctx)
	}
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if hasTray.Load() && !quitting.Load() && core.Prefs.Get().CloseToTray {
			win.Hide()
			e.Cancel()
		}
	})
	if runtime.GOOS == "darwin" {
		// The Dock icon brings a hidden window back.
		app.Event.OnApplicationEvent(events.Mac.ApplicationShouldHandleReopen, func(*application.ApplicationEvent) {
			application.InvokeAsync(func() { win.Show(); win.Focus() })
		})
	}
	// Ask GitHub for a newer release once the window is up (unless turned off).
	core.CheckUpdatesLater(ctx, 5*time.Second)

	open := func(dir string, paths []string) {
		r := local.LastRoute(core.Open(context.Background(), dir, paths))
		application.InvokeAsync(func() {
			win.Show()
			win.UnMinimise()
			win.Focus()
			if r != "" {
				win.SetURL(srv.URL(r))
			}
		})
	}
	// A second launch (double click on a book while the app is open).
	inst.Serve(func(m local.Message) { open(m.Dir, m.Args) })
	// macOS hands files to the app as an Apple event, not in argv (on Linux
	// and Windows they arrive as arguments, handled above).
	if runtime.GOOS == "darwin" {
		app.Event.OnApplicationEvent(events.Common.ApplicationOpenedWithFile, func(e *application.ApplicationEvent) {
			if f := e.Context().Filename(); f != "" {
				go open("", []string{f})
			}
		})
	}
	return app.Run()
}
