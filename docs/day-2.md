# Day 2 conversation agent

The agent uses deterministic multilingual intent and field extraction, translated replies and a state machine. It supports English, Hinglish, Hindi and Tamil. It asks for confirmation before re-attempt, address, prepaid and RTO writes. STOP immediately suppresses future messages and records TMS opt-out. An unanswered initial message receives one reminder after 30 minutes and escalates after a further 30 minutes.

## Run locally

```powershell
docker compose up -d --wait postgres
pnpm db:migrate
pnpm sync
pnpm dev
```

The sync initializes a persistent conversation for each pilot NDR. View the first 100 at `GET /api/conversations`. Read a conversation at `GET /api/conversations/{id}` and send a message to `POST /api/conversations/{id}/messages` with `{"text":"Kal subah aa jana"}`. The web chat and Ops console remain for a later day.

## Evaluation hooks

Set `ENABLE_EVAL_HOOKS=true` in the deployment environment to enable the two required routes. They are disabled by default. The start route reads the supplied AWB using the supplied TMS key. The message route waits for processing and TMS write-back. The supplied key is kept in process memory for the evaluation conversation. A process restart requires starting that evaluation conversation again.

## Checks

- `pnpm typecheck` and `pnpm test` cover local behavior and edge cases.
- `pnpm run eval` replays the 300 provided samples offline with a fixed IST clock and a simulated pincode service. The current replay matched 300/300 actions and required re-attempt/address fields, including rejection of 11 malformed pincodes. These are the same examples used during development. This does not measure unseen conversation accuracy or live serviceability.
- With the API running with evaluation hooks enabled, `pnpm test:agent-live` creates a separate sandbox tenant and checks all five TMS writes, concurrent reschedule deduplication, opt-out suppression, and the reminder/escalation path.

## Remaining work

The agent uses local rule-based language understanding. It has no external LLM dependency. Novel phrasing may need clarification or a human. Day 3 should add recovery and reconciliation for persisted uncertain writes after retries are exhausted or the process restarts.

The default agent runs locally. An optional Gemini classifier can help with unfamiliar phrasing. It receives a short, fixed-vocabulary representation of the current message, with unknown words and numbers removed. Address flows stay local. It returns an intent hint only. Confirmation and TMS actions remain under application control. Provider errors fall back to local clarification.

To enable it, add `ENABLE_LLM=true`, `GEMINI_API_KEY=...` and optionally `GEMINI_MODEL=gemini-3.5-flash-lite` to the local `.env`, then restart the API. Keep the key out of Git. Google's free-tier terms indicate that data may be used to improve products. Review those terms before enabling it for real customers. The model sees only allowlisted words and language, with no conversation history.
