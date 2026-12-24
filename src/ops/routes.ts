import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

export function registerOpsRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/ops/shipments", async (request, reply) => {
    const parsed = z.object({
      brand: z.string().max(120).optional(), reason: z.string().max(80).optional(),
      state: z.string().max(40).optional(), language: z.enum(["en", "hi", "hinglish", "ta"]).optional(),
      q: z.string().max(100).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(25),
      offset: z.coerce.number().int().min(0).default(0)
    }).safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid filters" });
    const f = parsed.data;
    const values = [f.brand || null, f.reason || null, f.state || null, f.language || null, f.q || null];
    const where = `c.origin='poll' AND ($1::text IS NULL OR n.brand=$1)
      AND ($2::text IS NULL OR n.reason_code=$2) AND ($3::text IS NULL OR c.state=$3)
      AND ($4::text IS NULL OR c.language=$4) AND ($5::text IS NULL OR
      position(lower($5) in lower(n.awb))>0 OR position(lower($5) in lower(n.ndr_id))>0)`;
    const count = await pool.query(`SELECT count(*)::int AS total FROM conversations c
      JOIN ndr_events n ON n.ndr_id=c.ndr_id WHERE ${where}`, values);
    const rows = await pool.query(`SELECT c.id,c.ndr_id,c.state,c.language,c.human_takeover,c.created_at,
      c.resolved_at,n.awb,n.brand,n.reason_code,n.attempt_no,n.attempted_at,o.status AS shipment_status
      FROM conversations c JOIN ndr_events n ON n.ndr_id=c.ndr_id
      LEFT JOIN shipment_observations o ON o.ndr_id=n.ndr_id WHERE ${where}
      ORDER BY c.created_at DESC,c.id LIMIT $6 OFFSET $7`, [...values, f.limit, f.offset]);
    return { data: rows.rows, total: count.rows[0].total, limit: f.limit, offset: f.offset };
  });

  app.get("/api/ops/options", async () => {
    const result = await pool.query(`SELECT array_agg(DISTINCT n.brand ORDER BY n.brand) AS brands,
      array_agg(DISTINCT n.reason_code ORDER BY n.reason_code) AS reasons
      FROM ndr_events n WHERE n.source='poll'`);
    return { brands: result.rows[0].brands ?? [], reasons: result.rows[0].reasons ?? [] };
  });

  app.get("/api/ops/metrics", async () => {
    const result = await pool.query(`WITH base AS (
      SELECT c.id,c.ndr_id,c.state,n.attempted_at,c.resolved_at,
        EXISTS(SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.role='agent') AS contacted,
        EXISTS(SELECT 1 FROM action_intents a WHERE a.ndr_id=c.ndr_id AND a.status='confirmed'
          AND a.kind IN ('reattempt','address','payment-mode')) AS rescue_requested,
        COALESCE(o.delivered,false) AS delivered
      FROM conversations c JOIN ndr_events n ON n.ndr_id=c.ndr_id
      LEFT JOIN shipment_observations o ON o.ndr_id=c.ndr_id WHERE c.origin='poll'
    ) SELECT count(*)::int AS total,
      count(*) FILTER (WHERE contacted)::int AS contacted,
      count(*) FILTER (WHERE state='resolved')::int AS resolved,
      count(*) FILTER (WHERE state IN ('collecting','confirming','write_pending'))::int AS active,
      count(*) FILTER (WHERE state='human')::int AS needs_human,
      count(*) FILTER (WHERE rescue_requested)::int AS rescue_requested,
      count(*) FILTER (WHERE rescue_requested AND delivered)::int AS rescued,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at-attempted_at))
        FILTER (WHERE state='resolved' AND resolved_at IS NOT NULL) AS median_seconds
      FROM base`);
    const row = result.rows[0];
    const cost = Number(process.env.OPS_COST_PER_CONTACT_INR ?? "0");
    return { ...row, rescue_percent: row.rescue_requested ? Math.round(1000 * row.rescued / row.rescue_requested) / 10 : null,
      estimated_cost_per_rescue_inr: cost > 0 && row.rescued ? Math.round(100 * cost * row.contacted / row.rescued) / 100 : null };
  });

  app.post("/api/ops/conversations/:id/takeover", async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as { id: string }).id);
    const body = z.object({ enabled: z.boolean() }).safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    const db = await pool.connect();
    let locked = false;
    try {
      await db.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [id.data]);
      locked = true;
      const row = (await db.query("SELECT * FROM conversations WHERE id=$1 AND origin='poll'", [id.data])).rows[0];
      if (!row) return reply.code(404).send({ error: "Conversation not found" });
      if (["opted_out","resolved","closed","write_pending"].includes(row.state))
        return reply.code(409).send({ error: "Conversation cannot be changed in this state" });
      const suppressed = await db.query("SELECT 1 FROM opt_outs WHERE contact_ref=$1", [row.contact_ref]);
      if (suppressed.rowCount) return reply.code(409).send({ error: "Contact opted out" });
      const phase = body.data.enabled ? "human" : "collecting";
      const state = { language: row.language, phase };
      await db.query("BEGIN");
      try {
        await db.query(`UPDATE conversations SET human_takeover=$2,state=$3,context=$4,
          reminder_due_at=NULL WHERE id=$1`, [id.data, body.data.enabled, phase, state]);
        await db.query("INSERT INTO timeline_events(ndr_id,kind,details) VALUES ($1,$2,$3)",
          [row.ndr_id, body.data.enabled ? "human_takeover" : "automation_resumed", { conversation_id: id.data }]);
        await db.query("COMMIT");
      } catch (error) { await db.query("ROLLBACK"); throw error; }
      return { state: phase, human_takeover: body.data.enabled };
    } finally {
      if (locked) {
        try { await db.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [id.data]); }
        catch { db.release(true); throw new Error("Unable to release conversation lock"); }
      }
      db.release();
    }
  });

  app.post("/api/ops/conversations/:id/messages", async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as { id: string }).id);
    const body = z.object({ text: z.string().trim().min(1).max(4000) }).safeParse(request.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    const db = await pool.connect();
    let locked = false;
    try {
      await db.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [id.data]);
      locked = true;
      const row = (await db.query("SELECT * FROM conversations WHERE id=$1 AND origin='poll'", [id.data])).rows[0];
      if (!row) return reply.code(404).send({ error: "Conversation not found" });
      await db.query("BEGIN");
      try {
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2))", [row.contact_ref]);
        const suppressed = await db.query("SELECT 1 FROM opt_outs WHERE contact_ref=$1", [row.contact_ref]);
        if (!row.human_takeover || row.state !== "human" || suppressed.rowCount) {
          await db.query("ROLLBACK");
          return reply.code(409).send({ error: "Takeover required or contact opted out" });
        }
        await db.query("INSERT INTO messages(conversation_id,role,text) VALUES ($1,'human',$2)", [id.data, body.data.text]);
        await db.query("INSERT INTO timeline_events(ndr_id,kind,details) VALUES ($1,'human_message',$2)",
          [row.ndr_id, { conversation_id: id.data }]);
        await db.query("COMMIT");
      } catch (error) { await db.query("ROLLBACK"); throw error; }
      return { ok: true };
    } finally {
      if (locked) {
        try { await db.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [id.data]); }
        catch { db.release(true); throw new Error("Unable to release conversation lock"); }
      }
      db.release();
    }
  });
}
