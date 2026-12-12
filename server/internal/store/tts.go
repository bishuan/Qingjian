package store

import (
	"context"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// TTSProvider is a user's OpenAI-compatible speech endpoint for 听书.
// APIKeyEnc is sealed by internal/secret; the store never sees the plain key.
type TTSProvider struct {
	BaseURL   string
	Model     string
	Voice     string
	APIKeyEnc string
	KeyLast4  string
	UpdatedAt int64
}

// TTSProvider returns the user's speech endpoint, or ErrNotFound.
func (s *Store) TTSProvider(ctx context.Context, userID string) (*TTSProvider, error) {
	r, err := s.rq.TTSProvider(ctx, userID)
	if err != nil {
		return nil, notFound(err)
	}
	return &TTSProvider{BaseURL: r.BaseUrl, Model: r.Model, Voice: r.Voice, APIKeyEnc: r.ApiKeyEnc,
		KeyLast4: r.KeyLast4, UpdatedAt: r.UpdatedAt}, nil
}

// SaveTTSProvider creates or replaces the user's speech endpoint.
func (s *Store) SaveTTSProvider(ctx context.Context, userID string, p *TTSProvider) error {
	p.UpdatedAt = Now()
	return s.wq.SaveTTSProvider(ctx, sqlcdb.SaveTTSProviderParams{ID: NewID(), UserID: userID,
		BaseUrl: p.BaseURL, Model: p.Model, Voice: p.Voice, ApiKeyEnc: p.APIKeyEnc, KeyLast4: p.KeyLast4,
		UpdatedAt: p.UpdatedAt})
}

// DeleteTTSProvider forgets the user's speech endpoint (ErrNotFound when none).
func (s *Store) DeleteTTSProvider(ctx context.Context, userID string) error {
	return affected(s.wq.DeleteTTSProvider(ctx, userID))
}
