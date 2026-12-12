import { formatDateTime, formatRelative } from '@/lib/time';

/** "12 seconds ago", with the exact time on hover. */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)} className={className}>
      {formatRelative(iso)}
    </time>
  );
}
