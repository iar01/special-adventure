# Architecture — Support Operations Console

A Next.js app (UI + API) and a separate worker process, built from one repository, sharing one PostgreSQL database
for business data, the agent trace and the job queue. The LLM runs a bounded tool-calling loop: it can **read and
propose**, never execute. A deterministic policy engine routes every proposal, and a single executor is the only code
that moves money or changes an order.

![System architecture](docs/architecture.png)

<sub>Source: [`docs/architecture.mmd`](docs/architecture.mmd) · vector: [`docs/architecture.svg`](docs/architecture.svg)</sub>

## 1. Request lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant C as Customer / UI
  participant W as web (API)
  participant DB as PostgreSQL
  participant Q as pg-boss queue
  participant K as worker (agent)
  participant L as LLM
  participant R as Reviewer

  C->>W: POST /api/tickets
  W->>DB: insert ticket (status = new)
  W-->>Q: enqueue after commit (ticket row is the outbox, sweep re-enqueues stragglers)
  Q->>K: deliver job (one per ticket)
  K->>DB: claim run (lease 180 s)
  loop ≤ 8 turns, 150 s deadline
    K->>L: messages + tool schemas
    L-->>K: tool calls
    K->>DB: run tool (customer-bound), persist step
  end
  K->>DB: propose action → policy → AUTO executes / REVIEW waits / BLOCKED stops
  DB-->>W: NOTIFY ticket_events (on commit)
  W-->>R: SSE "ticket changed" → UI refetches
  R->>W: approve (expectedVersion)
  W->>DB: lock action + order, re-run policy, execute or 409/422
```

## 2. Agent boundary

Every proposal is evaluated by `src/server/domain/policy.ts` inside a transaction that holds the order's row lock. It
returns named checks and exactly one route:

| Route   | When                                                                                                              | Execution                        |
| ------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| AUTO    | every check passes: cancel of an unshipped order ≤ $200, or full refund ≤ $50 of a delivered order within 30 days | executed in the same transaction |
| REVIEW  | a soft check fails: over a limit, outside the window, replacement, escalation, agent failure                      | only when a human approves       |
| BLOCKED | a hard check fails: not found, not the requester's, refund > paid, already refunded/cancelled, shipped            | never — not even by a human      |

**Enforced in code, not in the prompt.** The LLM has no execute tool. Only `executor.ts` writes refunds,
cancellations, replacements or order money. Approval re-runs the policy under a row lock. PostgreSQL is the backstop:
`CHECK refunded_cents <= paid_cents`, one live refund per order, one active action per order and per ticket
(partial unique indexes), and an append-only `audit_events` table (trigger rejects UPDATE/DELETE/TRUNCATE). The
limits are configuration; set them to 0 and every action needs a human.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> executed: AUTO (same transaction)
  [*] --> blocked: hard check fails
  [*] --> pending_review: REVIEW
  pending_review --> executed: approve + re-check passes
  pending_review --> blocked: approve, re-check now fails (422)
  pending_review --> rejected: reject (note required)
  pending_review --> failed: payment provider error (no money moved)
  executed --> [*]
  blocked --> [*]
  rejected --> [*]
  failed --> [*]
```

Every transition is a compare-and-set (`WHERE status = 'pending_review' AND version = $v`). A second reviewer gets
**409 with the current state** and who decided; the refused attempt is itself audited (`DECISION_CONFLICT`).

## 3. Tool design

Narrow, intent-level tools — `list_my_orders`, `get_order`, `get_policy`, `request_refund`, `request_cancellation`,
`request_replacement`, `escalate`, `finish` — each a zod schema, built per run as **closures over the ticket's
customer**. The model never supplies identity or the final amount: another customer's order returns
`ORDER_NOT_FOUND` (no existence leak, audited); the requested amount is stored next to the validated one. Tools return
facts, not verdicts; proposal tools return the policy result so the agent can reply honestly. The server allows one
business action per run, rejects `finish` before a decision and runs nothing after it. Generic tools (`sql`,
`update_order`) were rejected because they move safety into the prompt.

## 4. Failure handling

| Case                                            | Handling                                                                                          |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Hallucinated order id                           | `ORDER_NOT_FOUND`; any proposal fails `ORDER_EXISTS` → BLOCKED                                    |
| Refund larger than the payment                  | hard check `AMOUNT_WITHIN_PAID`; DB `CHECK` backstop                                              |
| Someone else's order                            | invisible to tools; hard check `OWNER_MATCH`; audit event                                         |
| Two refunds at once                             | order row lock + re-check; unique live refund per order → exactly one succeeds                    |
| Two reviewers approve                           | action row lock + status/version CAS → one 200, the other 409 with who decided                    |
| Refund and cancel racing on one order           | one active action per order (partial unique index) → `DUPLICATE_ACTIVE_ACTION`                    |
| Order changed before approval                   | policy re-run under lock → 422; UI shows what changed since the agent's snapshot                  |
| LLM 429 / 5xx / timeout                         | calls paced per process (`LLM_MIN_INTERVAL_MS`), SDK retries with Retry-After, then queue retries |
| Retries exhausted, 150 s deadline, step limit   | fail closed: one system escalation per ticket, never a double escalation                          |
| Worker crash mid-run                            | lease expires → next attempt times the run out and starts a new one; stale run aborts on write    |
| Lost enqueue (crash between commit and enqueue) | the sweep re-enqueues tickets stuck in `new` for 30 s; `stately` queue + singleton key per ticket |
| Prompt injection                                | customer text is delimited, untrusted data; no text can change a policy or database outcome       |

Timing invariant: run deadline 150 s < lease 180 s < job expiry 240 s, so recovery never takes over a live run.

## 5. Traceability and live updates

`tickets → agent_runs → agent_steps` (every model turn, tool call, arguments, result, latency and tokens, written as
they happen) `→ actions` (checks, policy version, rationale, requested vs validated amount, order snapshot, reviewer,
note) `→ refunds / cancellations / replacements → audit_events` (append-only). pg-boss tables are delivery plumbing,
not the audit trail.

A trigger on `tickets`, `actions`, `agent_runs` and `agent_steps` calls `pg_notify('ticket_events', {ticketId, kind})`.
NOTIFY is transactional, so only committed changes are published and no writer can forget to publish. Each web
process holds one LISTEN connection and fans it out to its SSE clients. Events carry ids only — the browser refetches
through the normal API, so the stream can never expose more than the API does. After a reconnect both sides resync,
because Postgres does not queue notifications for absent listeners. Polling remains the fallback (3 s offline, 30 s
live).

## 6. Build vs buy

| Concern         | Built here                                     | At scale                                                                           |
| --------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| Queue + pub/sub | pg-boss and LISTEN/NOTIFY on the same Postgres | Temporal for durable agent + human-in-the-loop workflows; SQS/Redis for throughput |
| Agent framework | ~150-line bounded loop, OpenAI-compatible SDK  | OpenAI Agents SDK / Vercel AI SDK / LangGraph for multi-agent or streaming         |
| Payments        | fake gateway inside one transaction            | Stripe: two-stage execution, idempotency key = action id, reconciliation job       |
| Observability   | `agent_steps` + trace UI, pino JSON logs       | Langfuse / LangSmith + OpenTelemetry, Sentry, log retention + PII redaction        |
| Auth            | demo reviewer name (not a security boundary)   | SSO + RBAC, approval limits per role, four-eyes for large refunds                  |
| Rate limiting   | in-memory, per process                         | Redis or Postgres-backed counters once there is more than one web instance         |
| Infra           | Railway: web + worker + managed Postgres       | containers on AWS/GCP, IaC, read replicas when needed                              |

## 7. Design decisions

1. **Propose → policy → single executor**, instead of LLM-callable `refund()` tools with checks inside or rules in
   the prompt. Checks inside tools get duplicated between the auto path and the human path; prompts are not
   guarantees. One executor is one place to audit.
2. **Concurrency in the database** — row locks, compare-and-set transitions, partial unique indexes, CHECKs — not an
   in-memory or Redis lock, and not SERIALIZABLE retries. In-memory locks break with a second instance; Redis still
   needs DB idempotency; SERIALIZABLE needs retry loops and is harder to reason about. Proven by tests that fire 20
   concurrent approvals and 20 concurrent refunds and assert exactly one effect.
3. **Postgres for everything (queue, trace, pub/sub)** instead of adding Redis/Kafka. Enqueue and notify share the
   transaction boundary of the data they describe, there is one system to back up, and nothing can disagree with the
   source of truth. Revisit when job throughput or fan-out outgrows one database.
4. **An escalation is just an action in `pending_review`** — no separate approval table or service, so there is one
   source of truth for "what is waiting for a human" and no cross-table race.

## 8. Known limitations

One refund per order (no partial-refund sequences); demo identity for customers and reviewers; approve-and-execute is
atomic only because the payment gateway is fake (a real provider becomes two-stage, never a lock held across a network
call); free-tier LLM latency (30–75 s per run) and rate limits; rate limits are per process.
