import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

export function registerHandoffRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/handoffs", async (request, reply) => {
    const query = z.object({
      status: z.enum(["open", "resolved", "cancelled"]).default("open"),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).default(0)
    }).safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "Invalid filters" });
    const { status, limit, offset } = query.data;
    const result = await pool.query(`SELECT h.id,h.conversation_id,h.ndr_id,h.category,h.status,
      h.created_at,h.resolved_at,n.awb,n.brand FROM order_support_handoffs h
      JOIN ndr_events n ON n.ndr_id=h.ndr_id JOIN conversations c ON c.id=h.conversation_id
      WHERE c.origin='poll' AND h.status=$1 ORDER BY h.created_at,h.id LIMIT $2 OFFSET $3`,
      [status, limit, offset]);
    return { data: result.rows, limit, offset };
  });

  app.get("/api/handoffs/:id", async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid handoff ID" });
    const result = await pool.query(`SELECT h.*,n.awb,n.brand FROM order_support_handoffs h
      JOIN ndr_events n ON n.ndr_id=h.ndr_id JOIN conversations c ON c.id=h.conversation_id
      WHERE h.id=$1 AND c.origin='poll'`, [id.data]);
    if (!result.rowCount) return reply.code(404).send({ error: "Handoff not found" });
    const messages = await pool.query(`SELECT role,text,created_at FROM messages
      WHERE conversation_id=$1 ORDER BY id`, [result.rows[0].conversation_id]);
    return { ...result.rows[0], messages: messages.rows };
  });

  app.post("/api/handoffs/:id/resolve", async (request, reply) => {
    const id = z.string().uuid().safeParse((request.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: "Invalid handoff ID" });
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const result = await db.query(`UPDATE order_support_handoffs h SET status='resolved',
        resolved_at=COALESCE(h.resolved_at,now()) FROM conversations c
        WHERE h.id=$1 AND c.id=h.conversation_id AND c.origin='poll' AND h.status<>'cancelled'
        RETURNING h.id,h.ndr_id,h.status`, [id.data]);
      if (!result.rowCount) {
        await db.query("ROLLBACK");
        return reply.code(404).send({ error: "Handoff not found" });
      }
      // Record the transition only once, even if the operator repeats the request.
      await db.query(`INSERT INTO timeline_events(ndr_id,kind,details)
        SELECT $1,'order_support_resolved',$2 WHERE NOT EXISTS (
          SELECT 1 FROM timeline_events WHERE ndr_id=$1 AND kind='order_support_resolved'
          AND details->>'handoff_id'=$3)`,
        [result.rows[0].ndr_id, { handoff_id: id.data }, id.data]);
      await db.query("COMMIT");
      return { id: result.rows[0].id, status: result.rows[0].status };
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally { db.release(); }
  });
}
