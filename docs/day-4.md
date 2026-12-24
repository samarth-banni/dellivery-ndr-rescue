# Day 4 chat and Ops console

The local web UI is served by Fastify:

- `/` and `/ops` show the filterable operations console.
- Click a shipment for its conversation, timeline and human-takeover controls.
- `/chat/{conversation-id}` opens the WhatsApp-style browser chat.
- The Order support navigation shows the bonus support log.

## Metrics definitions

- **Contacted** counts poll-origin conversations with an initial agent message in PostgreSQL.
- **Resolved** counts completed agent workflows.
- **Rescued** counts TMS-observed delivered shipments with a confirmed reattempt, address or prepaid request.
- **Rescue rate** is delivered divided by confirmed rescue requests. Unobserved TMS status remains unverified.
- **Time to resolve** is the median from the TMS failed-attempt timestamp to the recorded resolution.
- **Estimated cost per rescue** divides contacted conversations × `OPS_COST_PER_CONTACT_INR` by observed delivered rescues. A missing cost or denominator displays a dash.

The server checks up to three eligible shipments each minute. Unsuccessful
observations do not update the last known result.

## Gemini classification

Gemini can classify ambiguous delivery intent, verify uncertain language and
rephrase approved customer replies.
Configure the API key and lightweight model in `.env`:

```env
ENABLE_LLM=true
GEMINI_API_KEY=your-local-gemini-api-key
GEMINI_MODEL=gemini-3.5-flash-lite
ENABLE_GEMINI_LANGUAGE_VERIFY=true
```

The app sends only fixed-vocabulary customer context and the agent's already
approved reply. Its system prompt restricts responses to delivery support and
blocks unrelated creative or coding requests, invented details, discounts,
refunds and claims that a TMS action succeeded. The model cannot trigger TMS
writes. PII-bearing replies bypass Gemini, and unsafe or failed model output
falls back to the deterministic reply. Keep the key in `.env`, which Git ignores.

## Run and verify

```powershell
pnpm.cmd db:migrate
pnpm.cmd dev
pnpm.cmd run test:ops
pnpm.cmd run test:handoff
pnpm.cmd run eval
```

The customer channel is a WhatsApp-style web chat. The optional Telegram adapter uses the same conversation service and has a local test with a simulated Telegram API.
Automated team notifications for order support are not configured.
