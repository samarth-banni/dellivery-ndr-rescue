import type { Pool } from "pg";
import type { TmsClient } from "../tms/client.ts";

// Delivered rescues require a TMS observation. A scheduled attempt alone is
// never counted as a delivered shipment.
export async function refreshShipmentObservations(pool: Pool, tms: TmsClient) {
  const due = await pool.query(`SELECT n.ndr_id,n.awb FROM ndr_events n
    LEFT JOIN shipment_observations o ON o.ndr_id=n.ndr_id
    WHERE n.source='poll' AND (o.checked_at IS NULL OR
      (NOT o.delivered AND o.checked_at < now()-interval '30 minutes'))
      AND EXISTS (SELECT 1 FROM action_intents a WHERE a.ndr_id=n.ndr_id
        AND a.status='confirmed' AND a.kind IN ('reattempt','address','payment-mode'))
    ORDER BY o.checked_at NULLS FIRST,n.first_seen_at LIMIT 3`);
  for (const row of due.rows) {
    try {
      const shipment = await tms.shipment(row.awb) as { status?: unknown };
      if (typeof shipment.status !== "string") continue;
      const status = shipment.status.toLowerCase();
      await pool.query(`INSERT INTO shipment_observations(ndr_id,status,delivered)
        VALUES ($1,$2,$3) ON CONFLICT (ndr_id) DO UPDATE
        SET status=EXCLUDED.status,delivered=EXCLUDED.delivered,checked_at=now()`,
        [row.ndr_id, status, status === "delivered"]);
    } catch {
      // The next cycle retries without changing the last known observation.
    }
  }
}
