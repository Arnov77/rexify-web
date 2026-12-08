-- Plugin custom buatan user (AI Plugin Builder).
-- Additive: tabel baru, tidak menyentuh tabel lama.

CREATE TABLE IF NOT EXISTS custom_plugins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    command TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    fallback_text TEXT NOT NULL DEFAULT '',
    allow_domains TEXT[] NOT NULL DEFAULT '{}',
    code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft', -- draft | active
    last_test_ok BOOLEAN,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_custom_plugins_user ON custom_plugins(user_id);
