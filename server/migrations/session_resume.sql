-- In-progress lesson only. Old clients/servers can continue to use the existing fields.
-- The version guard and the bookmark are written in the same conditional UPDATE.
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS resume_revision bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS resume_state jsonb;
