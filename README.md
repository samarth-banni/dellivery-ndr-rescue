# Dellivery NDR rescue

Local foundation and multilingual conversation agent for the five-day NDR rescue pilot. The service ingests the hosted TMS feed into PostgreSQL, handles confirmed customer actions and exposes local conversation and timeline APIs. The chat UI and Ops console remain upcoming work.

## Requirements

- Node.js 24 or newer and pnpm
- Docker Desktop with Compose, or a local PostgreSQL 16 instance
- A Dellivery sandbox API key

## Local setup

1. Install dependencies with `pnpm install`.
2. Copy `.env.example` to `.env`. Set `TMS_API_KEY` to a sandbox key. The local workspace already contains an ignored `.env` for the pilot tenant.
3. Start PostgreSQL with `docker compose up -d postgres`. For an existing PostgreSQL server, set `DATABASE_URL` to its connection string instead.
4. Run `pnpm db:migrate`.
5. Run `pnpm sync` to ingest all open NDRs. The feed is rate limited, so the first full sync can take a few minutes.
6. Run `pnpm db:check` to see the database version and imported event count.
7. Run `pnpm dev` and visit `http://127.0.0.1:3000/health` or `http://127.0.0.1:3000/api/ndrs?limit=10`.

Use `POST /api/sync` for another sync. Set `POLL_ENABLED=true` to poll periodically. The default interval is five minutes. The process shares one request limiter for the configured key. Multiple server replicas would need a shared limiter and job coordination.

To create a new sandbox tenant, use `POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants` with JSON `{"name":"your pilot name"}` and place the returned `api_key` in `.env`.

## Hybrid language verification

Set `ENABLE_LLM=true`, `ENABLE_GEMINI_LANGUAGE_VERIFY=true` and
`GEMINI_API_KEY` in your local `.env` to enable Gemini verification.
The local detector runs first. Clear script and vocabulary signals stay local.
Ambiguous messages use Gemini with fixed vocabulary markers and script
indicators. Unknown results, provider
errors and timeouts keep the local result. STOP and closed conversations bypass
verification. Set `ENABLE_GEMINI_LANGUAGE_VERIFY=false` to disable verification
while retaining optional intent classification.

Verification adds an API request and latency only for messages routed to Gemini.
Only language signals are sent, so ambiguous messages may still fall back.

## Verification

- `pnpm typecheck` checks TypeScript.
- `pnpm test` runs the TMS client tests.
- Ingestion tests cover repeated events and pagination.
- `pnpm test:tms-live` creates a separate sandbox tenant, simulates a lost successful write response and retries with the same key. It does not modify the configured pilot tenant.
- `pnpm run eval` replays the private 300-conversation pilot pack locally.
- With `ENABLE_EVAL_HOOKS=true` set for the API, `pnpm test:agent-live` checks the five write workflows, concurrent reschedule deduplication and reminder escalation using an isolated tenant.
- Tests use Node's built-in test runner. TypeScript runs directly on Node 24.
- `GET /api/ndrs/:id/timeline` lists ingestion timeline events for an NDR.

## Project notes

- The local pilot pack is excluded from Git because it contains customer data. Keep API keys and local environment files out of the public repository.
- The TMS client retries transient failures using the caller's unchanged idempotency key. Action intents are persisted and deduplicated per NDR. Automated recovery of unresolved writes remains planned for Day 3.
- The local event table intentionally omits names, phone numbers and full addresses. The hosted TMS remains the source of shipment details.
- Discovery and implementation notes are in `docs/discovery.md` and `docs/build-plan.md`.
- Conversation setup and evaluation instructions are in `docs/day-2.md`.

## Bonus feature — Order support logging

Explicit product, billing and refund issues create an open record in
PostgreSQL. The agent acknowledges the issue and continues the delivery
workflow on subsequent messages. The team can review the conversation history
independently. Each new issue is recorded in the shipment timeline.

- `GET /api/handoffs?status=open` lists the pilot support queue.
- `GET /api/handoffs/{id}` returns the handoff and conversation messages.
- `POST /api/handoffs/{id}/resolve` marks the handoff resolved.
- `pnpm.cmd run test:handoff` exercises the local database and routes with synthetic data.

Timeline events reference the handoff and category without copying message
text. Chat messages remain in the existing conversation table. The queue
requires a team member to review it. Automated notifications and the Ops
console are planned separately.
