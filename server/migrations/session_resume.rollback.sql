-- Roll back the application first. Removes only the new in-progress checkpoints.
ALTER TABLE public.sessions
  DROP COLUMN IF EXISTS resume_state,
  DROP COLUMN IF EXISTS resume_revision;
