package auth

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/bishuan/Qingjian/server/internal/store"
)

// Errors returned by the service.
var (
	ErrSetupDone       = errors.New("auth: setup already completed")
	ErrInvalidLogin    = errors.New("auth: invalid username or password")
	ErrUnauthenticated = errors.New("auth: not signed in")
	ErrRateLimited     = errors.New("auth: too many attempts")
	ErrWeakPassword    = errors.New("auth: password must be at least 8 characters")
	ErrBadName         = errors.New("auth: username must be 1-32 characters")
)

// Service handles setup, login and session resolution.
type Service struct {
	st      *store.Store
	ttl     time.Duration
	limiter *limiter
}

// NewService creates the auth service.
func NewService(st *store.Store, ttl time.Duration) *Service {
	return &Service{st: st, ttl: ttl, limiter: newLimiter(10, 15*time.Minute)}
}

// NeedsSetup reports whether no account exists yet.
func (s *Service) NeedsSetup(ctx context.Context) (bool, error) {
	n, err := s.st.CountUsers(ctx)
	return n == 0, err
}

func validate(name, pw string) (string, error) {
	name = strings.TrimSpace(name)
	if n := utf8.RuneCountInString(name); n < 1 || n > 32 {
		return "", ErrBadName
	}
	if utf8.RuneCountInString(pw) < 8 {
		return "", ErrWeakPassword
	}
	return name, nil
}

// Setup creates the first (admin) account and signs it in.
func (s *Service) Setup(ctx context.Context, name, pw, userAgent string) (*store.User, string, error) {
	name, err := validate(name, pw)
	if err != nil {
		return nil, "", err
	}
	hash, err := HashPassword(pw)
	if err != nil {
		return nil, "", err
	}
	u := &store.User{Name: name, PasswordHash: hash}
	if err := s.st.CreateFirstAdmin(ctx, u); err != nil {
		if errors.Is(err, store.ErrConflict) {
			return nil, "", ErrSetupDone
		}
		return nil, "", err
	}
	token, err := s.newSession(ctx, u.ID, userAgent)
	return u, token, err
}

// Login verifies credentials and returns a new session token.
func (s *Service) Login(ctx context.Context, name, pw, remote, userAgent string) (*store.User, string, error) {
	key := remote + "|" + strings.ToLower(name)
	if !s.limiter.allow(key) {
		return nil, "", ErrRateLimited
	}
	u, err := s.st.UserByName(ctx, strings.TrimSpace(name))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			// Burn comparable time so a missing user is not observable.
			_, _ = VerifyPassword(pw, dummyHash)
			return nil, "", ErrInvalidLogin
		}
		return nil, "", err
	}
	ok, err := VerifyPassword(pw, u.PasswordHash)
	if err != nil || !ok {
		return nil, "", ErrInvalidLogin
	}
	s.limiter.reset(key)
	token, err := s.newSession(ctx, u.ID, userAgent)
	return u, token, err
}

func (s *Service) newSession(ctx context.Context, userID, ua string) (string, error) {
	token, hash, err := NewToken()
	if err != nil {
		return "", err
	}
	if len(ua) > 200 {
		ua = ua[:200]
	}
	err = s.st.CreateSession(ctx, store.Session{TokenHash: hash, UserID: userID,
		ExpiresAt: time.Now().Add(s.ttl).UnixMilli()}, ua)
	return token, err
}

// Authenticate resolves a session token.
func (s *Service) Authenticate(ctx context.Context, token string) (*store.User, error) {
	if token == "" {
		return nil, ErrUnauthenticated
	}
	u, err := s.st.SessionUser(ctx, HashToken(token))
	if errors.Is(err, store.ErrNotFound) {
		return nil, ErrUnauthenticated
	}
	return u, err
}

// Logout revokes a session token.
func (s *Service) Logout(ctx context.Context, token string) error {
	return s.st.DeleteSession(ctx, HashToken(token))
}

// TTL is the session lifetime.
func (s *Service) TTL() time.Duration { return s.ttl }

var dummyHash, _ = HashPassword("qingjian-dummy-password")

// limiter is a fixed-window counter of failed login attempts per key.
type limiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	hits   map[string]*window
}

type window struct {
	start time.Time
	n     int
}

func newLimiter(max int, w time.Duration) *limiter {
	return &limiter{max: max, window: w, hits: map[string]*window{}}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	w := l.hits[key]
	if w == nil || now.Sub(w.start) > l.window {
		if len(l.hits) > 10000 { // bound memory
			l.hits = map[string]*window{}
		}
		w = &window{start: now}
		l.hits[key] = w
	}
	w.n++
	return w.n <= l.max
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	delete(l.hits, key)
	l.mu.Unlock()
}
