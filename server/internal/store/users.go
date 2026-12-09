package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// User is an account. Roles are "admin" and "member".
type User struct {
	ID           string
	Name         string
	PasswordHash string
	Role         string
	CreatedAt    int64
}

// Session is a login session; only the token hash is stored.
type Session struct {
	TokenHash string
	UserID    string
	ExpiresAt int64
}

// CountUsers returns the number of accounts.
func (s *Store) CountUsers(ctx context.Context) (int, error) {
	n, err := s.rq.CountUsers(ctx)
	return int(n), err
}

// CreateFirstAdmin inserts the admin account only if no user exists yet; the
// check and the insert run in one write transaction so two concurrent setup
// requests cannot both succeed.
func (s *Store) CreateFirstAdmin(ctx context.Context, u *User) error {
	return s.tx(ctx, func(q *sqlcdb.Queries) error {
		n, err := q.CountUsers(ctx)
		if err != nil {
			return err
		}
		if n > 0 {
			return ErrConflict
		}
		u.ID, u.Role, u.CreatedAt = NewID(), "admin", Now()
		return q.CreateUser(ctx, sqlcdb.CreateUserParams{ID: u.ID, Name: u.Name, PasswordHash: u.PasswordHash,
			Role: u.Role, CreatedAt: u.CreatedAt})
	})
}

// CreateUser inserts a member or admin.
func (s *Store) CreateUser(ctx context.Context, u *User) error {
	u.ID, u.CreatedAt = NewID(), Now()
	return conflict(s.wq.CreateUser(ctx, sqlcdb.CreateUserParams{ID: u.ID, Name: u.Name,
		PasswordHash: u.PasswordHash, Role: u.Role, CreatedAt: u.CreatedAt}))
}

func userFrom(u sqlcdb.User, err error) (*User, error) {
	if err != nil {
		return nil, notFound(err)
	}
	return &User{ID: u.ID, Name: u.Name, PasswordHash: u.PasswordHash, Role: u.Role, CreatedAt: u.CreatedAt}, nil
}

// UserByName looks up a user case-insensitively.
func (s *Store) UserByName(ctx context.Context, name string) (*User, error) {
	return userFrom(s.rq.UserByName(ctx, name))
}

// UserByID looks up a user.
func (s *Store) UserByID(ctx context.Context, id string) (*User, error) {
	return userFrom(s.rq.UserByID(ctx, id))
}

// CreateSession stores a session by token hash.
func (s *Store) CreateSession(ctx context.Context, sess Session, userAgent string) error {
	now := Now()
	return s.wq.CreateSession(ctx, sqlcdb.CreateSessionParams{TokenHash: sess.TokenHash, UserID: sess.UserID,
		UserAgent: userAgent, CreatedAt: now, LastSeenAt: now, ExpiresAt: sess.ExpiresAt})
}

// SessionUser resolves a token hash to its (unexpired) user.
func (s *Store) SessionUser(ctx context.Context, tokenHash string) (*User, error) {
	return userFrom(s.rq.SessionUser(ctx, sqlcdb.SessionUserParams{TokenHash: tokenHash, ExpiresAt: Now()}))
}

// DeleteSession removes a session (logout).
func (s *Store) DeleteSession(ctx context.Context, tokenHash string) error {
	return s.wq.DeleteSession(ctx, tokenHash)
}

// PurgeExpiredSessions deletes expired sessions.
func (s *Store) PurgeExpiredSessions(ctx context.Context) error {
	return s.wq.PurgeExpiredSessions(ctx, Now())
}

// Setting reads a key from the settings table ("" if absent).
func (s *Store) Setting(ctx context.Context, key string) (string, error) {
	v, err := s.rq.Setting(ctx, key)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

// SetSetting upserts a key.
func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	return s.wq.SetSetting(ctx, sqlcdb.SetSettingParams{Key: key, Value: value})
}
