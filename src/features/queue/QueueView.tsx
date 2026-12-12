'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Ban,
  CheckCheck,
  ChevronRight,
  Inbox,
  Layers,
  Loader2,
  UserCheck,
  XCircle,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { ACTION_ICON } from '@/components/action-icons';
import { Alert } from '@/components/ui/Alert';
import { Avatar } from '@/components/ui/Avatar';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { RelativeTime } from '@/components/ui/RelativeTime';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { QueueItemDto } from '@/lib/api-types';
import { cn } from '@/lib/cn';
import { ACTION_TYPE_LABEL } from '@/lib/labels';
import { formatCents } from '@/lib/money';
import { QUEUE_VIEWS, QueueViewSchema, type QueueView as View } from '@/lib/schemas';
import { useQueue } from './hooks';

const VIEW_META: Record<View, { label: string; icon: LucideIcon; description: string }> = {
  review: {
    label: 'Needs review',
    icon: Inbox,
    description: 'Actions the AI was not allowed to take on its own. Approving executes them.',
  },
  in_progress: { label: 'Agent working', icon: Loader2, description: 'Requests the AI agent is still handling.' },
  auto: { label: 'Auto-executed', icon: Zap, description: 'Low-risk actions the policy allowed the AI to execute.' },
  approved: { label: 'Approved', icon: UserCheck, description: 'Actions a reviewer approved and the system executed.' },
  blocked: { label: 'Blocked', icon: Ban, description: 'Requests refused by a hard guardrail. Nobody can approve these.' },
  closed: { label: 'Rejected / failed', icon: XCircle, description: 'Rejected by a reviewer or failed at the payment provider.' },
  all: { label: 'All requests', icon: Layers, description: 'Every support request, newest first.' },
};

const SIDEBAR_ORDER: View[] = ['review', 'in_progress', 'auto', 'approved', 'blocked', 'closed', 'all'];

export function QueueView() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const parsed = QueueViewSchema.safeParse(params.get('view') ?? undefined);
  const view: View = parsed.success ? parsed.data : 'review';
  const queue = useQueue(view);
  const meta = VIEW_META[view];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[230px_minmax(0,1fr)]">
      <nav aria-label="Queue views" className="space-y-1">
        <p className="px-3 pb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Views</p>
        {SIDEBAR_ORDER.filter((v) => QUEUE_VIEWS.includes(v)).map((item) => {
          const { label, icon: Icon } = VIEW_META[item];
          const active = item === view;
          const count = queue.data?.counts[item];
          const urgent = item === 'review' && (count ?? 0) > 0;
          return (
            <button
              key={item}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => router.replace(`${pathname}?view=${item}`, { scroll: false })}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors',
                active ? 'bg-card font-medium text-foreground shadow-xs ring-1 ring-border' : 'text-muted-foreground hover:bg-card/70',
              )}
            >
              <Icon className={cn('size-4', active ? 'text-indigo-600 dark:text-indigo-400' : 'text-subtle')} aria-hidden="true" />
              <span className="flex-1">{label}</span>
              <span
                className={cn(
                  'min-w-6 rounded-full px-1.5 py-0.5 text-center text-xs tabular-nums',
                  urgent
                    ? 'bg-amber-100 font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'text-muted-foreground',
                )}
              >
                {count ?? '–'}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="min-w-0 space-y-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-foreground">{meta.label}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{meta.description}</p>
          </div>
          <LiveIndicator refreshing={queue.isFetching} />
        </div>

        {queue.isError ? (
          <Alert tone="danger" title="Could not load the queue">
            {queue.error.message}
          </Alert>
        ) : null}

        <Card className="overflow-hidden">
          {queue.isPending ? <SkeletonRows /> : null}
          {queue.data && queue.data.items.length === 0 ? (
            <EmptyState
              icon={view === 'review' ? CheckCheck : meta.icon}
              title={view === 'review' ? 'All caught up' : `Nothing in “${meta.label}”`}
              hint={view === 'review' ? 'No action is waiting for a decision.' : undefined}
            />
          ) : null}
          {queue.data && queue.data.items.length > 0 ? <QueueTable items={queue.data.items} /> : null}
        </Card>
      </div>
    </div>
  );
}

function LiveIndicator({ refreshing }: { refreshing: boolean }) {
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
      <span className="relative flex size-2">
        <span className={cn('absolute inline-flex size-full rounded-full bg-emerald-400 opacity-75', refreshing && 'animate-ping')} />
        <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
      </span>
      Live
    </span>
  );
}

function QueueTable({ items }: { items: QueueItemDto[] }) {
  // Fixed layout + explicit widths: every row has the same compact height, long text truncates.
  return (
    <table className="w-full table-fixed text-sm">
      <colgroup>
        <col className="w-[30%]" />
        <col className="w-[17%]" />
        <col className="w-[10%]" />
        <col className="w-[14%]" />
        <col />
        <col className="w-[150px]" />
      </colgroup>
      <thead className="border-b border-border bg-muted/50 text-left text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="px-5 py-2.5 font-medium">Request</th>
          <th scope="col" className="px-3 py-2.5 font-medium">Proposed action</th>
          <th scope="col" className="px-3 py-2.5 text-right font-medium">Amount</th>
          <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
          <th scope="col" className="px-3 py-2.5 font-medium max-xl:hidden">Why</th>
          <th scope="col" className="px-5 py-2.5 text-right font-medium">Received</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {items.map((item) => (
          <tr key={item.ticketId} className="group relative transition-colors hover:bg-muted/50">
            <td className="px-5 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={item.customerName} />
                <div className="min-w-0 flex-1">
                  <Link
                    href={`/tickets/${item.ticketId}`}
                    className="block truncate font-medium text-foreground after:absolute after:inset-0 after:content-['']"
                  >
                    {item.customerName}
                  </Link>
                  <p className="truncate text-muted-foreground" title={item.body}>
                    {item.body}
                  </p>
                </div>
              </div>
            </td>
            <td className="truncate px-3 py-3">{item.action ? <ActionSummary action={item.action} /> : <Dash />}</td>
            <td className="truncate px-3 py-3 text-right font-medium text-foreground tabular-nums">
              {item.action && item.action.amountCents !== null ? formatCents(item.action.amountCents) : <Dash />}
            </td>
            <td className="px-3 py-3">
              <StatusBadge status={item.action?.status ?? null} />
            </td>
            <td className="truncate px-3 py-3 text-muted-foreground max-xl:hidden" title={item.reason ?? undefined}>
              {decidedLabel(item) ?? item.reason ?? ''}
            </td>
            <td className="px-5 py-3 text-right whitespace-nowrap text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <RelativeTime iso={item.createdAt} />
                <ChevronRight className="size-4 text-subtle transition-colors group-hover:text-muted-foreground" aria-hidden="true" />
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** For decided items, who decided is the useful "why"; otherwise the policy reason. */
function decidedLabel(item: QueueItemDto): string | null {
  const action = item.action;
  if (!action || action.status === 'pending_review' || action.status === 'blocked') return null;
  if (action.route === 'AUTO') return 'Executed automatically by policy';
  return action.decidedBy ? `Decided by ${action.decidedBy}` : null;
}

function ActionSummary({ action }: { action: NonNullable<QueueItemDto['action']> }) {
  const Icon = ACTION_ICON[action.type];
  const order =
    action.orderId !== null ? `#${action.orderId}` : action.requestedOrderRef ? `“${action.requestedOrderRef}”` : null;
  return (
    <span className="inline-flex max-w-full items-center gap-2 text-foreground/80">
      <span className="flex size-6 items-center justify-center rounded-md bg-muted">
        <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
      </span>
      {ACTION_TYPE_LABEL[action.type]}
      {order ? <span className="text-subtle">{order}</span> : null}
    </span>
  );
}

function Dash() {
  return <span className="text-subtle">—</span>;
}

function SkeletonRows() {
  return (
    <div className="divide-y divide-border" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-5 py-4">
          <div className="size-8 animate-pulse rounded-full bg-muted" />
          <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
          <div className="ml-auto h-3 w-16 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}
