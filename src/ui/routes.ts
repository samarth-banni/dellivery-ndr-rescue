import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";

export function registerUiRoutes(app: FastifyInstance) {
  const asset = (file: string) => readFile(new URL(file, import.meta.url));
  app.get("/", async (_request, reply) => reply.redirect("/ops"));
  app.get("/ops", async (_request, reply) => reply.type("text/html; charset=utf-8").send(await asset("./ops.html")));
  app.get("/chat/:id", async (_request, reply) => reply.type("text/html; charset=utf-8").send(await asset("./chat.html")));
  app.get("/assets/app.css", async (_request, reply) => reply.type("text/css; charset=utf-8").send(await asset("./app.css")));
  app.get("/assets/ops.js", async (_request, reply) => reply.type("text/javascript; charset=utf-8").send(await asset("./ops.js")));
  app.get("/assets/chat.js", async (_request, reply) => reply.type("text/javascript; charset=utf-8").send(await asset("./chat.js")));
}
