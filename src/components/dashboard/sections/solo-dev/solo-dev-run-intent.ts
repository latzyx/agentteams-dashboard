/**
 * Client request intent, NOT an execution store. The only persisted datum is
 * an opaque idempotency key, scoped to the authenticated account, Controller,
 * project and requirement. It is removed only after a definite disposition.
 * Closing/reopening the page reads backend run records for actual status.
 */
export interface RunIntentScope {
  user: string;
  controller: string;
  project: string;
  requirement: string;
}
const keyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const intentStorageKey = (scope: RunIntentScope) =>
  'agentteams:solo-dev:run-intent:v1:' + JSON.stringify([scope.user, scope.controller, scope.project, scope.requirement]);

export function readRunIntent(scope: RunIntentScope): string | null {
  if (!scope.user || typeof window === 'undefined') return null;
  try {
    const value = window.localStorage.getItem(intentStorageKey(scope));
    return value && keyPattern.test(value) ? value : null;
  } catch { return null; }
}
export function getOrCreateRunIntent(scope: RunIntentScope, lastObservedRunId?: string): { key: string; replay: boolean } {
  if (!scope.user) throw new Error('需要已确认的登录身份后才能提交后台执行');
  const stored = readRunIntent(scope);
  if (stored) return { key: stored, replay: true };
  // Idempotency is scoped by the Controller to actor/project/requirement.
  // All tabs that observed the same run history request the same next run,
  // even if localStorage writes race or a stale tab submits after completion.
  // A consciously initiated new run after observing a new terminal record has
  // a new predecessor id and therefore a distinct key.
  if (lastObservedRunId && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(lastObservedRunId))
    throw new Error('运行编号超出幂等请求范围，无法安全继续');
  const key = 'run-intent-' + (lastObservedRunId ? 'after-' + lastObservedRunId : 'first');
  // Persist identity before POST. If storage fails, don't launch a request
  // whose idempotency key would be lost on page closure.
  try {
    window.localStorage.setItem(intentStorageKey(scope), key);
    const confirmed = readRunIntent(scope);
    if (!confirmed) throw new Error('unavailable');
    return { key: confirmed, replay: confirmed !== key };
  } catch {
    throw new Error('无法保留后台提交编号，请允许此站点保存必要的本地请求编号后再提交');
  }
}
export function clearRunIntent(scope: RunIntentScope, key: string): void {
  try {
    if (readRunIntent(scope) === key) window.localStorage.removeItem(intentStorageKey(scope));
  } catch { /* retained key is safe to replay; it never represents run status */ }
}
