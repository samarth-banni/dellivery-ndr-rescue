ALTER TABLE action_intents ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0;
ALTER TABLE action_intents ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE action_intents ADD COLUMN IF NOT EXISTS review_required boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS action_recovery_due_idx ON action_intents(next_attempt_at)
  WHERE status IN ('pending','sending','uncertain') AND NOT review_required;
