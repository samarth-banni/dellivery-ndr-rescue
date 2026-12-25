# Dellivery NDR rescue

Five-day NDR recovery pilot. The Fastify service syncs delivery failures from
the TMS into PostgreSQL, starts multilingual conversations, validates
customer-confirmed actions and writes them back idempotently. A browser chat
and operations console provide the local pilot channel.

## Requirements

- Node.js 24 or newer and pnpm
- Docker Desktop with Compose, or a local PostgreSQL 16 instance
- A Dellivery sandbox API key

## Local setup

1. Install dependencies with `pnpm install` (the repo pins pnpm 11.29.1 in `package.json`).
2. Copy `.env.example` to `.env`. Set `TMS_API_KEY` to a sandbox key. The local workspace already contains an ignored `.env` for the pilot tenant.
3. Start PostgreSQL with `docker compose up -d postgres`. For an existing PostgreSQL server, set `DATABASE_URL` to its connection string instead.
4. Run `pnpm db:migrate`.
5. Run `pnpm sync` to ingest all open NDRs. The feed is rate limited, so the first full sync can take a few minutes.
6. Run `pnpm db:check` to see the database version and imported event count.
7. Run `pnpm.cmd dev` and open `http://127.0.0.1:3000/ops`.

Open a shipment and choose **Open customer chat** to try its browser chat.
The root URL redirects to the Ops console. The chat is not connected to
WhatsApp or Telegram.

## Docker app

The Compose file can run both PostgreSQL and the Dellivery app. After creating
`.env` from `.env.example` and setting the sandbox key, run:

```powershell
docker compose up --build -d
docker compose ps
docker compose logs -f app
```

Open `http://127.0.0.1:3000/ops`. The app container runs migrations before it
starts listening. If local `pnpm dev` already owns port 3000, stop it with
Ctrl+C or start Compose on another local port with `$env:APP_HOST_PORT=3001`.
The database data stays in the `postgres_data` volume. Stop the services with
`docker compose down`; that keeps the volume. `docker compose down -v` deletes
the local database volume.

The app image excludes `.env`, Git history, dependencies from the host, and the
private pilot pack. Compose reads optional keys from the local `.env`; do not
commit that file.

## CI

`.github/workflows/ci.yml` runs on pushes and pull requests to `main`. It
installs the locked dependencies, type checks, runs unit tests, starts a clean
PostgreSQL 16 service, applies migrations, runs the Ops, handoff, write-recovery
and mocked Telegram integration checks, then builds the Docker image. The
private 300-conversation pilot pack and live TMS/model credentials are not
needed by CI and are not uploaded to GitHub Actions.

This is continuous integration plus a Docker build check. Continuous deployment
to a public URL still needs a selected hosting provider, a managed PostgreSQL
database, and provider secrets for the TMS/model (and Telegram, if enabled).

Use `POST /api/sync` for another sync. Set `POLL_ENABLED=true` to poll periodically. The default interval is five minutes. The process shares one request limiter for the configured key. Multiple server replicas would need a shared limiter and job coordination.

To create a new sandbox tenant, use `POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants` with JSON `{"name":"your pilot name"}` and place the returned `api_key` in `.env`.

## Application

### Brand policy

Set `BRAND_POLICIES_JSON` to a JSON object keyed by the brand name exactly as supplied by the TMS, then restart the app. For example:

```dotenv
BRAND_POLICIES_JSON='{"Example Brand":{"tone":"formal","languages":["hi","en"],"actions":["reattempt","address","rto"]}}'
```

The first language is the fallback. Tone selects the standard or formal greeting. Actions can include `reattempt`, `address`, `payment-mode` and `rto`. A disabled action goes to the order-support queue, including when an earlier proposal is confirmed after a policy change. STOP always applies. Brands without an entry use the default multilingual workflow.

See the [submission review](docs/submission-review.md) for requirement coverage, sandbox evidence, remaining deployment work and the walkthrough.

For a shared pilot, set `OPS_PASSWORD` on the HTTPS host. Sign in to the console as `ops` using that password. It also protects the shipment list, sync, timelines, support queue and operator writes. Keep customer chat links private. For the cost tile, set `OPS_COST_PER_CONTACT_INR` to the measured per-contact cost.

- `/ops` filters shipment conversations and shows contact, resolution, TMS-observed rescue and median resolution metrics.
- Shipment details show conversation and timeline. Operators can take over, reply, and resume automation.
- `/chat/{conversation-id}` is the customer chat view.
- Optional Telegram backup is enabled by setting `TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_BOT_USERNAME` and `TELEGRAM_WEBHOOK_SECRET`. When enabled, operators
  can copy a 30-minute, single-use link from a conversation. The customer must
  open it and message the bot; their Telegram chat is routed through the same
  agent, database timeline and TMS write path as browser chat.
- `GET /api/handoffs?status=open` lists the bonus order-support log.
- `GET /api/handoffs/{id}` returns its conversation.
- `POST /api/handoffs/{id}/resolve` marks the issue resolved.
- `GET /api/ndrs/{id}/timeline` returns shipment events.
- Evaluation hooks are gated by `ENABLE_EVAL_HOOKS=true`.

To enable Telegram after deploying to a public HTTPS host, create a bot with
Telegram's BotFather, set all three `TELEGRAM_*` variables, then register
`https://<your-host>/api/telegram/webhook` with Telegram's `setWebhook` method
and pass the same `TELEGRAM_WEBHOOK_SECRET` as `secret_token`. The ops drawer
will then show **Copy Telegram backup link** for active conversations. Links
expire after 30 minutes and require the customer to open the bot themselves.

Gemini may rephrase an approved customer reply. It cannot choose shipment
actions or write to the TMS. It returns three wording candidates; the agent
ranks candidates against the approved reply and rejects added claims or unsafe
content. If none pass, the approved deterministic reply is used. Greetings,
thanks and goodbyes use hard-coded localized replies. The initial message is a
language-neutral wave; after the customer responds, the TMS failure reason
guides the delivery conversation in the detected language.

See [Day 3](docs/day-3.md) for durable writes and
[Day 4](docs/day-4.md) for chat and Ops metrics.

## Gemini classification and replies

Gemini can classify ambiguous delivery messages, verify uncertain language and
rephrase approved customer replies. Configure the API key and lightweight model
in `.env`:

```env
ENABLE_LLM=true
GEMINI_API_KEY=your-local-gemini-api-key
GEMINI_MODEL=gemini-3.5-flash-lite
ENABLE_GEMINI_LANGUAGE_VERIFY=true
```

Keep the key in `.env`, which Git ignores. The model sees fixed-vocabulary
customer context and the agent's approved reply. The local agent decides
outcomes and TMS actions. Unsafe or failed model output falls back to the
approved deterministic reply.

## Verification

- `pnpm.cmd typecheck` checks TypeScript.
- `pnpm.cmd test` runs automated tests.
- `pnpm.cmd run test:ops` exercises Ops filters, takeover, human reply, timeline and metrics with synthetic PostgreSQL data.
- `pnpm.cmd run test:handoff` checks order logging and STOP cancellation.
- `pnpm.cmd run test:telegram` checks secure Telegram linking, webhook validation,
  update deduplication and reply-delivery retry behavior with a mocked bot API.
- `pnpm.cmd run test:write-recovery` exercises concurrent durable-write recovery with a simulated TMS.
- `pnpm.cmd run eval` replays the 300-conversation pilot pack locally.
- With `ENABLE_EVAL_HOOKS=true`, `pnpm.cmd run test:agent-live` checks TMS write workflows and reminders with an isolated tenant.
- `GET /api/ndrs/:id/timeline` lists ingestion timeline events for an NDR.

## Project notes

- The local pilot pack is excluded from Git because it contains customer data. Keep API keys and local environment files out of the public repository.
- The TMS client retries transient failures with the unchanged idempotency key. PostgreSQL action intents support automatic write recovery.
- The local event table intentionally omits names, phone numbers and full addresses. The hosted TMS remains the source of shipment details.
- Discovery and implementation notes are in `docs/discovery.md` and `docs/build-plan.md`.
- Conversation setup is in `docs/day-2.md`.

## Bonus feature — Order support logging

Product, billing, refund and unclear messages are acknowledged and logged in
PostgreSQL. This does not pause delivery automation. The Ops console has a
support queue, and STOP cancels open handoffs. Automatic notifications are
not configured.

## Pilot limitations

The 300-conversation replay currently matches 300/300, but it measures the
supplied development set rather than unseen customer performance. The chat is
a browser pilot channel. A public deployment still needs its production
channel, access plan, database and TMS configuration. Telegram backup is
implemented but remains disabled until bot credentials are configured; it also
requires a public HTTPS webhook and operator access control before deployment.

### Local edge-case checks

Run `node --env-file=.env tests/run-edge-plan.mjs --db` after the PostgreSQL migrations. It uses synthetic shipments, simulated TMS and Gemini responses, and writes a numbered report to `docs/edge-plan-results.md`. The same checks run in CI. Brand policies accept an optional `unavailableDates` list of ISO dates in IST for whole-day closures.
