import { Suspense } from 'react';
import { QueueView } from '@/features/queue/QueueView';

export default function QueuePage() {
  // useSearchParams() requires a Suspense boundary for static rendering.
  return (
    <Suspense fallback={null}>
      <QueueView />
    </Suspense>
  );
}
