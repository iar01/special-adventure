import { History } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/Card';
import type { AuditEventDto } from '@/lib/api-types';
import { formatDateTime } from '@/lib/time';

const ACTOR_LABEL: Record<string, string> = { agent: 'Agent', reviewer: 'Reviewer', system: 'System' };

/** Append-only history (enforced by a database trigger) of who did what to this ticket. */
export function AuditLog({ events }: { events: AuditEventDto[] }) {
  return (
    <Card>
      <CardHeader title="Audit log" icon={History} description="Append-only — enforced by the database" />
      {events.length === 0 ? (
        <p className="px-5 py-4 text-muted-foreground">No events yet.</p>
      ) : (
        <table className="w-full text-sm">
          <tbody className="divide-y divide-border">
            {events.map((event) => (
              <tr key={event.id}>
                <td className="w-44 px-5 py-2.5 whitespace-nowrap text-muted-foreground tabular-nums">{formatDateTime(event.at)}</td>
                <td className="px-3 py-2.5 font-medium text-foreground">
                  {event.event.charAt(0) + event.event.slice(1).replaceAll('_', ' ').toLowerCase()}
                </td>
                <td className="px-5 py-2.5 text-right whitespace-nowrap text-muted-foreground">
                  {ACTOR_LABEL[event.actorType] ?? event.actorType}
                  {event.actorType === 'reviewer' ? ` · ${event.actor}` : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
