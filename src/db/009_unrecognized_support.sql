ALTER TABLE order_support_handoffs DROP CONSTRAINT IF EXISTS order_support_handoffs_category_check;
ALTER TABLE order_support_handoffs ADD CONSTRAINT order_support_handoffs_category_check
  CHECK (category IN ('damaged_item','wrong_item','missing_item','product_issue','billing','refund','order_query','unrecognized'));
