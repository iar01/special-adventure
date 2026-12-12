'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  icon?: LucideIcon;
  tone?: 'primary' | 'danger';
  children: ReactNode;
  confirmLabel: string;
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Native <dialog>: focus trapping, Escape and the backdrop come from the browser. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const { open, title, icon: Icon, tone = 'primary', children, confirmLabel, pending, onConfirm, onCancel } = props;
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onCancel();
      }}
      className="m-auto w-[min(460px,calc(100vw-32px))] rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-zinc-950/40 backdrop:backdrop-blur-[1px]"
    >
      <div className="flex gap-4 p-5">
        {Icon ? (
          <div
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-full',
              tone === 'danger'
                ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-400',
            )}
          >
            <Icon className="size-5" aria-hidden="true" />
          </div>
        ) : null}
        <div className="min-w-0 flex-1 space-y-3">
          <h2 id="confirm-dialog-title" className="text-base font-semibold">
            {title}
          </h2>
          <div className="space-y-3 text-sm text-muted-foreground">{children}</div>
        </div>
      </div>
      <div className="flex justify-end gap-2 rounded-b-xl border-t border-border bg-muted/60 px-5 py-3">
        <Button onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} pending={pending}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
