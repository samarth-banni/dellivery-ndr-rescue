import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";
import { ConversationService } from "./service.ts";

const startBody = z.object({ awb: z.string().min(1).max(128), tms_api_key: z.string().min(1).max(512) });
const messageBody = z.object({ text: z.string().trim().min(1).max(4000) });
const idParam = z.object({ id: z.string().uuid() });

export function registerEvalRoutes(app: FastifyInstance, pool: Pool, base: string) {
  const service = new ConversationService(pool);
  app.post("/api/eval/conversations", async (request, reply) => {
    const body = startBody.safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const result = await service.start(body.data.awb, body.data.tms_api_key, base);
      return result ?? reply.code(404).send({ error: "NDR not found" });
    } catch {
      return reply.code(502).send({ error: "Unable to start conversation" });
    }
  });
  app.post("/api/eval/conversations/:id/messages", async (request, reply) => {
    const params = idParam.safeParse(request.params);
    const body = messageBody.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const result = await service.receive(params.data.id, body.data.text);
      return result ?? reply.code(404).send({ error: "Conversation not found or process restarted" });
    } catch {
      return reply.code(502).send({ error: "Unable to process message" });
    }
  });
}
