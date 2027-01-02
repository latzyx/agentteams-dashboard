// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from './middleware';
import {
  __resetSessionStoreForTests,
  createSession,
  SESSION_COOKIE_NAME,
} from '@/lib/dashboard-session';
import { __resetWecomIdentityCacheForTests } from '@/lib/wecom-identity-cache';
import { validateHigressCookieString } from '@/lib/api-auth';
vi.mock('@/lib/api-auth', () => ({ validateHigressCookieString: vi.fn() }));

vi.mock('./app/api/agentteams/proxy-helper', () => ({
  getDefaultControllerUrl: () => 'http://controller',
  getAuthToken: async () => 'sa-token',
}));

const token = 'ates_' + 'k'.repeat(43);

function wecomRequest(path: string, cookie = wecomCookie()) {
  return new NextRequest('http://dashboard.test' + path, {
    headers: { host: 'dashboard.test', cookie },
  });
}

function wecomCookie() {
  return (
    SESSION_COOKIE_NAME +
    '=' +
    createSession({
      user: 'wx-a',
      crLevel: 2,
      credential: { kind: 'wecom', token, matrixUserId: '@a:server' },
    }).cookieValue
  );
}

function forwardedLevel(res: Response): string | null {
  return res.headers.get('x-middleware-request-x-agentteams-user-level');
}

beforeEach(() => {
  process.env.DASHBOARD_SESSION_SECRET = 'b'.repeat(64);
  delete process.env.NEXT_PUBLIC_BASE_PATH;
  delete process.env.DASHBOARD_STATELESS;
  delete process.env.AGENTTEAMS_AUTH_DISABLED;
  __resetSessionStoreForTests();
  __resetWecomIdentityCacheForTests();
});

afterEach(() => {
  delete process.env.DASHBOARD_SESSION_SECRET;
  __resetSessionStoreForTests();
  __resetWecomIdentityCacheForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('middleware WeCom enterprise session validation (M7)', () => {
  it('does not call Controller /api/v1/me for Controller-proxied routes', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const cookie = wecomCookie();
    for (const path of [
      '/api/agentteams/enterprise/endpoints',
      '/api/agentteams/teams',
      '/api/agentteams/workers/w1',
      '/api/agentteams/humans',
    ]) {
      const res = await middleware(wecomRequest(path, cookie));
      expect(res.status).toBe(200);
    }
    // Controller re-authenticates the forwarded token and re-validates the
    // Human binding itself; middleware must not duplicate that lookup.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('caches /api/v1/me with a short TTL for Dashboard-local routes', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => Response.json({ name: 'wx-a', permissionLevel: 2, accessibleTeams: ['ops'] }));
    vi.stubGlobal('fetch', fetchMock);

    const cookie = wecomCookie();
    const first = await middleware(wecomRequest('/api/agentteams/audit', cookie));
    expect(first.status).toBe(200);
    expect(forwardedLevel(first)).toBe('2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('http://controller/api/v1/me');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer ' + token);

    now += 5_000;
    const second = await middleware(wecomRequest('/api/agentteams/speech', cookie));
    expect(second.status).toBe(200);
    expect(forwardedLevel(second)).toBe('2');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    now += 6_000; // > 10s TTL
    const third = await middleware(wecomRequest('/api/agentteams/audit', cookie));
    expect(third.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('evicts the cached identity on a definitive 401/403 from /api/v1/me', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ name: 'wx-a', permissionLevel: 2 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ name: 'wx-a', permissionLevel: 2 }));
    vi.stubGlobal('fetch', fetchMock);
    const cookie = wecomCookie();
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(200);
    // Force expiry to make the next call revalidate.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 20_000);
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(401);
    // A definitively revoked session cannot resurrect on the next request.
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('revalidates Matrix local reads and every write, applying demotion and permanent revocation', async () => {
    const cookie = SESSION_COOKIE_NAME + '=' + createSession({
      user: 'matrix-a', crLevel: 1, credential: { kind: 'matrix', token: 'matrix-token' },
    }).cookieValue;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ name: 'matrix-a', permissionLevel: 1 }))
      .mockResolvedValueOnce(Response.json({ name: 'matrix-a', permissionLevel: 3 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    const local = (method: string, path = '/api/agentteams/audit') => middleware(new NextRequest('http://dashboard.test' + path, {
      method, headers: { cookie, 'x-agentteams-user-level': '3' },
    }));
    expect(forwardedLevel(await local('GET'))).toBe('3');
    expect(forwardedLevel(await local('POST', '/api/agentteams/skills'))).toBe('1');
    expect((await local('POST', '/api/agentteams/skills')).status).toBe(401);
    expect((await local('GET')).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('revalidates a controller-token before a local operation, and revokes on rejection', async () => {
    const cookie = SESSION_COOKIE_NAME + '=' + createSession({
      user: 'controller-admin', crLevel: 1, credential: { kind: 'controller-token', token: 'admin-token' },
    }).cookieValue;
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(401);
    expect(fetchMock.mock.calls[0][0]).toBe('http://controller/api/v1/humans?limit=1');
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('requires a login-bound Console credential for a service-account local admin session', async () => {
    const cookieFor = (consoleCookie?: string) => SESSION_COOKIE_NAME + '=' + createSession({
      user: 'console-admin', crLevel: 1, credential: { kind: 'sa' }, consoleCookie,
    }).cookieValue;
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookieFor()))).status).toBe(401);
    const cookie = cookieFor('_hi_sess=bound');
    vi.mocked(validateHigressCookieString).mockResolvedValueOnce({ valid: true, user: null })
      .mockResolvedValueOnce({ valid: false, user: null });
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(200);
    expect((await middleware(new NextRequest('http://dashboard.test/api/agentteams/skills', {
      method: 'POST', headers: { cookie },
    }))).status).toBe(401);
    expect(validateHigressCookieString).toHaveBeenLastCalledWith('_hi_sess=bound', { fresh: true, strict: true });
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(401);
  });

  it('lets external atk_ chat invocations through without a Dashboard session', async () => {
    const res = await middleware(
      new NextRequest(
        'http://dashboard.test/api/agentteams/enterprise/endpoints/support/v1/chat/completions',
        {
          method: 'POST',
          headers: { host: 'dashboard.test', authorization: 'Bearer atk_live_key' },
        },
      ),
    );
    expect(res.status).toBe(200);
  });

  it('fails closed with 503 when Controller is unreachable or errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('timeout')));
    expect((await middleware(wecomRequest('/api/agentteams/audit'))).status).toBe(503);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 500 })));
    expect((await middleware(wecomRequest('/api/agentteams/audit'))).status).toBe(503);
  });

  it('rejects /api/v1/me payloads that do not match the session identity', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(Response.json({ name: 'someone-else', permissionLevel: 1 })),
    );
    const res = await middleware(wecomRequest('/api/agentteams/audit'));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: '请重新登录' });
  });

  it('invalidates on Dashboard logout', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(Response.json({ name: 'wx-a', permissionLevel: 2 }));
    vi.stubGlobal('fetch', fetchMock);
    const cookie = wecomCookie();
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(200);
    const { POST: logout } = await import('./app/api/auth/logout/route');
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect((await logout(wecomRequest('/api/auth/logout', cookie))).status).toBe(200);
    // Session gone: middleware refuses without another /api/v1/me call.
    const before = fetchMock.mock.calls.length;
    expect((await middleware(wecomRequest('/api/agentteams/audit', cookie))).status).toBe(401);
    expect(fetchMock.mock.calls.length).toBe(before);
  });
});
