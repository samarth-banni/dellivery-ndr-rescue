ALTER TABLE order_support_handoffs DROP CONSTRAINT IF EXISTS order_support_handoffs_status_check;
ALTER TABLE order_support_handoffs ADD CONSTRAINT order_support_handoffs_status_check
  CHECK (status IN ('open','resolved','cancelled'));
