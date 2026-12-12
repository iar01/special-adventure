import type {
  ActionDto,
  AgentStepDto,
  AuditEventDto,
  OrderDto,
  OrderSnapshotDto,
  PolicyCheckDto,
} from '@/lib/api-types';
import type { Action, AgentStep, AuditEvent, Order, OrderItem } from '@/server/db/schema';

const iso = (date: Date | null): string | null => (date ? date.toISOString() : null);

export function toActionDto(action: Action): ActionDto {
  return {
    id: action.id,
    ticketId: action.ticketId,
    runId: action.runId,
    type: action.type,
    route: action.route,
    status: action.status,
    requestedOrderRef: action.requestedOrderRef,
    orderId: action.orderId,
    requestedAmountCents: action.requestedAmountCents,
    amountCents: action.amountCents,
    policyVersion: action.policyVersion,
    policyChecks: (action.policyChecks ?? []) as PolicyCheckDto[],
    agentRationale: action.agentRationale,
    confidence: action.confidence,
    orderSnapshot: (action.orderSnapshot ?? null) as OrderSnapshotDto | null,
    decidedBy: action.decidedBy,
    decisionNote: action.decisionNote,
    decidedAt: iso(action.decidedAt),
    executedAt: iso(action.executedAt),
    version: action.version,
    createdAt: action.createdAt.toISOString(),
  };
}

export function toOrderDto(order: Order, items: OrderItem[]): OrderDto {
  return {
    id: order.id,
    status: order.status,
    currency: order.currency,
    totalCents: order.totalCents,
    paidCents: order.paidCents,
    refundedCents: order.refundedCents,
    placedAt: order.placedAt.toISOString(),
    shippedAt: iso(order.shippedAt),
    deliveredAt: iso(order.deliveredAt),
    cancelledAt: iso(order.cancelledAt),
    version: order.version,
    items: items.map(({ sku, name, quantity, unitCents }) => ({ sku, name, quantity, unitCents })),
  };
}

export function toStepDto(step: AgentStep): AgentStepDto {
  return {
    seq: step.seq,
    kind: step.kind,
    toolName: step.toolName,
    payload: step.payload,
    isError: step.isError,
    latencyMs: step.latencyMs,
    createdAt: step.createdAt.toISOString(),
  };
}

export function toAuditDto(event: AuditEvent): AuditEventDto {
  return {
    id: event.id,
    at: event.at.toISOString(),
    actorType: event.actorType,
    actor: event.actor,
    entity: event.entity,
    entityId: event.entityId,
    event: event.event,
    data: event.data,
  };
}

/** The first failed check, hard before soft — the one-line "why" for the queue. */
export function primaryReason(checks: PolicyCheckDto[]): string | null {
  const failed = checks.filter((c) => !c.passed);
  const first = failed.find((c) => c.severity === 'HARD') ?? failed[0];
  return first ? first.detail : null;
}
