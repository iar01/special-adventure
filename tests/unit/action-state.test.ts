import { describe, expect, it } from 'vitest';
import { canTransition, initialStatusFor } from '@/server/domain/action-state';
import type { ActionStatus } from '@/server/domain/types';

const ALL: ActionStatus[] = ['pending_review', 'executed', 'rejected', 'blocked', 'failed'];

describe('action state machine', () => {
  it('only lets pending_review move, and only to a decision', () => {
    expect(ALL.filter((to) => canTransition('pending_review', to))).toEqual([
      'executed',
      'rejected',
      'blocked',
      'failed',
    ]);
  });

  it('treats every other state as terminal', () => {
    for (const from of ALL.filter((s) => s !== 'pending_review')) {
      expect(ALL.filter((to) => canTransition(from, to))).toEqual([]);
    }
  });

  it('maps routes to initial states', () => {
    expect(initialStatusFor('AUTO')).toBe('executed');
    expect(initialStatusFor('REVIEW')).toBe('pending_review');
    expect(initialStatusFor('BLOCKED')).toBe('blocked');
  });
});
