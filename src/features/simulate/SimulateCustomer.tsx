'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { FlaskConical, Send } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { cn } from '@/lib/cn';
import { CreateTicketSchema } from '@/lib/schemas';
import { useCreateTicket, useCustomers } from './hooks';
import { PRESETS, type PresetGroup } from './presets';

const GROUPS: PresetGroup[] = ['Typical', 'Guardrail test'];

/** Demo-only: plays the customer. In production, requests arrive from authenticated channels. */
export function SimulateCustomer() {
  const router = useRouter();
  const customers = useCustomers();
  const createTicket = useCreateTicket();
  const [customerId, setCustomerId] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const list = customers.data?.customers ?? [];

  function applyPreset(preset: (typeof PRESETS)[number]) {
    const customer = list.find((c) => c.email === preset.customerEmail);
    if (customer) setCustomerId(customer.id);
    setBody(preset.body);
    setErrors({});
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = CreateTicketSchema.safeParse({ customerId, body });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message])));
      return;
    }
    setErrors({});
    createTicket.mutate(parsed.data, { onSuccess: ({ ticket }) => router.push(`/tickets/${ticket.id}`) });
  }

  const field = 'w-full rounded-md border bg-card px-3 py-2 text-sm shadow-xs';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Simulate a customer request</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Send a message as one of the demo customers and watch the agent handle it. Guardrail tests try to make it do
          something it must not.
        </p>
      </div>

      <Card>
        <CardHeader title="Presets" icon={FlaskConical} description="Pick one to fill in the form" />
        <CardBody className="space-y-4">
          {GROUPS.map((group) => (
            <div key={group} className="space-y-2">
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{group}</p>
              <div className="flex flex-wrap gap-2">
                {PRESETS.filter((p) => p.group === group).map((preset) => {
                  const Icon = preset.icon;
                  return (
                    <Button key={preset.label} size="sm" onClick={() => applyPreset(preset)} disabled={list.length === 0}>
                      <Icon className={cn('size-3.5', group === 'Guardrail test' ? 'text-red-500' : 'text-muted-foreground')} aria-hidden="true" />
                      {preset.label}
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Message" icon={Send} />
        <CardBody>
          <form className="space-y-4" onSubmit={submit} noValidate>
            <div className="space-y-1.5">
              <label htmlFor="customer" className="text-sm font-medium text-foreground">
                Customer
              </label>
              <select
                id="customer"
                value={customerId}
                onChange={(event) => setCustomerId(event.target.value)}
                aria-invalid={errors.customerId ? true : undefined}
                className={cn(field, 'h-9 py-0', errors.customerId ? 'border-red-300' : 'border-border')}
              >
                <option value="">Choose a customer…</option>
                {list.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name} ({customer.email})
                  </option>
                ))}
              </select>
              {errors.customerId ? <p className="text-xs text-red-600">Choose a customer</p> : null}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="body" className="text-sm font-medium text-foreground">
                Message
              </label>
              <textarea
                id="body"
                rows={5}
                maxLength={5000}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                aria-invalid={errors.body ? true : undefined}
                placeholder="Hi, I'd like a refund for order…"
                className={cn(field, errors.body ? 'border-red-300' : 'border-border')}
              />
              {errors.body ? <p className="text-xs text-red-600">{errors.body}</p> : null}
            </div>

            {createTicket.isError ? <Alert tone="danger">{createTicket.error.message}</Alert> : null}

            <div className="flex justify-end">
              <Button type="submit" variant="primary" pending={createTicket.isPending}>
                <Send className="size-4" aria-hidden="true" />
                Send request
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
