import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import { AppHeader } from '@/components/layout/AppHeader';
import { CONTAINER } from '@/components/layout/PageContainer';
import { cn } from '@/lib/cn';
import { Providers } from './providers';
import './globals.css';

// Self-hosted at build time by next/font: no request to Google at runtime (CSP font-src 'self').
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Support Operations Console',
  description: 'Review and approve AI-proposed support actions.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // suppressHydrationWarning: next-themes sets the theme class on <html> before React hydrates.
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body>
        <Providers>
          <AppHeader />
          <main className={cn(CONTAINER, 'py-8')}>{children}</main>
        </Providers>
      </body>
    </html>
  );
}
