# Architecture — Support Operations Console


Next.js (App Router) app for UI + API, a separate pg-boss worker process from the same repo, PostgreSQL for data, trace
and jobs. The LLM runs a bounded tool-calling loop. It can read and **propose**; it can never execute.

## 1. Agent boundary

Every proposal goes through a deterministic policy engine (`src/server/domain/policy.ts`) inside a transaction that
holds the order's row lock. It returns named checks and one route:

| Route   | When                                                                                                           | Execution                        |
| ------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| AUTO    | all checks pass: cancel of an unshipped order ≤ $200, or full refund ≤ $50 of a delivered order within 30 days | executed in the same transaction |
| REVIEW  | a soft check fails: over limit, outside window, replacement, low confidence, escalation, agent failure         | only when a human approves       |
| BLOCKED | a hard check fails: not found, not the requester's, refund > paid, already refunded/cancelled, shipped         | never — not even by a human      |

Enforced in code, not prompts: the LLM has no execute tool; only `executor.ts` writes refunds, cancellations or order
money; approval re-runs the policy under a row lock; Postgres constraints are the backstop
(`CHECK refunded_cents <= paid_cents`, one live refund per order, one active action per order). Limits are env config —
set them to 0 and every action needs a human.

**Action state machine:** `pending_review → executed | rejected | blocked | failed`; AUTO inserts directly as `executed`,
hard failures directly as `blocked`. All other states are terminal. Every transition is a conditional update
(`WHERE status = 'pending_review' AND version = $v`), so a second reviewer gets 409 with the current state.

## 2. Tool design

Narrow, intent-level tools — `list_my_orders`, `get_order`, `get_policy`, `request_refund`, `request_cancellation`,
`request_replacement`, `escalate`, `finish` — zod-validated and built per run as closures over the ticket's customer.
The model never supplies identity or the final amount: another customer's order returns `ORDER_NOT_FOUND` (no
existence leak, audited); the requested amount is stored next to the validated one. Tools return facts, not verdicts;
proposal tools return the policy result so the agent can reply honestly. The server allows one business action per run
and nothing after `finish`. Why: generic tools (SQL, `update_order`) would move safety into the prompt.

## 3. Failure handling

| Case                                               | Handling                                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Hallucinated order ID                              | `ORDER_NOT_FOUND`; any proposal fails `ORDER_EXISTS` → BLOCKED                                                      |
| Refund larger than payment                         | hard check `AMOUNT_WITHIN_PAID`; DB `CHECK` backstop                                                                |
| Someone else's order                               | invisible to tools; hard check `OWNER_MATCH`; audit event                                                           |
| Two refunds at once                                | order row lock + re-check; unique live refund per order → exactly one succeeds                                      |
| Two reviewers approve                              | action row lock + status/version check → one 200, one 409 with who decided                                          |
| Refund and cancel on one order at once             | one active action per order (DB index) → second gets `DUPLICATE_ACTIVE_ACTION`                                      |
| State changed before approval                      | re-evaluated under lock → 422, UI shows diff vs the agent's order snapshot                                          |
| LLM error, 90s deadline, step limit, bad tool args | fail closed: system escalation (only one per ticket)                                                                |
| Worker crash mid-run                               | run lease (120s) expires → next attempt marks it timed out and starts a new run; stale run aborts on its next write |
| Prompt injection                                   | customer text is data; no prompt can change a policy or DB outcome                                                  |

## 4. Traceability

`tickets → agent_runs → agent_steps` (every LLM turn, tool call, args, result, latency; written as they happen)
`→ actions` (checks, policy version, rationale, requested vs validated amount, order snapshot, reviewer, note)
`→ refunds / cancellations → audit_events` (append-only, enforced by a DB trigger). pg-boss job tables are delivery
plumbing, not the audit trail.

## 5. Build vs buy

| Concern         | Built here                                      | At scale                                                                          |
| --------------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| Queue           | pg-boss on Postgres (no new infra)              | Temporal for durable agent + human-in-the-loop workflows, or SQS                  |
| Agent framework | ~150-line bounded loop                          | OpenAI Agents SDK / Vercel AI SDK / LangGraph when multi-agent or streaming       |
| Payments        | fake gateway, one transaction                   | Stripe; two-stage execution with idempotency key = action id + reconciliation job |
| Observability   | `agent_steps` + trace UI                        | Langfuse / LangSmith + OpenTelemetry, Sentry                                      |
| Logging         | pino JSON with correlation IDs                  | Datadog / Grafana Loki, PII redaction, retention                                  |
| Auth            | demo reviewer name (not a security boundary)    | SSO + RBAC, approval limits per role, 4-eyes for large refunds                    |
| Infra           | one web service + one worker + managed Postgres | containers on AWS/GCP, IaC, read replicas when needed                             |

## 6. Design decisions

1. **Propose → policy → single executor**, not LLM-callable `refund()` tools with checks inside, and not prompt rules.
   Checks inside tools get duplicated between the auto and human paths; prompts are not guarantees. One executor = one
   place to audit and to point at in a review.
2. **Concurrency in the database** (row locks, conditional state transitions, partial unique indexes, CHECKs), not a
   Redis/in-memory lock or SERIALIZABLE retries. In-memory locks break with more than one instance; Redis still needs DB
   idempotency; SERIALIZABLE needs retry loops and is harder to reason about.
3. **No separate escalation table or approval service.** An escalation is an action in `pending_review`. A second table
   means two sources of truth for one state, which creates exactly the race conditions this system must avoid.
4. **Atomic approve-and-execute for this build.** With a fake gateway there is no network call, so approval and
   execution commit together and the UI can never show "approved" for a refund that did not happen. With a real
   provider this becomes two stages (`executing` state, idempotency key, reconciliation) — never a DB lock held across
   a network call.

## 7. Known limitations

One refund per order (no partial-refund sequences); demo identity for customers and reviewers.

**Live updates (pub/sub).** A trigger on `tickets`, `actions`, `agent_runs` and `agent_steps` calls `pg_notify('ticket_events', {ticketId, kind})`. NOTIFY is transactional, so only committed changes are published, and no writer (web, worker, script) can forget to publish. Each web process holds one LISTEN connection and fans it out to its SSE clients (`/api/events`). Events carry ids only; the browser refetches through the normal API, so the stream can never expose more than the API does. Postgres does not queue notifications for a disconnected listener, so after a reconnect the server and the browser both trigger a full refetch (`resync`). Polling stays as the fallback: every 3s when the stream is down, every 30s as a safety net when it is up. A separate broker (Redis) would add a moving part for no gain at this scale, because Postgres is already the source of truth.
