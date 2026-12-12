/*
 * API response shapes — the contract between route handlers and UI hooks. Client-safe.
 * Dates are ISO strings; money is integer cents.
 */
import type { QueueView } from './schemas';

export type ActionType = 'REFUND' | 'CANCEL' | 'REPLACEMENT' | 'ESCALATE';
export type ActionRoute = 'AUTO' | 'REVIEW' | 'BLOCKED';
export type ActionStatus = 'pending_review' | 'executed' | 'rejected' | 'blocked' | 'failed';
export type TicketStatus =
  'new' | 'processing' | 'auto_resolved' | 'awaiting_review' | 'resolved' | 'closed';

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface PolicyCheckDto {
  code: string;
  severity: 'HARD' | 'SOFT';
  passed: boolean;
  detail: string;
}

export interface ActionDto {
  id: string;
  ticketId: string;
  runId: string | null;
  type: ActionType;
  route: ActionRoute;
  status: ActionStatus;
  requestedOrderRef: string | null;
  orderId: number | null;
  requestedAmountCents: number | null;
  amountCents: number | null;
  policyVersion: string;
  policyChecks: PolicyCheckDto[];
  agentRationale: string | null;
  confidence: string | null;
  orderSnapshot: OrderSnapshotDto | null;
  decidedBy: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  executedAt: string | null;
  version: number;
  createdAt: string;
}

export interface OrderSnapshotDto {
  id: number;
  status: string;
  paidCents: number;
  refundedCents: number;
  shippedAt: string | null;
  deliveredAt: string | null;
  version: number;
}

export interface OrderDto {
  id: number;
  status: string;
  currency: string;
  totalCents: number;
  paidCents: number;
  refundedCents: number;
  placedAt: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  version: number;
  items: { sku: string; name: string; quantity: number; unitCents: number }[];
}

export interface CustomerDto {
  id: string;
  name: string;
  email: string;
}

export interface AgentStepDto {
  seq: number;
  kind: 'llm' | 'tool_call' | 'tool_result' | 'system';
  toolName: string | null;
  payload: unknown;
  isError: boolean;
  latencyMs: number | null;
  createdAt: string;
}

export interface AgentRunDto {
  id: string;
  attempt: number;
  status: string;
  model: string | null;
  promptVersion: string | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  summary: string | null;
  inputTokens: number;
  outputTokens: number;
  steps: AgentStepDto[];
}

export interface AuditEventDto {
  id: number;
  at: string;
  actorType: string;
  actor: string;
  entity: string;
  entityId: string;
  event: string;
  data: unknown;
}

export interface QueueItemDto {
  ticketId: string;
  body: string;
  ticketStatus: TicketStatus;
  createdAt: string;
  customerName: string;
  bucket: Exclude<QueueView, 'all'>;
  action: Pick<
    ActionDto,
    | 'id'
    | 'type'
    | 'route'
    | 'status'
    | 'amountCents'
    | 'orderId'
    | 'requestedOrderRef'
    | 'decidedBy'
    | 'decidedAt'
    | 'version'
  > | null;
  /** One-line reason: the first failed check, hard before soft. */
  reason: string | null;
}

export interface QueueResponse {
  items: QueueItemDto[];
  counts: Record<QueueView, number>;
}

export interface TicketDetailDto {
  ticket: {
    id: string;
    subject: string | null;
    body: string;
    status: TicketStatus;
    customerReply: string | null;
    createdAt: string;
    updatedAt: string;
  };
  customer: CustomerDto;
  actions: ActionDto[];
  orders: OrderDto[];
  runs: AgentRunDto[];
  audit: AuditEventDto[];
}

export interface DecisionResponse {
  action: ActionDto;
}

export interface SessionResponse {
  reviewer: string | null;
}
