# Day 3 write recovery

Each confirmed customer action is stored in PostgreSQL with a stable
idempotency key before the TMS request. A per-NDR lock serializes competing
turns and recovery attempts. Different NDRs can progress independently.

The worker checks every 15 seconds and processes up to four shipments in
parallel. The TMS client still shares its in-process request limiter. The
worker records attempts and timeline events, retries uncertain writes with
the original payload and key, and marks exhausted attempts for human review.
It checks the shipment timeline during recovery for diagnostics. Only a
successful write response confirms the action because timeline entries do not
identify the idempotency key.

## Run locally

```powershell
docker compose up -d --wait postgres
pnpm.cmd db:migrate
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd run test:write-recovery
pnpm.cmd dev
```

The recovery check creates eight temporary local shipments, simulates lost
successful responses and runs two recovery workers. It cleans up its own rows
and does not call the hosted TMS.

## Scope

The normal polling integration uses the configured TMS tenant. Evaluation
conversations use keys held in process memory and cannot recover after a
restart. Recovery of production polling actions uses the configured key.
Multi-replica deployments still need a shared TMS rate limiter. Review-required
actions are visible in the action table and timeline. The Ops review UI is
planned for Day 4.
