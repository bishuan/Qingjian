-- +goose Up
-- Which protocol the AI provider speaks: 'auto' (chat completions first, the
-- Responses API when the endpoint says chat completions is gone), 'chat' or
-- 'responses'. 测试连接 and the first answer in auto mode save what worked.
ALTER TABLE ai_providers ADD COLUMN api TEXT NOT NULL DEFAULT 'auto';

-- +goose Down
ALTER TABLE ai_providers DROP COLUMN api;
