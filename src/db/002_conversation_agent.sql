ALTER TABLE conversations ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'poll';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS contact_ref text;
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_ndr_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS conversations_poll_ndr_idx ON conversations(ndr_id) WHERE origin = 'poll';
ALTER TABLE action_intents ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES conversations(id);
CREATE UNIQUE INDEX IF NOT EXISTS action_conversation_kind_idx
  ON action_intents(conversation_id, kind) WHERE conversation_id IS NOT NULL;
