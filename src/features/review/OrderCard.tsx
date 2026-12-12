import { ChevronDown, Package } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import type { OrderDto, OrderSnapshotDto } from '@/lib/api-types';
import { cn } from '@/lib/cn';
import type { Tone } from '@/lib/labels';
import { formatCents } from '@/lib/money';
import { formatDateTime } from '@/lib/time';

const ORDER_TONE: Record<string, Tone> = {
  pending: 'info',
  processing: 'info',
  shipped: 'warning',
  delivered: 'success',
  cancelled: 'neutral',
};

interface OrderCardProps {
  orders: OrderDto[];
  /** The target order as the agent saw it — compared with the live order. */
  snapshot: OrderSnapshotDto | null;
  targetOrderId: number | null;
}

/** Live facts for the order in question; anything that changed since the agent looked is flagged. */
export function OrderCard({ orders, snapshot, targetOrderId }: OrderCardProps) {
  const target = orders.find((o) => o.id === targetOrderId) ?? null;
  const others = orders.filter((o) => o.id !== targetOrderId);
  const changes = target && snapshot ? diffSnapshot(snapshot, target) : [];

  return (
    <Card>
      <CardHeader
        title={target ? `Order #${target.id}` : 'Orders'}
        icon={Package}
        actions={target ? <Badge tone={ORDER_TONE[target.status] ?? 'neutral'}>{target.status}</Badge> : null}
      />
      <CardBody className="space-y-4">
        {changes.length > 0 ? (
          <Alert tone="danger" title="Changed since the agent looked">
            <ul className="list-disc pl-4">
              {changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          </Alert>
        ) : null}

        {target ? <OrderFacts order={target} /> : <p className="text-muted-foreground">No order is linked to this action.</p>}

        {others.length > 0 ? (
          <details className="group border-t border-border pt-3">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm text-muted-foreground select-none hover:text-foreground">
              Customer&apos;s other orders ({others.length})
              <ChevronDown className="size-4 text-subtle transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <ul className="mt-3 space-y-2">
              {others.map((order) => (
                <li key={order.id} className="flex items-center justify-between rounded-md bg-muted/60 px-3 py-2">
                  <span className="font-medium text-foreground">#{order.id}</span>
                  <span className="text-muted-foreground tabular-nums">{formatCents(order.paidCents, order.currency)}</span>
                  <Badge tone={ORDER_TONE[order.status] ?? 'neutral'}>{order.status}</Badge>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardBody>
    </Card>
  );
}

function OrderFacts({ order }: { order: OrderDto }) {
  const money = (cents: number) => formatCents(cents, order.currency);
  const rows: [string, string, boolean?][] = [
    ['Paid', money(order.paidCents)],
    ['Refunded', money(order.refundedCents), order.refundedCents > 0],
    ['Refundable', money(order.paidCents - order.refundedCents)],
    ['Placed', formatDateTime(order.placedAt)],
    ['Shipped', order.shippedAt ? formatDateTime(order.shippedAt) : 'Not shipped'],
    ['Delivered', order.deliveredAt ? formatDateTime(order.deliveredAt) : '—'],
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-[110px_1fr] gap-x-4 gap-y-2">
        {rows.map(([label, value, emphasis]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className={cn('text-foreground tabular-nums', emphasis && 'font-semibold text-red-700 dark:text-red-400')}>{value}</dd>
          </div>
        ))}
      </dl>
      <ul className="space-y-1 border-t border-border pt-3">
        {order.items.map((item) => (
          <li key={item.sku} className="flex justify-between gap-3">
            <span className="text-foreground">
              {item.quantity} × {item.name}
            </span>
            <span className="text-muted-foreground tabular-nums">{formatCents(item.unitCents * item.quantity, order.currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function diffSnapshot(before: OrderSnapshotDto, now: OrderDto): string[] {
  const changes: string[] = [];
  if (before.status !== now.status) changes.push(`Status: ${before.status} → ${now.status}`);
  if (before.refundedCents !== now.refundedCents) {
    changes.push(`Refunded: ${formatCents(before.refundedCents)} → ${formatCents(now.refundedCents)}`);
  }
  if (before.shippedAt === null && now.shippedAt !== null) changes.push('The order has shipped');
  return changes;
}
