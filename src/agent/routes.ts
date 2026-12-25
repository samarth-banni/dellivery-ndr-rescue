import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { TmsError } from "../tms/client.ts";
import { z } from "zod";
import { ConversationService } from "./service.ts";

const startBody = z.object({ awb: z.string().min(1).max(128), tms_api_key: z.string().min(1).max(512) });
const messageBody = z.object({ text: z.string().trim().min(1).max(4000) });
const idParam = z.object({ id: z.string().uuid() });

export function registerEvalRoutes(app: FastifyInstance, pool: Pool, base: string, service: ConversationService) {
  app.post("/api/eval/conversations", async (request, reply) => {
    const body = startBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const result = await service.start(body.data.awb, body.data.tms_api_key, base);
      return result ?? reply.code(404).send({ error: "NDR not found" });
    } catch (error) {
      if (error instanceof TmsError && [401, 403].includes(error.status))
        return reply.code(error.status).send({ error: "TMS credentials rejected" });
      return reply.code(502).send({ error: "Unable to start conversation" });
    }
  });
  app.get("/api/eval/conversations/:id", async (request, reply) => {
    const params = idParam.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid request" });
    const row = await pool.query(`SELECT c.id,c.ndr_id,c.state,c.language,c.human_takeover,n.awb,n.brand
      FROM conversations c JOIN ndr_events n ON n.ndr_id=c.ndr_id WHERE c.id=$1 AND c.origin='eval'`, [params.data.id]);
    if (!row.rowCount) return reply.code(404).send({ error: "Conversation not found" });
    const messages = await pool.query("SELECT role,text,created_at FROM messages WHERE conversation_id=$1 ORDER BY id", [params.data.id]);
    return { ...row.rows[0], messages: messages.rows };
  });
  app.post("/api/eval/conversations/:id/messages", async (request, reply) => {
    const params = idParam.safeParse(request.params);
    const body = messageBody.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const result = await service.receive(params.data.id, body.data.text, "eval");
      return result ?? reply.code(404).send({ error: "Conversation not found or process restarted" });
    } catch {
      return reply.code(502).send({ error: "Unable to process message" });
    }
  });
}
