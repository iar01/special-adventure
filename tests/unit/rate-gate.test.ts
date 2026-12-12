import { describe, expect, it, vi } from 'vitest';
import { createRateGate } from '@/server/agent/llm';

describe('createRateGate', () => {
  it('spaces concurrent callers at least minIntervalMs apart', async () => {
    vi.useFakeTimers();
    try {
      const gate = createRateGate(1_000);
      const released: number[] = [];
      const start = Date.now();
      const calls = [0, 1, 2].map((i) => gate().then(() => released.push(i)));
      await vi.advanceTimersByTimeAsync(0);
      expect(released).toEqual([0]);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(released).toEqual([0, 1]);
      await vi.advanceTimersByTimeAsync(1_000);
      await Promise.all(calls);
      expect(released).toEqual([0, 1, 2]);
      expect(Date.now() - start).toBe(2_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is a no-op when disabled', async () => {
    await expect(createRateGate(0)()).resolves.toBeUndefined();
  });

  it('stops waiting when the run is aborted', async () => {
    vi.useFakeTimers();
    try {
      const gate = createRateGate(5_000);
      await gate();
      const controller = new AbortController();
      const waiting = gate(controller.signal);
      controller.abort(new Error('deadline'));
      await expect(waiting).rejects.toThrow('deadline');
    } finally {
      vi.useRealTimers();
    }
  });
});
