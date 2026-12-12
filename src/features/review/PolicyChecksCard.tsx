import { CheckCircle2, ChevronDown, ShieldCheck, TriangleAlert, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import type { PolicyCheckDto } from '@/lib/api-types';
import { CHECK_LABEL } from '@/lib/labels';

/** Failed checks are what matter, so they lead; passed checks collapse to one line. */
export function PolicyChecksCard({ checks, policyVersion }: { checks: PolicyCheckDto[]; policyVersion: string }) {
  const failed = checks.filter((c) => !c.passed).sort((a, b) => (a.severity === 'HARD' ? -1 : 0) - (b.severity === 'HARD' ? -1 : 0));
  const passed = checks.filter((c) => c.passed);

  return (
    <Card>
      <CardHeader
        title="Policy checks"
        icon={ShieldCheck}
        description={`Deterministic rules evaluated in code · policy ${policyVersion}`}
        actions={
          failed.length === 0 ? <Badge tone="success">All passed</Badge> : <Badge tone="warning">{failed.length} not met</Badge>
        }
      />
      <CardBody className="space-y-3">
        {failed.length > 0 ? (
          <ul className="space-y-2">
            {failed.map((check) => {
              const hard = check.severity === 'HARD';
              const Icon = hard ? XCircle : TriangleAlert;
              return (
                <li
                  key={check.code}
                  className={hard
                      ? 'flex gap-3 rounded-lg bg-red-50 px-3 py-2.5 dark:bg-red-500/10'
                      : 'flex gap-3 rounded-lg bg-amber-50 px-3 py-2.5 dark:bg-amber-500/10'}
                >
                  <Icon className={hard ? 'mt-0.5 size-4 text-red-600 dark:text-red-400' : 'mt-0.5 size-4 text-amber-600 dark:text-amber-400'} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      {CHECK_LABEL[check.code] ?? check.code}
                      <Badge tone={hard ? 'danger' : 'warning'}>{hard ? 'Blocks the action' : 'Needs human review'}</Badge>
                    </p>
                    <p className="mt-0.5 text-muted-foreground">{check.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {passed.length > 0 ? (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground select-none hover:text-foreground">
              <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              {passed.length} checks passed
              <ChevronDown className="size-4 text-subtle transition-transform group-open:rotate-180" aria-hidden="true" />
            </summary>
            <ul className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
              {passed.map((check) => (
                <li key={check.code} className="flex items-baseline gap-2 text-sm">
                  <CheckCircle2 className="size-3.5 shrink-0 translate-y-0.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span className="text-foreground">{CHECK_LABEL[check.code] ?? check.code}</span>
                  <span className="truncate text-xs text-muted-foreground">{check.detail}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </CardBody>
    </Card>
  );
}
