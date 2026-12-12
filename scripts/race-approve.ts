/*
 * Fires N approvals of the same action at once against a running app — the reviewers' double-approval
 * test, reproducible. Expected: exactly one 200, the rest 409 ALREADY_DECIDED.
 *
 *   npm run race:approve -- --url http://localhost:3000 --action <actionId> --version <n> [--count 20]
 */
interface Args {
  url: string;
  action: string;
  version: number;
  count: number;
}

function parseArgs(argv: string[]): Args {
  const get = (flag: string) => {
    const index = argv.indexOf(flag);
    return index >= 0 ? argv[index + 1] : undefined;
  };
  const url = get('--url') ?? 'http://localhost:3000';
  const action = get('--action');
  const version = Number(get('--version') ?? '0');
  const count = Number(get('--count') ?? '20');
  if (!action) throw new Error('Missing --action <actionId>');
  return { url: url.replace(/\/$/, ''), action, version, count };
}

async function approveOnce(
  args: Args,
  reviewer: string,
): Promise<{ status: number; code: string }> {
  const response = await fetch(`${args.url}/api/actions/${args.action}/approve`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: args.url,
      cookie: `reviewer_name=${encodeURIComponent(reviewer)}`,
    },
    body: JSON.stringify({ expectedVersion: args.version }),
  });
  const body = (await response.json().catch(() => ({}))) as { code?: string };
  return { status: response.status, code: body.code ?? 'OK' };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const results = await Promise.all(
    Array.from({ length: args.count }, (_, i) => approveOnce(args, `race-reviewer-${i + 1}`)),
  );
  const tally = new Map<string, number>();
  for (const r of results)
    tally.set(`${r.status} ${r.code}`, (tally.get(`${r.status} ${r.code}`) ?? 0) + 1);
  console.table(Object.fromEntries(tally));
  const succeeded = results.filter((r) => r.status === 200).length;
  console.info(
    succeeded === 1
      ? 'PASS: exactly one approval executed.'
      : `FAIL: ${succeeded} approvals succeeded.`,
  );
  process.exitCode = succeeded === 1 ? 0 : 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
