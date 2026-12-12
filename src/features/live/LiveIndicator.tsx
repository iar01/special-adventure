'use client';

import { cn } from '@/lib/cn';
import type { LiveStatus } from '@/lib/live-events';
import { useLiveStatus } from './LiveEventsProvider';

const COPY: Record<LiveStatus, { label: string; title: string; dot: string }> = {
  live: { label: 'Live', title: 'Receiving updates instantly', dot: 'bg-emerald-500' },
  connecting: { label: 'Reconnecting', title: 'Live updates reconnecting — refreshing every 3s meanwhile', dot: 'bg-amber-500 animate-pulse' },
  offline: { label: 'Polling', title: 'Live updates unavailable — refreshing every 3s', dot: 'bg-muted-foreground' },
};

export function LiveIndicator() {
  const status = useLiveStatus();
  const { label, title, dot } = COPY[status];
  return (
    <span
      role="status"
      title={title}
      className="flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-muted-foreground"
    >
      <span className={cn('size-2 rounded-full', dot)} aria-hidden="true" />
      <span className="max-sm:sr-only">{label}</span>
    </span>
  );
}
