CREATE TABLE IF NOT EXISTS shipment_observations (
  ndr_id text PRIMARY KEY REFERENCES ndr_events(ndr_id),
  status text NOT NULL,
  delivered boolean NOT NULL DEFAULT false,
  checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shipment_observations_checked_idx ON shipment_observations(checked_at);
