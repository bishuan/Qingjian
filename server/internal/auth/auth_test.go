package auth

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/db"
	"github.com/bishuan/Qingjian/server/internal/store"
)

func TestPasswordRoundTrip(t *testing.T) {
	h, err := HashPassword("correct horse")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "$argon2id$v=19$") {
		t.Fatalf("unexpected hash format %q", h)
	}
	if ok, _ := VerifyPassword("correct horse", h); !ok {
		t.Error("valid password rejected")
	}
	if ok, _ := VerifyPassword("wrong", h); ok {
		t.Error("invalid password accepted")
	}
	if _, err := VerifyPassword("x", "$bcrypt$foo"); !errors.Is(err, ErrBadHash) {
		t.Error("expected ErrBadHash")
	}
}

func newService(t *testing.T) *Service {
	t.Helper()
	d, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return NewService(store.New(d), time.Hour)
}

func TestSetupLoginFlow(t *testing.T) {
	ctx := context.Background()
	s := newService(t)
	if need, _ := s.NeedsSetup(ctx); !need {
		t.Fatal("fresh db must need setup")
	}
	if _, _, err := s.Setup(ctx, "admin", "short", ""); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("want ErrWeakPassword, got %v", err)
	}
	u, tok, err := s.Setup(ctx, "admin", "password123", "test")
	if err != nil {
		t.Fatal(err)
	}
	if u.Role != "admin" || tok == "" {
		t.Fatalf("bad setup result %+v %q", u, tok)
	}
	if _, _, err := s.Setup(ctx, "other", "password123", ""); !errors.Is(err, ErrSetupDone) {
		t.Fatalf("second setup must fail, got %v", err)
	}
	got, err := s.Authenticate(ctx, tok)
	if err != nil || got.ID != u.ID {
		t.Fatalf("authenticate: %v", err)
	}
	if _, _, err := s.Login(ctx, "ADMIN", "nope-nope", "1.2.3.4", ""); !errors.Is(err, ErrInvalidLogin) {
		t.Fatalf("want invalid login, got %v", err)
	}
	_, tok2, err := s.Login(ctx, "Admin", "password123", "1.2.3.4", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Logout(ctx, tok2); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Authenticate(ctx, tok2); !errors.Is(err, ErrUnauthenticated) {
		t.Fatal("logged out token must be rejected")
	}
}

func TestLoginRateLimit(t *testing.T) {
	ctx := context.Background()
	s := newService(t)
	if _, _, err := s.Setup(ctx, "admin", "password123", ""); err != nil {
		t.Fatal(err)
	}
	var err error
	for i := 0; i < 11; i++ {
		_, _, err = s.Login(ctx, "admin", "bad-password", "9.9.9.9", "")
	}
	if !errors.Is(err, ErrRateLimited) {
		t.Fatalf("want rate limit after 10 failures, got %v", err)
	}
}
