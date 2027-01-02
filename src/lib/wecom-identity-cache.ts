// Short-TTL cache for Controller `/api/v1/me` results used by middleware when
// a Matrix/WeCom or separately verified Controller-token session hits a Dashboard-local route.
//
// Controller-proxied requests are NOT checked here: their upstream call already
// re-authenticates the token and re-validates the Human binding. Local routes
// (audit, speech, storage, avatars, ...) have no Controller enforcement, so
// middleware verifies them at most once per TTL (default 10s) instead of on
// every read. Writes always revalidate. A 401/403 destroys the session; logout evicts explicitly.

export interface WecomHumanIdentity {
  name: string;
  permissionLevel: number;
  accessibleTeams?: string[];
}

interface CacheEntry {
  value: WecomHumanIdentity;
  expiresAt: number;
}

const TTL_MS = 10_000;

const globalForCache = globalThis as typeof globalThis & {
  __agentteamsWecomIdentityCache?: Map<string, CacheEntry>;
};
const cache: Map<string, CacheEntry> =
  globalForCache.__agentteamsWecomIdentityCache ??= new Map();

export function wecomIdentityCacheTtlMs(): number {
  return TTL_MS;
}

export function getCachedWecomIdentity(sid: string, now = Date.now()): WecomHumanIdentity | null {
  const entry = cache.get(sid);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    cache.delete(sid);
    return null;
  }
  return entry.value;
}

export function cacheWecomIdentity(
  sid: string,
  value: WecomHumanIdentity,
  now = Date.now(),
): void {
  if (cache.size >= 1000) {
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= now) cache.delete(key);
    }
    if (cache.size >= 1000) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  cache.set(sid, { value, expiresAt: now + TTL_MS });
}

export function invalidateWecomIdentity(sid: string): void {
  cache.delete(sid);
}

export function __resetWecomIdentityCacheForTests(): void {
  cache.clear();
}
