# Implementation plan

## Evidence from the pilot pack

The local pack contains the brief, kickoff transcript, 2,000 NDR events and 300 conversations. All events have unique NDR IDs and AWBs in this pack. Ten brands appear in the event feed. Each event contains customer and address data that must be kept out of third-party prompts and logs.

| Reason | Events | Conversations |
| --- | ---: | ---: |
| CUSTOMER_NOT_REACHABLE | 757 | 101 |
| ADDRESS_ISSUE | 462 | 70 |
| FUTURE_DELIVERY_REQUESTED | 270 | 47 |
| CUSTOMER_REFUSED | 266 | 45 |
| COD_NOT_READY | 245 | 37 |

The 300 samples contain 94 English, 88 Hinglish, 69 Hindi and 49 Tamil conversations. Gold outcomes are 97 reattempt, 55 address_update, 31 prepaid, 26 rto, 21 no_reply, 20 close_politely, 18 redirect, 17 no_promise and 15 opt_out. Eleven address samples carry a must_reject_pincode value. The samples contain zero to three customer turns, with 21 empty lists. These are evaluation examples, not evidence that every future message follows the templates.

Events include attempt numbers 1 and 2, timestamps, COD amounts, remarks and a preferred language that can be null. The hosted sandbox gives each tenant new identifiers and attempt times. Fetch live events rather than hardcoding pack AWBs or dates. The sample gold is not available to the live agent.

## Proposed stack

Use a small TypeScript service with Fastify, PostgreSQL and a React web UI. Keep a durable job table for polling, reminders and write retries. A single worker is enough for the pilot if its leases and rate limiter are shared through the database. Use a deterministic state machine for decisions and validations, with multilingual templates and extraction. An optional model may classify sanitized text into a validated schema. Keep all external writes behind application validation and explicit customer confirmation.

Suggested modules are `tms`, `ingestion`, `conversation`, `policy`, `jobs`, `writeback`, `ops`, and `evaluation`. Store NDRs, conversations, messages, structured proposals, action intents, write attempts, timeline events, brand policies and opt-outs. Keep private fields in restricted storage and redact logs. Store dates in UTC and calculate delivery dates in Asia/Kolkata.

## TMS contract

The sandbox documentation specifies Bearer authentication and 30 requests per minute per key. Create a tenant with `POST /v1/sandbox/tenants` and a name. Use `GET /v1/ndr?status=open&page=1&per_page=50` and follow `next_page` until null. Use `?awb=` for a single NDR and `GET /v1/shipments/{awb}` for status and timeline. Webhooks via `POST /v1/webhooks` are an acceleration path, with polling retained for recovery.

Writes accept `Idempotency-Key`. Use `POST /v1/shipments/{awb}/reattempt` with date, slot and note, `/address` with line1, landmark, city and pincode, `/payment-mode` with `mode: prepaid`, `/rto` with reason, and `/opt-out` with an empty object. Check `GET /v1/pincodes/{pincode}` before address writes. Verify actual response bodies and errors against the sandbox during integration.

Persist each action intent and its stable key before sending. On timeout or 5xx, the write may have succeeded. Retry the same payload with the same key, and reconcile against shipment state and timeline where needed. Never create a new key for a retry. Serialize competing actions for the same NDR, reject stale proposals and surface unresolved writes to Ops. Honor 429 Retry-After, use bounded exponential backoff with jitter for transient failures, and share the per-key request budget across all jobs. Reserve capacity for interactive writes.

## Conversation policy

Start in the known preferred language or a neutral multilingual choice if absent. Adapt to the customer's actual language and script. Ask about the specific failure reason.

| Reason | Expected handling |
| --- | --- |
| CUSTOMER_NOT_REACHABLE | Ask for a suitable date and slot. Confirm before scheduling. |
| FUTURE_DELIVERY_REQUESTED | Collect a permitted date and slot. Clarify ambiguous dates or unavailable Sundays. |
| ADDRESS_ISSUE | Collect house number or flat, street, landmark, city and six-digit pincode. Reject malformed or unserved pincodes and ask again. Confirm the complete correction before writing. |
| COD_NOT_READY | Offer prepaid through the TMS or a valid re-attempt. On confirmation, switch mode and explain that the TMS sends the link. Never claim payment is complete. |
| CUSTOMER_REFUSED | Clarify an uncertain or mistaken refusal once. If the customer explicitly confirms cancellation, record RTO. Avoid arguing. |

Give STOP priority over every pending action, persist suppression, call opt-out idempotently and acknowledge once. Close politely on abuse without a shipment action. Redirect off-topic messages briefly to delivery. Never promise refunds, discounts or free delivery. After silence, send one reminder at a configurable interval, then hand to Ops. Pause automation during human takeover. Record each transition and outgoing message in the timeline.

## Chat and test hooks

Build a WhatsApp-style web chat with a conversation ID and message history. Keep the required hooks exactly as specified. Gate them with an environment flag such as `ENABLE_EVAL_HOOKS=true`.

- `POST /api/eval/conversations` accepts `{"awb", "tms_api_key"}`, fetches the NDR with that key, and returns `{"conversation_id", "messages": [{"text"}]}`.
- `POST /api/eval/conversations/{id}/messages` accepts `{"text"}` and returns `{"messages": [{"text"}]}` after processing and any TMS write-back. Use the tenant key associated with that conversation, never log it, and isolate tenant state.

Use the same conversation service for the chat UI and eval hooks. Keep test hooks disabled by default outside the evaluation deployment. A write still awaiting reconciliation must be visible as pending and must not be reported as successful.

## Ops console

Show a live, filterable shipment list by brand, reason, status and language. Provide a conversation panel, chronological timeline, write status and a takeover control. Human replies use the same opt-out and write validation rules. Show contacted, resolved, delivered rescues, rescue percentage and median resolution time with explicit denominators. Provide an estimated cost per rescued shipment using configurable operating costs.

## Evaluation and delivery

Run all 300 conversations in order through the same agent logic with a fake clock and TMS adapter. Score action accuracy and required fields, plus per-language and per-reason breakdowns. Check malformed pincodes, explicit STOP, abuse, off-topic, no reply, prohibited promises, date boundaries and confirmations. The gold `expected_behaviour` values require behavior checks as well as action matching. Test timeout-after-commit, repeated events, concurrent retries, pagination, 429 and 5xx. Verify a real sandbox write and its timeline before deployment.

Day 1 covers discovery, API verification, data model and ingestion. Day 2 covers conversation policy and multilingual responses. Day 3 covers durable write-back and failure tests. Day 4 covers chat, console and evaluation. Day 5 covers deployment, walkthrough and documentation. Publish a public GitHub repository created after brief unlock, without credentials or raw personal data. Keep pilot data out of the public repository unless publication is explicitly authorized.

## Open decisions

Confirm reminder timing, contact hours, consent and retention rules, maximum re-attempt count, and how final delivery status is exposed. Confirm whether an address update also requires a separate re-attempt and how to handle uncertain writes if the TMS cannot return a prior result. Choose hosting and a permitted model provider only after checking deployment constraints. Voice is a stretch goal after the core flow works.
