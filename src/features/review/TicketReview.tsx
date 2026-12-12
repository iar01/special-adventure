'use client';

import Link from 'next/link';
import { ArrowLeft, Loader2, RotateCcw } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useSession } from '@/features/session/hooks';
import { ApiClientError } from '@/lib/api-client';
import type { TicketDetailDto } from '@/lib/api-types';
import { AgentTrace } from './AgentTrace';
import { AuditLog } from './AuditLog';
import { ConversationCard } from './ConversationCard';
import { DecisionCard } from './DecisionCard';
import { useRerun, useTicket } from './hooks';
import { OrderCard } from './OrderCard';
import { PolicyChecksCard } from './PolicyChecksCard';

export function TicketReview({ ticketId }: { ticketId: string }) {
  const ticket = useTicket(ticketId);
  const session = useSession();

  if (ticket.isPending) {
    return (
      <div className="flex items-center gap-2 py-16 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading request…
      </div>
    );
  }
  if (ticket.isError) {
    const notFound = ticket.error instanceof ApiClientError && ticket.error.status === 404;
    return (
      <Alert tone="danger" title={notFound ? 'This request does not exist' : 'Could not load the request'}>
        {notFound ? null : ticket.error.message}
      </Alert>
    );
  }

  const detail = ticket.data;
  const current = detail.actions[0] ?? null;
  const reviewer = session.data?.reviewer ?? null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to queue
        </Link>
        {ticket.isFetching ? (
          <span className="flex items-center gap-1.5 text-xs text-subtle">
            <Loader2 className="size-3 animate-spin" aria-hidden="true" /> Syncing
          </span>
        ) : null}
      </div>

      {current ? (
        <DecisionCard
          ticketId={ticketId}
          action={current}
          customer={detail.customer}
          receivedAt={detail.ticket.createdAt}
          reviewer={reviewer}
        />
      ) : (
        <Card className="flex items-center gap-3 p-6">
          <Loader2 className="size-5 animate-spin text-indigo-500" aria-hidden="true" />
          <div>
            <p className="font-medium text-foreground">The agent is working on this request</p>
            <p className="text-muted-foreground">This page updates by itself when it reaches a decision.</p>
          </div>
        </Card>
      )}

      <RerunControl detail={detail} reviewer={reviewer} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <ConversationCard
            customerName={detail.customer.name}
            body={detail.ticket.body}
            receivedAt={detail.ticket.createdAt}
            agentReply={detail.ticket.customerReply}
            agentRationale={current?.agentRationale ?? null}
          />
          {current && current.policyChecks.length > 0 ? (
            <PolicyChecksCard checks={current.policyChecks} policyVersion={current.policyVersion} />
          ) : null}
        </div>
        <div className="space-y-6">
          <OrderCard orders={detail.orders} snapshot={current?.orderSnapshot ?? null} targetOrderId={current?.orderId ?? null} />
        </div>
      </div>

      <AgentTrace runs={detail.runs} />
      <AuditLog events={detail.audit} />
    </div>
  );
}

/** Send a finished ticket back to the agent (new run, new action — terminal actions are never revived). */
function RerunControl({ detail, reviewer }: { detail: TicketDetailDto; reviewer: string | null }) {
  const rerun = useRerun(detail.ticket.id);
  const current = detail.actions[0];
  const running = detail.runs.some((run) => run.status === 'running');
  const eligible = current && current.status !== 'pending_review' && current.status !== 'executed' && !running;
  if (!eligible) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={() => rerun.mutate()} pending={rerun.isPending} disabled={!reviewer}>
        <RotateCcw className="size-4" aria-hidden="true" />
        Send back to the agent
      </Button>
      <span className="text-xs text-muted-foreground">Re-evaluates the current order state as a new run.</span>
      {rerun.isError ? <Alert tone="danger">{rerun.error.message}</Alert> : null}
      {rerun.isSuccess ? <Alert tone="info">Queued for the agent.</Alert> : null}
    </div>
  );
}
