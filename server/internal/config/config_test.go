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

func TestUploadAndBrowseSettings(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "config.yaml"), []byte("max_upload_size: 500MB\nbrowse_root: /srv\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := load(func(k string) string { return map[string]string{"QJ_DATA_DIR": dir}[k] })
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MaxUploadSize != 500<<20 || cfg.BrowseRoot != "/srv" {
		t.Errorf("yaml: %d %q", cfg.MaxUploadSize, cfg.BrowseRoot)
	}
	cfg, err = load(func(k string) string {
		return map[string]string{"QJ_DATA_DIR": dir, "QJ_MAX_UPLOAD_SIZE": "1.5GiB", "QJ_BROWSE_ROOT": "/mnt",
			"QJ_TTS_CACHE_SIZE": "64MB"}[k]
	})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.MaxUploadSize != 3<<29 || cfg.BrowseRoot != "/mnt" || cfg.TTSCacheSize != 64<<20 {
		t.Errorf("env: %d %q %d", cfg.MaxUploadSize, cfg.BrowseRoot, cfg.TTSCacheSize)
	}
	if d := Defaults(); d.MaxUploadSize != 2<<30 || d.TTSCacheSize != 512<<20 {
		t.Errorf("defaults %d %d", d.MaxUploadSize, d.TTSCacheSize)
	}
	for _, bad := range []map[string]string{{"QJ_MAX_UPLOAD_SIZE": "lots"}, {"QJ_TTS_CACHE_SIZE": "big"}, {"QJ_MAX_UPLOAD_SIZE": "0"}, {"QJ_BROWSE_ROOT": "relative"}} {
		bad["QJ_DATA_DIR"] = t.TempDir()
		if _, err := load(func(k string) string { return bad[k] }); err == nil {
			t.Errorf("expected error for %v", bad)
		}
	}
}

func TestParseByteSize(t *testing.T) {
	for in, want := range map[string]ByteSize{"1024": 1024, "10k": 10 << 10, "2GB": 2 << 30, "500 MB": 500 << 20, "1tib": 1 << 40} {
		if got, err := ParseByteSize(in); err != nil || got != want {
			t.Errorf("%q: %d %v", in, got, err)
		}
	}
	for _, in := range []string{"", "-1", "2XB", "GB"} {
		if _, err := ParseByteSize(in); err == nil {
			t.Errorf("%q should fail", in)
		}
	}
}
