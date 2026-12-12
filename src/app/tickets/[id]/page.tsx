import { TicketReview } from '@/features/review/TicketReview';

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TicketReview ticketId={id} />;
}
