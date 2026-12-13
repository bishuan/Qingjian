package main

import (
	"context"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/bishuan/Qingjian/apps/desktop/internal/local"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// recentInTray is how many recently read books the tray menu lists.
const recentInTray = 8

// tray is the system tray icon: show / hide the window, the books read last,
// quit. Not every Linux desktop has a tray (it needs a StatusNotifierItem
// host); without one there is no icon and closing the window quits.
type tray struct {
	app      *application.App
	core     *local.App
	win      *application.WebviewWindow
	srv      *local.Server
	log      *slog.Logger
	icon     *application.SystemTray
	quitting *atomic.Bool

	mu    sync.Mutex
	timer *time.Timer
}

func newTray(app *application.App, core *local.App, win *application.WebviewWindow, srv *local.Server,
	quitting *atomic.Bool, log *slog.Logger) *tray {
	if !trayAvailable() {
		log.Info("desktop: no system tray on this desktop; closing the window quits")
		return nil
	}
	t := &tray{app: app, core: core, win: win, srv: srv, log: log, quitting: quitting}
	t.icon = app.SystemTray.New()
	t.icon.SetIcon(appIcon)
	t.icon.SetTooltip("青简")
	t.icon.OnClick(t.showWindow)
	t.rebuild()
	return t
}

func (t *tray) showWindow() {
	application.InvokeAsync(func() {
		t.win.Show()
		t.win.UnMinimise()
		t.win.Focus()
	})
}

func (t *tray) toggleWindow() {
	application.InvokeAsync(func() {
		if t.win.IsVisible() {
			t.win.Hide()
		} else {
			t.win.Show()
			t.win.UnMinimise()
			t.win.Focus()
		}
	})
}

func (t *tray) quit() {
	t.quitting.Store(true)
	t.app.Quit()
}

// rebuild makes the menu again with the current recent books.
func (t *tray) rebuild() {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	books, err := t.core.RecentBooks(ctx, recentInTray)
	if err != nil {
		t.log.Warn("desktop: tray recent books", "err", err)
	}
	m := application.NewMenu()
	m.Add("显示 / 隐藏窗口").OnClick(func(*application.Context) { t.toggleWindow() })
	m.AddSeparator()
	recent := m.AddSubmenu("最近阅读")
	if len(books) == 0 {
		recent.Add("还没有读过的书").SetEnabled(false)
	}
	for _, b := range books {
		route := b.Route()
		recent.Add(shorten(b.Title, 28)).OnClick(func(*application.Context) {
			application.InvokeAsync(func() {
				t.win.SetURL(t.srv.URL(route))
				t.win.Show()
				t.win.UnMinimise()
				t.win.Focus()
			})
		})
	}
	m.AddSeparator()
	m.Add("退出青简").OnClick(func(*application.Context) { t.quit() })
	application.InvokeAsync(func() { t.icon.SetMenu(m) })
}

// changed rebuilds the menu a moment after the library changed (reading
// moves a book to the top of the recent list).
func (t *tray) changed() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.timer != nil {
		t.timer.Stop()
	}
	t.timer = time.AfterFunc(3*time.Second, t.rebuild)
}

// watch rebuilds the menu on library changes until ctx ends.
func (t *tray) watch(ctx context.Context) {
	ch, cancel, err := t.core.Engine.LocalChanges(ctx)
	if err != nil {
		return
	}
	go func() {
		defer cancel()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ch:
				t.changed()
			}
		}
	}()
}

func shorten(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:n-1]) + "…"
}
