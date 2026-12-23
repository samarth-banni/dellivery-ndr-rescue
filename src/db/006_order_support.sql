CREATE TABLE IF NOT EXISTS order_support_handoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL UNIQUE REFERENCES conversations(id),
  ndr_id text NOT NULL REFERENCES ndr_events(ndr_id),
  category text NOT NULL CHECK (category IN ('damaged_item','wrong_item','missing_item','product_issue','billing','refund','order_query')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS order_support_open_idx ON order_support_handoffs(status, created_at);
