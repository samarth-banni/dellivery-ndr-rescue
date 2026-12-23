# Day 1 foundation

## Implemented

- Node 24 TypeScript service with Fastify and PostgreSQL.
- PostgreSQL schema and repeatable migration command.
- TMS client with pagination, a per-process rolling request limit, transient retries and required idempotency keys for writes.
- Polling ingestion with NDR deduplication and an ingestion timeline.
- Local health, NDR list, sync and timeline endpoints.
- Unit tests for retry behavior, ingestion and HTTP routes.
- Isolated live TMS test that discards a successful write response and checks that the retry adds one timeline entry.

## Verification so far

TypeScript checking and all 10 local tests passed. The live TMS lookup matched its NDR, and the isolated lost-response test passed. PostgreSQL 16.16 is healthy and migrations applied. The first sync imported 2,000 NDRs across 40 pages. The second sync inserted zero records. The database contains 2,000 NDRs and 2,000 ingestion timeline entries. The local health, list and timeline endpoints returned successfully.

## Repeat local verification

Once the PostgreSQL image has downloaded, run from the project folder.

```powershell
docker compose up -d --wait postgres
pnpm db:migrate
pnpm sync
pnpm db:check
pnpm dev
```

Visit `http://127.0.0.1:3000/health` and `http://127.0.0.1:3000/api/ndrs?limit=10`. A fresh pilot tenant should have 2,000 imported NDRs if all remain open. Repeat `pnpm sync` and confirm the count does not increase.

## Requirements and decisions

Docker Desktop, Node 24, pnpm and the local sandbox key in `.env` are sufficient for Day 1. PostgreSQL handles persistent state and scheduled jobs for this pilot. Redis is deferred. An LLM provider key is not needed for Day 1.

The service currently runs on loopback. The customer agent, durable action execution, reminder worker, evaluation hooks and console remain to be built. The client retries writes with a supplied key, and the persistent action workflow will be implemented with the agent.
