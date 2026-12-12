'use client';

import { useEffect, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/cn';

type ThemeChoice = 'light' | 'dark' | 'system';

const OPTIONS: { value: ThemeChoice; label: string; icon: LucideIcon }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

const REVEAL_MS = 500;

function resolve(choice: ThemeChoice): 'light' | 'dark' {
  if (choice !== 'system') return choice;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/**
 * Segmented light / dark / system control. The new theme is revealed as a circle growing from the
 * clicked button (View Transitions API). Falls back to an instant switch where unsupported, and is
 * skipped entirely for users who prefer reduced motion.
 */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  function choose(choice: ThemeChoice, event: MouseEvent<HTMLButtonElement>) {
    const apply = () => {
      setTheme(choice);
      // Apply the class synchronously so the transition snapshot captures the new theme.
      document.documentElement.classList.toggle('dark', resolve(choice) === 'dark');
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const unchanged = resolve(choice) === (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    if (!document.startViewTransition || reduceMotion || unchanged) {
      apply();
      return;
    }

    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

    const transition = document.startViewTransition(() => flushSync(apply));
    void transition.ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: REVEAL_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' },
      );
    });
  }

  if (!mounted) return <div className="h-8 w-[100px]" aria-hidden="true" />;

  return (
    <div role="radiogroup" aria-label="Color theme" className="flex items-center rounded-lg border border-border bg-muted/60 p-0.5">
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = theme === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            onClick={(event) => choose(value, event)}
            className={cn(
              'flex size-7 items-center justify-center rounded-md transition-colors',
              active ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className={cn('size-3.5 transition-transform duration-300', active && 'rotate-[360deg]')} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
