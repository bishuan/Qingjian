package main

import (
	"github.com/godbus/dbus/v5"
)

// trayAvailable: a StatusNotifierItem host (the tray of KDE, GNOME with the
// AppIndicator extension, Xfce, Cinnamon, …) is on the session bus. Wails
// would otherwise register an icon nobody shows, and a window closed "to the
// tray" could never come back.
func trayAvailable() bool {
	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		return false
	}
	defer func() { _ = conn.Close() }()
	var has bool
	if err := conn.BusObject().Call("org.freedesktop.DBus.NameHasOwner", 0, "org.kde.StatusNotifierWatcher").Store(&has); err != nil {
		return false
	}
	return has
}
