import { Ban, CheckCircle2, CircleDashed, Clock, Loader2, XCircle, type LucideIcon } from 'lucide-react';
import type { ActionStatus } from '@/lib/api-types';
import { ACTION_STATUS } from '@/lib/labels';
import { Badge } from './Badge';

const ICONS: Record<ActionStatus, LucideIcon> = {
  pending_review: Clock,
  executed: CheckCircle2,
  rejected: CircleDashed,
  blocked: Ban,
  failed: XCircle,
};

export function StatusBadge({ status }: { status: ActionStatus | null }) {
  if (!status) {
    return (
      <Badge tone="info">
        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
        Agent working
      </Badge>
    );
  }
  const { label, tone } = ACTION_STATUS[status];
  const Icon = ICONS[status];
  return (
    <Badge tone={tone}>
      <Icon className="size-3" aria-hidden="true" />
      {label}
    </Badge>
  );
}
