package store

import (
	"context"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// AIProvider is a user's OpenAI-compatible endpoint. APIKeyEnc is sealed by
// internal/secret; the store never sees the plain key.
type AIProvider struct {
	BaseURL   string
	Model     string
	APIKeyEnc string
	KeyLast4  string
	UpdatedAt int64
}

// AIProvider returns the user's provider, or ErrNotFound.
func (s *Store) AIProvider(ctx context.Context, userID string) (*AIProvider, error) {
	r, err := s.rq.AIProvider(ctx, userID)
	if err != nil {
		return nil, notFound(err)
	}
	return &AIProvider{BaseURL: r.BaseUrl, Model: r.Model, APIKeyEnc: r.ApiKeyEnc, KeyLast4: r.KeyLast4,
		UpdatedAt: r.UpdatedAt}, nil
}

// SaveAIProvider creates or replaces the user's provider.
func (s *Store) SaveAIProvider(ctx context.Context, userID string, p *AIProvider) error {
	p.UpdatedAt = Now()
	return s.wq.SaveAIProvider(ctx, sqlcdb.SaveAIProviderParams{ID: NewID(), UserID: userID, BaseUrl: p.BaseURL,
		Model: p.Model, ApiKeyEnc: p.APIKeyEnc, KeyLast4: p.KeyLast4, UpdatedAt: p.UpdatedAt})
}

// DeleteAIProvider forgets the user's provider (ErrNotFound when none).
func (s *Store) DeleteAIProvider(ctx context.Context, userID string) error {
	return affected(s.wq.DeleteAIProvider(ctx, userID))
}

// AICache returns a cached answer newer than since (unix ms), or ErrNotFound.
func (s *Store) AICache(ctx context.Context, key string, since int64) (string, error) {
	r, err := s.rq.AICache(ctx, sqlcdb.AICacheParams{Key: key, CreatedAt: since})
	return r, notFound(err)
}

// PutAICache stores an answer.
func (s *Store) PutAICache(ctx context.Context, key, result string) error {
	return s.wq.PutAICache(ctx, sqlcdb.PutAICacheParams{Key: key, Result: result, CreatedAt: Now()})
}

// PruneAICache drops answers older than before (unix ms).
func (s *Store) PruneAICache(ctx context.Context, before int64) (int64, error) {
	return s.wq.PruneAICache(ctx, before)
}
