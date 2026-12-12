import { Bot, MessagesSquare } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { RelativeTime } from '@/components/ui/RelativeTime';

interface ConversationCardProps {
  customerName: string;
  body: string;
  receivedAt: string;
  agentReply: string | null;
  agentRationale: string | null;
}

/** The customer's words, what the agent concluded internally, and what it told the customer. */
export function ConversationCard({ customerName, body, receivedAt, agentReply, agentRationale }: ConversationCardProps) {
  return (
    <Card>
      <CardHeader title="Conversation" icon={MessagesSquare} />
      <CardBody className="space-y-5">
        <div className="flex gap-3">
          <Avatar name={customerName} />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{customerName}</span> · <RelativeTime iso={receivedAt} />
            </p>
            <p className="mt-1.5 rounded-lg rounded-tl-none bg-muted px-3.5 py-2.5 whitespace-pre-wrap text-foreground">{body}</p>
          </div>
        </div>

        {agentRationale ? (
          <div className="flex gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 ring-1 ring-indigo-100 dark:bg-indigo-500/15 dark:text-indigo-400 dark:ring-indigo-500/25">
              <Bot className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Agent reasoning</span> · internal, not sent
              </p>
              <p className="mt-1.5 rounded-lg rounded-tl-none border border-dashed border-indigo-200 bg-indigo-50/50 dark:border-indigo-500/30 dark:bg-indigo-500/10 px-3.5 py-2.5 whitespace-pre-wrap text-foreground">
                {agentRationale}
              </p>
            </div>
          </div>
        ) : null}

        {agentReply ? (
          <div className="flex gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
              <Bot className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Reply sent to the customer</span>
              </p>
              <p className="mt-1.5 rounded-lg rounded-tl-none border border-border bg-card px-3.5 py-2.5 whitespace-pre-wrap text-foreground">
                {agentReply}
              </p>
            </div>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
