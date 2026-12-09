package config

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLoadPrecedence(t *testing.T) {
	dir := t.TempDir()
	yml := "listen: \":9000\"\nscan_interval: 10m\nlibraries: [/a]\nmulti_user: true\n"
	if err := os.WriteFile(filepath.Join(dir, "config.yaml"), []byte(yml), 0o600); err != nil {
		t.Fatal(err)
	}
	env := map[string]string{
		"QJ_DATA_DIR":      dir,
		"QJ_SCAN_INTERVAL": "5m",
		"QJ_LIBRARIES":     "/books" + string(os.PathListSeparator) + "/comics",
	}
	cfg, err := load(func(k string) string { return env[k] })
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Listen != ":9000" {
		t.Errorf("listen from yaml: got %q", cfg.Listen)
	}
	if cfg.ScanInterval != 5*time.Minute {
		t.Errorf("env must override yaml: got %v", cfg.ScanInterval)
	}
	if len(cfg.Libraries) != 2 || cfg.Libraries[0] != "/books" {
		t.Errorf("libraries: %v", cfg.Libraries)
	}
	if !cfg.MultiUser {
		t.Error("multi_user from yaml")
	}
	if cfg.CacheDir != filepath.Join(dir, "cache") {
		t.Errorf("cache dir: %s", cfg.CacheDir)
	}
}

func TestLoadDefaults(t *testing.T) {
	cfg, err := load(func(k string) string {
		if k == "QJ_DATA_DIR" {
			return t.TempDir()
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Listen != ":8080" || cfg.MultiUser || !cfg.Watch {
		t.Errorf("unexpected defaults: %+v", cfg)
	}
}

func TestLoadBadEnv(t *testing.T) {
	_, err := load(func(k string) string {
		if k == "QJ_SCAN_INTERVAL" {
			return "soon"
		}
		return ""
	})
	if err == nil {
		t.Fatal("expected error for bad duration")
	}
}
