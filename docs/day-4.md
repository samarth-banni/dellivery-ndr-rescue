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
- **Time to resolve** is the median from conversation creation to resolved timestamp.

The server checks up to three eligible shipments each minute. Unsuccessful
observations do not update the last known result.

## Optional FreeLLMAPI

FreeLLMAPI exposes OpenAI-compatible chat completions. Use the base URL shown
in your FreeLLMAPI dashboard:

```env
ENABLE_LLM=true
LLM_PROVIDER=freellmapi
FREELLMAPI_BASE_URL=http://127.0.0.1:3001/v1
FREELLMAPI_API_KEY=your-local-unified-key
FREELLMAPI_MODEL=auto
```

Use `auto` for FreeLLMAPI model routing. Each upstream provider's quotas still
apply. The app sends only allowlisted language and intent markers and accepts
only predefined language or intent labels. It does not request free-form
customer responses and does not allow model output to trigger TMS writes.
Unknown or failed model calls fall back to deterministic agent logic. Keep
the unified API key in `.env`, which Git ignores.

## Run and verify

```powershell
pnpm.cmd db:migrate
pnpm.cmd dev
pnpm.cmd run test:ops
pnpm.cmd run test:handoff
pnpm.cmd run eval
```

The customer channel here is a browser pilot, not a WhatsApp or Telegram
integration. Before production deployment, Day 5 still needs an agreed
customer-access plan and a FreeLLMAPI endpoint reachable by the server.
Automated team notifications for order support are not configured.
