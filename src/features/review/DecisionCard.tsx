import { Bot, Clock, Gauge, Mail } from 'lucide-react';
import { ACTION_ICON } from '@/components/action-icons';
import { Alert } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { RelativeTime } from '@/components/ui/RelativeTime';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type { ActionDto, CustomerDto } from '@/lib/api-types';
import { cn } from '@/lib/cn';
import { ACTION_TYPE_LABEL } from '@/lib/labels';
import { formatCents } from '@/lib/money';
import { DecisionControls } from './DecisionControls';
import { verdictFor } from './verdict';

const ACCENT = {
  warning: 'border-t-amber-400',
  danger: 'border-t-red-500',
  success: 'border-t-emerald-500',
  neutral: 'border-t-zinc-300',
  info: 'border-t-sky-400',
} as const;

interface DecisionCardProps {
  ticketId: string;
  action: ActionDto;
  customer: CustomerDto;
  receivedAt: string;
  reviewer: string | null;
}

/** The first thing a reviewer sees: what the AI wants to do, where it stands and why — and the decision. */
export function DecisionCard({ ticketId, action, customer, receivedAt, reviewer }: DecisionCardProps) {
  const verdict = verdictFor(action);
  const Icon = ACTION_ICON[action.type];
  const amountDiffers = action.requestedAmountCents !== null && action.requestedAmountCents !== action.amountCents;

  return (
    <Card className={cn('border-t-4', ACCENT[verdict.tone])}>
      <div className="flex flex-col gap-6 p-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
            <Bot className="size-4 text-indigo-500 dark:text-indigo-400" aria-hidden="true" />
            AI proposal
            <StatusBadge status={action.status} />
            {action.confidence ? (
              <Badge>
                <Gauge className="size-3" aria-hidden="true" />
                {action.confidence} confidence
              </Badge>
            ) : null}
          </div>

          <div className="flex items-start gap-4">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400">
              <Icon className="size-6" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {ACTION_TYPE_LABEL[action.type]}
                {action.amountCents !== null ? <span className="tabular-nums"> {formatCents(action.amountCents)}</span> : null}
              </h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {action.orderId !== null
                  ? `Order #${action.orderId}`
                  : action.requestedOrderRef
                    ? `Requested order “${action.requestedOrderRef}” — not on this customer's account`
                    : 'No order involved'}
                {amountDiffers && action.requestedAmountCents !== null ? (
                  <span className="text-amber-700 dark:text-amber-400"> · agent asked for {formatCents(action.requestedAmountCents)}</span>
                ) : null}
              </p>
            </div>
          </div>

          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <dt className="sr-only">Customer</dt>
              <dd className="font-medium text-foreground/80">{customer.name}</dd>
            </div>
            <div className="flex items-center gap-1.5">
              <Mail className="size-3.5" aria-hidden="true" />
              <dt className="sr-only">Email</dt>
              <dd>{customer.email}</dd>
            </div>
            <div className="flex items-center gap-1.5">
              <Clock className="size-3.5" aria-hidden="true" />
              <dt className="sr-only">Received</dt>
              <dd>
                Received <RelativeTime iso={receivedAt} />
              </dd>
            </div>
          </dl>

          <Alert tone={verdict.tone} title={verdict.title}>
            {verdict.reasons.filter(Boolean).length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-4">
                {verdict.reasons.filter(Boolean).map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            ) : null}
            {action.decidedAt && action.decidedBy && action.decidedBy !== 'policy' ? (
              <p>
                Decided <RelativeTime iso={action.decidedAt} />
              </p>
            ) : null}
          </Alert>
        </div>

        <div className="shrink-0 lg:w-72">
          <DecisionControls ticketId={ticketId} action={action} customer={customer} reviewer={reviewer} />
        </div>
      </div>
    </Card>
  );
}
