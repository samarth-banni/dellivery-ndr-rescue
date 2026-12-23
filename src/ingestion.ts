import type { Pool } from "pg";
import type { TmsClient } from "./tms/client.ts";
import type { Ndr } from "./tms/types.ts";

export async function saveNdr(pool: Pool, event: Ndr, source: "poll" | "eval" = "poll"): Promise<boolean> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Only operational fields are copied into the local event table.
    const inserted = await db.query(
      `INSERT INTO ndr_events
       (ndr_id, awb, brand, reason_code, attempt_no, attempted_at, payment_mode,
        cod_amount, preferred_language, city, pincode, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (ndr_id) DO NOTHING RETURNING ndr_id`,
      [event.ndr_id, event.awb, event.brand, event.reason_code, event.attempt_no,
       event.attempted_at, event.payment_mode, event.cod_amount,
       event.customer.preferred_language ?? null, event.address.city, event.address.pincode, source]
    );
    if (inserted.rowCount) {
      await db.query("INSERT INTO timeline_events(ndr_id, kind) VALUES ($1, 'ndr_received')", [event.ndr_id]);
    } else {
      await db.query(`UPDATE ndr_events SET last_seen_at=now(),
        source=CASE WHEN $2='poll' THEN 'poll' ELSE source END WHERE ndr_id=$1`, [event.ndr_id, source]);
    }
    await db.query("COMMIT");
    return Boolean(inserted.rowCount);
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

export async function syncNdrs(pool: Pool, tms: TmsClient, onEvent?: (event: Ndr) => Promise<unknown>) {
  let page: number | null = 1;
  let seen = 0;
  let inserted = 0;
  const visited = new Set<number>();
  while (page !== null) {
    if (visited.has(page)) throw new Error("TMS pagination repeated a page");
    visited.add(page);
    const result = await tms.page(page);
    for (const event of result.data) {
      seen++;
      if (await saveNdr(pool, event)) inserted++;
      if (onEvent) await onEvent(event);
    }
    page = result.next_page;
  }
  return { seen, inserted, pages: visited.size };
}
