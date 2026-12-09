// Package config loads server configuration.
//
// Precedence (highest first): environment variables, then the YAML file at
// $QJ_CONFIG (default: <data dir>/config.yaml), then built-in defaults.
package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// Config is the complete server configuration.
type Config struct {
	// Listen is the TCP address the HTTP server binds to.
	Listen string `yaml:"listen"`
	// DataDir holds db.sqlite, cache/ and backups/.
	DataDir string `yaml:"data_dir"`
	// CacheDir defaults to <DataDir>/cache.
	CacheDir string `yaml:"cache_dir"`
	// Libraries are book directories registered automatically on start-up
	// (for example the /books mount in Docker). Libraries can also be
	// added from the web UI.
	Libraries []string `yaml:"libraries"`
	// ScanInterval is the period of the full-library verification scan that
	// backs up fsnotify (network drives on NAS often miss inotify events).
	ScanInterval time.Duration `yaml:"scan_interval"`
	// Watch enables fsnotify watching of library directories.
	Watch bool `yaml:"watch"`
	// MultiUser exposes user management. The default is single-user mode.
	MultiUser bool `yaml:"multi_user"`
	// SessionTTL is how long a login session stays valid.
	SessionTTL time.Duration `yaml:"session_ttl"`
	// SecureCookies marks the session cookie Secure (enable behind HTTPS).
	SecureCookies bool `yaml:"secure_cookies"`
	// LogLevel is one of debug, info, warn, error.
	LogLevel string `yaml:"log_level"`

	// Path is the config file that was read (empty if none).
	Path string `yaml:"-"`
}

// Defaults returns the built-in defaults.
func Defaults() Config {
	return Config{
		Listen:       ":8080",
		DataDir:      "./data",
		ScanInterval: 30 * time.Minute,
		Watch:        true,
		SessionTTL:   30 * 24 * time.Hour,
		LogLevel:     "info",
	}
}

// Load builds a Config from defaults, the YAML file and the environment.
func Load() (Config, error) {
	return load(os.Getenv)
}

func load(getenv func(string) string) (Config, error) {
	cfg := Defaults()

	dataDir := getenv("QJ_DATA_DIR")
	if dataDir == "" {
		dataDir = cfg.DataDir
	}
	path := getenv("QJ_CONFIG")
	if path == "" {
		path = filepath.Join(dataDir, "config.yaml")
	}
	if b, err := os.ReadFile(path); err == nil {
		if err := yaml.Unmarshal(b, &cfg); err != nil {
			return cfg, fmt.Errorf("config: parse %s: %w", path, err)
		}
		cfg.Path = path
	} else if !errors.Is(err, os.ErrNotExist) {
		return cfg, fmt.Errorf("config: read %s: %w", path, err)
	}

	if err := applyEnv(&cfg, getenv); err != nil {
		return cfg, err
	}
	if cfg.CacheDir == "" {
		cfg.CacheDir = filepath.Join(cfg.DataDir, "cache")
	}
	return cfg, cfg.Validate()
}

func applyEnv(cfg *Config, getenv func(string) string) error {
	str := func(key string, dst *string) {
		if v := getenv(key); v != "" {
			*dst = v
		}
	}
	str("QJ_LISTEN", &cfg.Listen)
	str("QJ_DATA_DIR", &cfg.DataDir)
	str("QJ_CACHE_DIR", &cfg.CacheDir)
	str("QJ_LOG_LEVEL", &cfg.LogLevel)
	if v := getenv("QJ_LIBRARIES"); v != "" {
		cfg.Libraries = nil
		for _, p := range strings.Split(v, string(os.PathListSeparator)) {
			if p = strings.TrimSpace(p); p != "" {
				cfg.Libraries = append(cfg.Libraries, p)
			}
		}
	}
	for key, dst := range map[string]*time.Duration{
		"QJ_SCAN_INTERVAL": &cfg.ScanInterval,
		"QJ_SESSION_TTL":   &cfg.SessionTTL,
	} {
		if v := getenv(key); v != "" {
			d, err := time.ParseDuration(v)
			if err != nil {
				return fmt.Errorf("config: %s: %w", key, err)
			}
			*dst = d
		}
	}
	for key, dst := range map[string]*bool{
		"QJ_WATCH":          &cfg.Watch,
		"QJ_MULTI_USER":     &cfg.MultiUser,
		"QJ_SECURE_COOKIES": &cfg.SecureCookies,
	} {
		if v := getenv(key); v != "" {
			b, err := strconv.ParseBool(v)
			if err != nil {
				return fmt.Errorf("config: %s: %w", key, err)
			}
			*dst = b
		}
	}
	return nil
}

// Validate checks the values that would otherwise fail later at runtime.
func (c Config) Validate() error {
	if c.Listen == "" {
		return errors.New("config: listen must not be empty")
	}
	if c.DataDir == "" {
		return errors.New("config: data_dir must not be empty")
	}
	if c.ScanInterval != 0 && c.ScanInterval < time.Minute {
		return errors.New("config: scan_interval must be 0 (disabled) or at least 1m")
	}
	if c.SessionTTL < time.Hour {
		return errors.New("config: session_ttl must be at least 1h")
	}
	return nil
}
