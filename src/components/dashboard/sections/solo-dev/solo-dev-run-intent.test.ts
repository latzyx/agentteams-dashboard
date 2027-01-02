import { afterEach, describe, expect, it } from 'vitest';
import { getOrCreateRunIntent, readRunIntent, clearRunIntent, type RunIntentScope } from './solo-dev-run-intent';
const scope: RunIntentScope = { user: 'matrix:alice', controller: 'http://controller', project: 'web', requirement: 'req-1' };
afterEach(() => localStorage.clear());
describe('durable run intent (only request pointer, never execution state)', () => {
  it('reuses an unresolved idempotency key across reload and isolates account/project/controller', () => {
    const first = getOrCreateRunIntent(scope);
    expect(first.replay).toBe(false);
    expect(getOrCreateRunIntent(scope)).toEqual({ key: first.key, replay: true });
    expect(readRunIntent({ ...scope, project: 'ops' })).toBeNull();
    expect(readRunIntent({ ...scope, user: 'matrix:bob' })).toBeNull();
    expect(readRunIntent({ ...scope, controller: 'http://other' })).toBeNull();
  });
  it('stale tabs observing the same history request the same key, a reviewed new terminal record changes the key', () => {
    const first = getOrCreateRunIntent(scope, 'run-previous');
    clearRunIntent(scope, first.key);
    // Old tab may have missed the response and now has no saved pointer.
    expect(getOrCreateRunIntent(scope, 'run-previous').key).toBe(first.key);
    clearRunIntent(scope, first.key);
    const next = getOrCreateRunIntent(scope, 'run-new-terminal');
    expect(next.key).not.toBe(first.key);
    clearRunIntent(scope, first.key);
    expect(readRunIntent(scope)).toBe(next.key);
  });
});
