# Architecture — Support Operations Console

A Next.js app (UI + API) and a separate worker process, built from one repository, sharing one PostgreSQL database
for business data, the agent trace and the job queue. The LLM runs a bounded tool-calling loop: it can **read and
propose**, never execute. A deterministic policy engine routes every proposal, and a single executor is the only code
that moves money or changes an order.

![System architecture](docs/architecture.png)

<sub>Source: [`docs/architecture.mmd`](docs/architecture.mmd) · vector: [`docs/architecture.svg`](docs/architecture.svg)</sub>

**Flow:** a ticket is inserted and a job enqueued after commit → the worker claims a run (lease) and loops LLM ↔
tools (≤ 8 turns, 150 s) → the agent's proposal goes through the policy → AUTO executes in the same transaction,
REVIEW waits for a human, BLOCKED stops → a trigger publishes the change → reviewers' screens refresh via SSE.

## 1. Agent boundary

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

## 2. Tool design

Narrow, intent-level tools — `list_my_orders`, `get_order`, `get_policy`, `request_refund`, `request_cancellation`,
`request_replacement`, `escalate`, `finish` — each a zod schema, built per run as **closures over the ticket's
customer**. The model never supplies identity or the final amount: another customer's order returns
`ORDER_NOT_FOUND` (no existence leak, audited); the requested amount is stored next to the validated one. Tools return
facts, not verdicts; proposal tools return the policy result so the agent can reply honestly. The server allows one
business action per run, rejects `finish` before a decision and runs nothing after it. Generic tools (`sql`,
`update_order`) were rejected because they move safety into the prompt.

## 3. Failure handling

| Case                                            | Handling                                                                                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Hallucinated order id                           | `ORDER_NOT_FOUND`; any proposal fails `ORDER_EXISTS` → BLOCKED                              |
| Refund larger than the payment                  | hard check `AMOUNT_WITHIN_PAID`; DB `CHECK` backstop                                        |
| Someone else's order                            | invisible to tools; hard check `OWNER_MATCH`; audit event                                   |
| Two refunds at once                             | order row lock + re-check; unique live refund per order → exactly one succeeds              |
| Two reviewers approve                           | action row lock + status/version CAS → one 200, the other 409 with who decided              |
| Refund and cancel racing on one order           | one active action per order (partial unique index) → `DUPLICATE_ACTIVE_ACTION`              |
| Order changed before approval                   | policy re-run under lock → 422; UI shows what changed since the agent's snapshot            |
| LLM 429 / 5xx / timeout / step limit / deadline | paced calls, retries with Retry-After, then fail closed: one system escalation per ticket   |
| Worker crash or lost job                        | run lease expires and a new run starts; a sweep re-enqueues tickets stuck in `new`          |
| Prompt injection                                | customer text is delimited, untrusted data; no text can change a policy or database outcome |

Timing invariant: run deadline 150 s < lease 180 s < job expiry 240 s, so recovery never takes over a live run.

## 4. Traceability and live updates

`tickets → agent_runs → agent_steps` (every model turn, tool call, arguments, result, latency and tokens, written as
they happen) `→ actions` (checks, policy version, rationale, requested vs validated amount, order snapshot, reviewer,
note) `→ refunds / cancellations / replacements → audit_events` (append-only). pg-boss tables are delivery plumbing,
not the audit trail.

**Live updates:** a trigger calls `pg_notify` on every committed change; each web process holds one LISTEN
connection and pushes ticket ids to browsers over SSE, which refetch through the normal API (polling is the fallback).
Postgres is also the queue (pg-boss), so data, jobs and events share one transaction boundary.

## 5. Build vs buy

| Concern         | Built here                                     | At scale                                                                           |
| --------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| Queue + pub/sub | pg-boss and LISTEN/NOTIFY on the same Postgres | Temporal for durable agent + human-in-the-loop workflows; SQS/Redis for throughput |
| Agent framework | ~150-line bounded loop, OpenAI-compatible SDK  | OpenAI Agents SDK / Vercel AI SDK / LangGraph for multi-agent or streaming         |
| Payments        | fake gateway inside one transaction            | Stripe: two-stage execution, idempotency key = action id, reconciliation job       |
| Observability   | `agent_steps` + trace UI, pino JSON logs       | Langfuse / LangSmith + OpenTelemetry, Sentry, log retention + PII redaction        |
| Auth            | demo reviewer name (not a security boundary)   | SSO + RBAC, approval limits per role, four-eyes for large refunds                  |
| Rate limiting   | in-memory, per process                         | Redis or Postgres-backed counters once there is more than one web instance         |
| Infra           | Railway: web + worker + managed Postgres       | containers on AWS/GCP, IaC, read replicas when needed                              |

## 6. Design decisions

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

## 7. Known limitations

One refund per order (no partial-refund sequences); demo identity for customers and reviewers; approve-and-execute is
atomic only because the payment gateway is fake (a real provider becomes two-stage, never a lock held across a network
call); free-tier LLM latency (30–75 s per run) and rate limits; rate limits are per process.
