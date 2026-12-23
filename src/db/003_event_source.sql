ALTER TABLE ndr_events ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'poll';
UPDATE ndr_events n SET source='eval'
WHERE EXISTS (SELECT 1 FROM conversations c WHERE c.ndr_id=n.ndr_id AND c.origin='eval')
  AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.ndr_id=n.ndr_id AND c.origin='poll');
