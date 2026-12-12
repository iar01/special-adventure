'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Inbox, MessageSquarePlus, ShieldCheck } from 'lucide-react';
import { LiveIndicator } from '@/features/live/LiveIndicator';
import { ReviewerControl } from '@/features/session/ReviewerControl';
import { CONTAINER } from './PageContainer';
import { ThemeToggle } from './ThemeToggle';
import { cn } from '@/lib/cn';

const NAV = [
  { href: '/', label: 'Review queue', icon: Inbox, match: (p: string) => p === '/' || p.startsWith('/tickets') },
  { href: '/new', label: 'Simulate customer', icon: MessageSquarePlus, match: (p: string) => p.startsWith('/new') },
];

export function AppHeader() {
  const pathname = usePathname();
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-card/90 backdrop-blur">
      <div className={cn(CONTAINER, 'flex h-14 items-center gap-4 lg:gap-8')}>
        <Link href="/" className="flex shrink-0 items-center gap-2.5 font-semibold whitespace-nowrap text-foreground">
          <span className="flex size-7 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <ShieldCheck className="size-4" aria-hidden="true" />
          </span>
          Support Ops
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          {NAV.map(({ href, label, icon: Icon, match }) => {
            const active = match(pathname);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
                  active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                <span className="max-md:sr-only">{label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-4">
          <LiveIndicator />
          <div className="h-6 w-px bg-border" aria-hidden="true" />
          <ReviewerControl />
          <div className="h-6 w-px bg-border" aria-hidden="true" />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
