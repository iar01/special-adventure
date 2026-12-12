'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Lock, XCircle } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { ActionDto, CustomerDto } from '@/lib/api-types';
import { cn } from '@/lib/cn';
import { RejectSchema } from '@/lib/schemas';
import { describeConsequence, noticeForError, type Notice } from './decision-copy';
import { useApprove, useReject } from './hooks';

interface DecisionControlsProps {
  ticketId: string;
  action: ActionDto;
  customer: CustomerDto;
  reviewer: string | null;
}

type Mode = { kind: 'approve' | 'reject'; versionAtOpen: number } | null;

/*
 * Approve / reject with honest concurrent state:
 *  - sends the version the reviewer is looking at (the server answers 409 if it changed);
 *  - closes an open dialog by itself when polling shows the action changed meanwhile;
 *  - never shows success optimistically — what is shown is the server's answer.
 */
export function DecisionControls({ ticketId, action, customer, reviewer }: DecisionControlsProps) {
  const approve = useApprove(ticketId);
  const reject = useReject(ticketId);
  const [mode, setMode] = useState<Mode>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const hardFailures = action.policyChecks.filter((c) => !c.passed && c.severity === 'HARD');
  const pending = action.status === 'pending_review';
  const busy = approve.isPending || reject.isPending;
  const canDecide = pending && reviewer !== null && hardFailures.length === 0 && !busy;

  useEffect(() => {
    if (mode && (action.version !== mode.versionAtOpen || action.status !== 'pending_review')) {
      setMode(null);
      setNotice({ tone: 'warning', text: 'This action changed while you were reviewing it. The latest state is shown.' });
    }
  }, [action.version, action.status, mode]);

  function open(kind: 'approve' | 'reject') {
    setNotice(null);
    setNote('');
    setNoteError(null);
    setMode({ kind, versionAtOpen: action.version });
  }

  function confirmApprove() {
    if (!mode) return;
    approve.mutate(
      { actionId: action.id, expectedVersion: mode.versionAtOpen },
      {
        onSuccess: () => setNotice({ tone: 'success', text: 'Approved and executed.' }),
        onError: (error) => setNotice(noticeForError(error)),
        onSettled: () => setMode(null),
      },
    );
  }

  function confirmReject() {
    if (!mode) return;
    const parsed = RejectSchema.shape.note.safeParse(note);
    if (!parsed.success) {
      setNoteError(parsed.error.issues[0]?.message ?? 'A reason is required');
      return;
    }
    reject.mutate(
      { actionId: action.id, expectedVersion: mode.versionAtOpen, note: parsed.data },
      {
        onSuccess: () => setNotice({ tone: 'neutral', text: 'Rejected. Nothing was executed.' }),
        onError: (error) => setNotice(noticeForError(error)),
        onSettled: () => setMode(null),
      },
    );
  }

  return (
    <div className="space-y-3">
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      {pending ? (
        <div className="space-y-2 rounded-lg border border-border bg-muted/60 p-4">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Your decision</p>
          <Button variant="success" size="lg" className="w-full" onClick={() => open('approve')} disabled={!canDecide}>
            <CheckCircle2 className="size-4" aria-hidden="true" />
            {action.type === 'ESCALATE' ? 'Close as handled' : 'Approve & execute'}
          </Button>
          <Button variant="danger" size="lg" className="w-full" onClick={() => open('reject')} disabled={!pending || !reviewer || busy}>
            <XCircle className="size-4" aria-hidden="true" />
            Reject
          </Button>
          {hardFailures.length > 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-red-700 dark:text-red-400">
              <Lock className="size-3.5" aria-hidden="true" /> A hard guardrail fails — approval is disabled.
            </p>
          ) : null}
          {!reviewer ? <p className="text-xs text-muted-foreground">Enter your name at the top right to decide.</p> : null}
        </div>
      ) : null}

      <ConfirmDialog
        open={mode?.kind === 'approve'}
        title={action.type === 'ESCALATE' ? 'Close this escalation?' : 'Approve and execute?'}
        icon={CheckCircle2}
        confirmLabel={action.type === 'ESCALATE' ? 'Close escalation' : 'Approve & execute'}
        pending={approve.isPending}
        onConfirm={confirmApprove}
        onCancel={() => setMode(null)}
      >
        <p className="font-medium text-foreground">{describeConsequence(action, customer)}</p>
        <p>Recorded as decided by {reviewer}.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={mode?.kind === 'reject'}
        title="Reject this action?"
        icon={XCircle}
        tone="danger"
        confirmLabel="Reject"
        pending={reject.isPending}
        onConfirm={confirmReject}
        onCancel={() => setMode(null)}
      >
        <p>Nothing will be executed. The reason is kept in the audit log.</p>
        <label htmlFor="reject-note" className="block text-sm font-medium text-foreground">
          Reason
        </label>
        <textarea
          id="reject-note"
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            setNoteError(null);
          }}
          aria-invalid={noteError ? true : undefined}
          aria-describedby={noteError ? 'reject-note-error' : undefined}
          className={cn(
            'w-full rounded-md border bg-card px-3 py-2 text-sm shadow-xs',
            noteError ? 'border-red-300' : 'border-border',
          )}
        />
        {noteError ? (
          <span id="reject-note-error" className="text-xs text-red-600">
            {noteError}
          </span>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
