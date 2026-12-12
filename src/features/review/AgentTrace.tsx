import { Bot, ChevronRight, Clock, Coins, Cpu, Flag, Info, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import type { AgentRunDto } from '@/lib/api-types';
import { cn } from '@/lib/cn';
import type { Tone } from '@/lib/labels';
import { formatDateTime } from '@/lib/time';
import { summarizeResult, toTraceEntries, type TraceEntry } from './trace';

const RUN_TONE: Record<string, Tone> = {
  completed: 'success',
  running: 'info',
  step_limit: 'warning',
  timeout: 'danger',
  failed: 'danger',
};

const seconds = (ms: number | null) => (ms === null ? '' : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);

function runDuration(run: AgentRunDto): string | null {
  if (!run.finishedAt) return null;
  return seconds(new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime());
}

/** Everything the agent did, step by step, exactly as persisted in agent_steps. */
export function AgentTrace({ runs }: { runs: AgentRunDto[] }) {
  return (
    <Card>
      <CardHeader
        title="Agent activity"
        icon={Cpu}
        description="Every model turn and tool call, recorded as it happened"
        actions={<Badge>{runs.length === 1 ? '1 run' : `${runs.length} runs`}</Badge>}
      />
      <CardBody className="space-y-6">
        {runs.length === 0 ? <p className="text-muted-foreground">The agent has not started on this request yet.</p> : null}
        {runs.map((run) => (
          <section key={run.id} aria-label={`Run ${run.attempt}`} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="text-sm font-medium text-foreground">Run {run.attempt}</span>
              <Badge tone={RUN_TONE[run.status] ?? 'info'}>{run.status.replace('_', ' ')}</Badge>
              <span>{formatDateTime(run.startedAt)}</span>
              {run.model ? <span>· {run.model}</span> : null}
              {run.promptVersion ? <span>· {run.promptVersion}</span> : null}
              <span className="ml-auto flex items-center gap-3">
                {runDuration(run) ? (
                  <span className="flex items-center gap-1" title="Total run time">
                    <Clock className="size-3.5" aria-hidden="true" /> {runDuration(run)}
                  </span>
                ) : null}
                {run.inputTokens + run.outputTokens > 0 ? (
                  <span className="flex items-center gap-1 tabular-nums" title="Tokens in / out">
                    <Coins className="size-3.5" aria-hidden="true" /> {run.inputTokens.toLocaleString()} /{' '}
                    {run.outputTokens.toLocaleString()}
                  </span>
                ) : null}
              </span>
            </div>
            {run.error ? <p className="rounded-md bg-red-50 px-3 py-2 text-red-800 dark:bg-red-500/10 dark:text-red-300">{run.error}</p> : null}
            <ol className="relative space-y-1 border-l border-border pl-5">
              {toTraceEntries(run.steps).map((entry) => (
                <TraceRow key={entry.seq} entry={entry} />
              ))}
            </ol>
            {run.summary ? (
              <p className="rounded-md bg-muted/60 px-3 py-2 text-foreground/80">
                <span className="font-medium">Summary:</span> {run.summary}
              </p>
            ) : null}
          </section>
        ))}
      </CardBody>
    </Card>
  );
}

function TraceRow({ entry }: { entry: TraceEntry }) {
  const isDecision = entry.kind === 'tool' && entry.isDecision;
  const icon =
    entry.kind === 'model' ? (
      <Bot className="size-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
    ) : entry.kind === 'tool' ? (
      <Wrench className={cn('size-3.5', entry.isError ? 'text-red-600' : 'text-muted-foreground')} aria-hidden="true" />
    ) : (
      <Info className="size-3.5 text-amber-600" aria-hidden="true" />
    );

  return (
    <li className="relative">
      <span
        className={cn(
          'absolute top-2 -left-[29px] flex size-4.5 items-center justify-center rounded-full bg-card ring-1 ring-border',
          isDecision && 'ring-2 ring-indigo-500',
        )}
      >
        {icon}
      </span>
      {/* Errors open by default: they are what a reviewer needs to see. */}
      <details
        open={entry.kind === 'tool' && entry.isError}
        className={cn(
          'group rounded-md px-2 py-1.5 hover:bg-muted/60',
          isDecision && 'bg-indigo-50/70 ring-1 ring-indigo-200 dark:bg-indigo-500/10 dark:ring-indigo-500/30',
        )}
      >
        <summary className="flex cursor-pointer list-none items-center gap-2 select-none">
          <ChevronRight className="size-3.5 text-subtle transition-transform group-open:rotate-90" aria-hidden="true" />
          <EntrySummary entry={entry} />
        </summary>
        <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-zinc-950 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-zinc-100">
          {JSON.stringify(entry.kind === 'tool' ? { arguments: entry.args, result: entry.result } : entry.payload, null, 2)}
        </pre>
      </details>
    </li>
  );
}

function EntrySummary({ entry }: { entry: TraceEntry }) {
  if (entry.kind === 'model') {
    return (
      <span className="flex flex-1 items-center justify-between gap-3">
        <span className="text-foreground/80">Model responded</span>
        <span className="text-xs text-subtle tabular-nums">{seconds(entry.latencyMs)}</span>
      </span>
    );
  }
  if (entry.kind === 'system') {
    return <span className="text-amber-800 dark:text-amber-300">System: {String((entry.payload as { note?: string })?.note ?? 'event')}</span>;
  }
  const summary = summarizeResult(entry.result);
  return (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <span className="min-w-0 truncate">
        {entry.isDecision ? (
          <span className="mr-2 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            <Flag className="size-3" aria-hidden="true" /> Decision
          </span>
        ) : null}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{entry.name}</code>
        {entry.args ? <span className="ml-2 font-mono text-xs text-muted-foreground">{entry.args}</span> : null}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {summary ? <Badge tone={entry.isError ? 'danger' : 'neutral'}>{summary}</Badge> : null}
        <span className="text-xs text-subtle tabular-nums">{seconds(entry.latencyMs)}</span>
      </span>
    </span>
  );
}
