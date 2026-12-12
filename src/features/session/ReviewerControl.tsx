'use client';

import { useState, type FormEvent } from 'react';
import { LogOut } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/cn';
import { ReviewerNameSchema } from '@/lib/schemas';
import { useClearReviewer, useSession, useSetReviewer } from './hooks';

/** Who is deciding. Recorded on every approval/rejection (demo identity, not authentication). */
export function ReviewerControl() {
  const session = useSession();
  const setReviewer = useSetReviewer();
  const clearReviewer = useClearReviewer();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reviewer = session.data?.reviewer ?? null;

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = ReviewerNameSchema.safeParse(name);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid name');
      return;
    }
    setError(null);
    setReviewer.mutate(parsed.data, { onSuccess: () => setName('') });
  }

  if (session.isPending) return null;

  if (reviewer) {
    return (
      <div className="flex items-center gap-3">
        <div className="text-right leading-tight">
          <p className="text-xs text-muted-foreground">Reviewing as</p>
          <p className="text-sm font-medium text-foreground">{reviewer}</p>
        </div>
        <Avatar name={reviewer} />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => clearReviewer.mutate()}
          pending={clearReviewer.isPending}
          aria-label="Switch reviewer"
          title="Switch reviewer"
        >
          <LogOut className="size-4" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  return (
    <form className="relative flex items-center gap-2" onSubmit={submit} noValidate>
      <label htmlFor="reviewer-name" className="sr-only">
        Your name
      </label>
      <input
        id="reviewer-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="Your name to start reviewing"
        maxLength={60}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'reviewer-name-error' : undefined}
        className={cn(
          'h-9 w-60 rounded-md border bg-card px-3 text-sm shadow-xs placeholder:text-subtle',
          error ? 'border-red-300' : 'border-border',
        )}
      />
      <Button type="submit" variant="primary" pending={setReviewer.isPending}>
        Start reviewing
      </Button>
      {error ? (
        <span id="reviewer-name-error" className="absolute top-full left-0 mt-1 text-xs text-red-600">
          {error}
        </span>
      ) : null}
    </form>
  );
}
