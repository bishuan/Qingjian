//go:build !linux

package main

// trayAvailable: Windows (notification area) and macOS (menu bar) always have one.
func trayAvailable() bool { return true }
