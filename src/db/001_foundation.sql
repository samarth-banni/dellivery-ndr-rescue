CREATE TABLE IF NOT EXISTS ndr_events (
  ndr_id text PRIMARY KEY,
  awb text NOT NULL,
  brand text NOT NULL,
  reason_code text NOT NULL,
  attempt_no integer NOT NULL,
  attempted_at timestamptz NOT NULL,
  payment_mode text NOT NULL,
  cod_amount numeric(12,2) NOT NULL,
  preferred_language text,
  city text NOT NULL,
  pincode text NOT NULL,
  state text NOT NULL DEFAULT 'new',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ndr_events_awb_idx ON ndr_events (awb);
CREATE INDEX IF NOT EXISTS ndr_events_attempted_idx ON ndr_events (attempted_at DESC);

CREATE TABLE IF NOT EXISTS timeline_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ndr_id text NOT NULL REFERENCES ndr_events(ndr_id),
  kind text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS timeline_ndr_idx ON timeline_events (ndr_id, id);

CREATE TABLE IF NOT EXISTS conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ndr_id text NOT NULL UNIQUE REFERENCES ndr_events(ndr_id),
  state text NOT NULL DEFAULT 'new',
  language text,
  human_takeover boolean NOT NULL DEFAULT false,
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  reminder_due_at timestamptz,
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE TABLE IF NOT EXISTS messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  role text NOT NULL CHECK (role IN ('customer', 'agent', 'human')),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS action_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ndr_id text NOT NULL REFERENCES ndr_events(ndr_id),
  kind text NOT NULL,
  payload jsonb NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'confirmed', 'uncertain', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS write_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action_id uuid NOT NULL REFERENCES action_intents(id),
  result text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS opt_outs (
  contact_ref text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
