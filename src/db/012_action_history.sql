ALTER TABLE action_intents ADD COLUMN superseded_at timestamptz, ADD COLUMN scope text;
UPDATE action_intents a SET scope=c.origin || ':' || coalesce(c.contact_ref,'')
FROM conversations c WHERE c.id=a.conversation_id;
ALTER TABLE action_intents ALTER COLUMN scope SET NOT NULL;
DROP INDEX action_conversation_kind_idx;
DROP INDEX action_ndr_kind_idx;
CREATE UNIQUE INDEX action_current_idx ON action_intents(scope,ndr_id,kind) WHERE superseded_at IS NULL;
