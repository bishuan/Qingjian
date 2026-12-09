package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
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
	var n int
	err := s.r.QueryRowContext(ctx, `SELECT count(*) FROM users`).Scan(&n)
	return n, err
}

// CreateFirstAdmin inserts the admin account only if no user exists yet; the
// check and the insert run in one write transaction so two concurrent setup
// requests cannot both succeed.
func (s *Store) CreateFirstAdmin(ctx context.Context, u *User) error {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var n int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM users`).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return ErrConflict
	}
	u.ID, u.Role, u.CreatedAt = NewID(), "admin", Now()
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO users (id, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)`,
		u.ID, u.Name, u.PasswordHash, u.Role, u.CreatedAt); err != nil {
		return err
	}
	return tx.Commit()
}

// CreateUser inserts a member or admin.
func (s *Store) CreateUser(ctx context.Context, u *User) error {
	u.ID, u.CreatedAt = NewID(), Now()
	_, err := s.w.ExecContext(ctx,
		`INSERT INTO users (id, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)`,
		u.ID, u.Name, u.PasswordHash, u.Role, u.CreatedAt)
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return ErrConflict
	}
	return err
}

func scanUser(row interface{ Scan(...any) error }) (*User, error) {
	var u User
	if err := row.Scan(&u.ID, &u.Name, &u.PasswordHash, &u.Role, &u.CreatedAt); err != nil {
		return nil, notFound(err)
	}
	return &u, nil
}

const userCols = `id, name, password_hash, role, created_at`

// UserByName looks up a user case-insensitively.
func (s *Store) UserByName(ctx context.Context, name string) (*User, error) {
	return scanUser(s.r.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE name = ?`, name))
}

// UserByID looks up a user.
func (s *Store) UserByID(ctx context.Context, id string) (*User, error) {
	return scanUser(s.r.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE id = ?`, id))
}

// CreateSession stores a session by token hash.
func (s *Store) CreateSession(ctx context.Context, sess Session, userAgent string) error {
	now := Now()
	_, err := s.w.ExecContext(ctx,
		`INSERT INTO sessions (token_hash, user_id, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
		sess.TokenHash, sess.UserID, userAgent, now, now, sess.ExpiresAt)
	return err
}

// SessionUser resolves a token hash to its (unexpired) user.
func (s *Store) SessionUser(ctx context.Context, tokenHash string) (*User, error) {
	return scanUser(s.r.QueryRowContext(ctx, `
		SELECT u.id, u.name, u.password_hash, u.role, u.created_at
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ? AND s.expires_at > ?`, tokenHash, Now()))
}

// DeleteSession removes a session (logout).
func (s *Store) DeleteSession(ctx context.Context, tokenHash string) error {
	_, err := s.w.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash = ?`, tokenHash)
	return err
}

// PurgeExpiredSessions deletes expired sessions.
func (s *Store) PurgeExpiredSessions(ctx context.Context) error {
	_, err := s.w.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at <= ?`, Now())
	return err
}

// Setting reads a key from the settings table ("" if absent).
func (s *Store) Setting(ctx context.Context, key string) (string, error) {
	var v string
	err := s.r.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, key).Scan(&v)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", nil
		}
		return "", err
	}
	return v, nil
}

// SetSetting upserts a key.
func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	_, err := s.w.ExecContext(ctx,
		`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
	return err
}
