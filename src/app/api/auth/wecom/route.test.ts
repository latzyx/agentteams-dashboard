// @vitest-environment node
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as login } from './route';
import { GET as wecomLoginStart } from './login/route';
import { GET as wecomCallback } from './callback/route';
import { POST as logout } from '../logout/route';
import { GET as features } from '../enterprise/route';
import { GET as sessionStatus } from '../session/route';
import { GET as proxy } from '../../agentteams/enterprise/[...parts]/route';
import { getAccessToken, getMatrixHomeserver } from '../../matrix/proxy-helper';
import {
  __resetSessionStoreForTests,
  createSession,
  getSessionFromRequest,
  SESSION_COOKIE_NAME,
} from '@/lib/dashboard-session';
import { statefulWorkspace } from '@/lib/enterprise-server';
import { middleware } from '@/middleware';
import { __resetWecomIdentityCacheForTests } from '@/lib/wecom-identity-cache';

const token = 'ates_' + 'k'.repeat(43);
const upstream = vi.fn();
vi.mock('../../agentteams/proxy-helper', () => ({
  getDefaultControllerUrl: () => 'http://controller',
  getControllerUrl: () => 'http://controller',
  getAuthToken: () => 'admin',
}));
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/dashboard');
  vi.stubEnv('DASHBOARD_SESSION_SECRET', 'a'.repeat(64));
  vi.stubGlobal('fetch', upstream.mockReset());
  __resetWecomIdentityCacheForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  __resetSessionStoreForTests();
});
const req = (
  cookie: string,
  path = '/api/agentteams/enterprise/endpoints/',
  headers: Record<string, string> = {},
) =>
  new NextRequest('https://agents.test' + path, {
    headers: { cookie, host: 'agents.test', 'x-agentteams-dashboard': '1', ...headers },
  });
const ctx = (...parts: string[]) => ({ params: Promise.resolve({ parts }) });

it('exchanges the one-use ticket for an explicit wecom session, including chat and logout', async () => {
  upstream.mockResolvedValueOnce(
    Response.json({ token, name: 'wx-a', permissionLevel: 3, matrixUserId: '@a:server' }),
  );
  const res = await login(req('__Host-at-wecom-ticket=' + 'a'.repeat(43)));
  expect(res.headers.get('Location')).toBe('/dashboard/');
  const cookies = res.headers.getSetCookie();
  expect(cookies.join(' ')).not.toContain(token);
  const cookie = cookies.find((c) => c.startsWith(SESSION_COOKIE_NAME + '='))!;
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  const session = getSessionFromRequest(req(cookie));
  expect(session?.level).toBe(1);
  expect(session?.credential).toEqual({ kind: 'wecom', token, matrixUserId: '@a:server' });

  // The Matrix proxy derives the credential from the session cookie — no
  // fake 'dashboard-wecom' bearer or wecom.invalid homeserver is needed.
  const chat = req(cookie, '/api/matrix/sync/');
  expect(getAccessToken(chat)).toBe(token);
  expect(getMatrixHomeserver(chat)).toBe('http://controller/api/v1/enterprise/matrix');
  expect(() =>
    getAccessToken(req(cookie, '/api/matrix/sync/', { 'sec-fetch-site': 'cross-site' })),
  ).toThrow();
  // Old sentinel headers from a previous Dashboard build are ignored, not trusted.
  const legacyHeaders = req(cookie, '/api/matrix/sync/?homeserver=https://other.test', {
    authorization: 'Bearer dashboard-wecom',
  });
  expect(getMatrixHomeserver(legacyHeaders)).toBe('http://controller/api/v1/enterprise/matrix');

  upstream.mockResolvedValueOnce(
    Response.json({ name: 'wx-a', permissionLevel: 2, accessibleTeams: ['ops'] }),
  );
  const status = await (
    await sessionStatus(req(cookie, '/api/auth/session'))
  ).json();
  expect(status).toMatchObject({ authenticated: true, mode: 'wecom', wecomUserId: '@a:server', level: 2 });
  expect(JSON.stringify(status)).not.toContain(token);

  upstream.mockResolvedValueOnce(Response.json([]));
  expect(
    (await proxy(req(cookie, undefined, { authorization: 'Bearer admin' }), ctx('endpoints'))).status,
  ).toBe(200);
  expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer ' + token);
  expect((await proxy(req(cookie), ctx('organization'))).status).toBe(403);

  // Local Dashboard routes still validate against Controller /api/v1/me.
  upstream.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await middleware(req(cookie, '/api/agentteams/audit'))).status).toBe(401);

  const callsBeforeLogout = upstream.mock.calls.length;
  expect((await logout(req(cookie))).status).toBe(200);
  // The prior 401 already destroyed this session; logout is idempotent.
  expect(upstream.mock.calls.length).toBe(callsBeforeLogout);
  expect(getSessionFromRequest(req(cookie))).toBeNull();
});

it('keeps legacy matrix+wecomUserId sessions compatible by normalizing them to kind=wecom', async () => {
  const legacyCookie =
    SESSION_COOKIE_NAME +
    '=' +
    createSession({
      user: 'wx-legacy',
      crLevel: 3,
      credential: { kind: 'matrix', token, wecomUserId: '@legacy:server' },
    }).cookieValue;
  const session = getSessionFromRequest(req(legacyCookie));
  expect(session?.credential).toEqual({ kind: 'wecom', token, matrixUserId: '@legacy:server' });
  expect(getAccessToken(req(legacyCookie, '/api/matrix/sync/'))).toBe(token);
});

it('does not expose unconfigured login methods or trust a browser token or cross-site requests', async () => {
  upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect(await (await features()).json()).toEqual({ enabled: false, wecom: false });
  expect((await login(req(''))).headers.get('Location')).toContain('reason=wecom');
  expect(
    (await proxy(req('', undefined, { authorization: 'Bearer admin' }), ctx('organization'))).status,
  ).toBe(401);
  const cookie =
    SESSION_COOKIE_NAME +
    '=' +
    createSession({ user: 'admin', crLevel: 1, credential: { kind: 'sa' } }).cookieValue;
  expect(
    (await proxy(req(cookie, undefined, { origin: 'https://evil.test' }), ctx('organization'))).status,
  ).toBe(403);
  expect((await proxy(req(cookie), ctx('wecom', 'exchange'))).status).toBe(404);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it('proxies enterprise cloud, remote agent, image and autoscale operations', async () => {
  const cookie =
    SESSION_COOKIE_NAME +
    '=' +
    createSession({ user: 'admin', crLevel: 1, credential: { kind: 'sa' } }).cookieValue;
  const operations: [string, string[]][] = [
    ['GET', ['cloud']],
    ['POST', ['cloud', 'vpcs']],
    ['DELETE', ['cloud', 'vpcs', 'vpc-abc']],
    ['GET', ['cloud', 'vpcs', 'vpc-abc', 'connectivity']],
    ['GET', ['remote-agents']],
    ['POST', ['remote-agents']],
    ['DELETE', ['remote-agents', 'help-v1']],
    ['GET', ['images']],
    ['POST', ['images']],
    ['DELETE', ['images', 'support-v1']],
    ['GET', ['autoscale']],
    ['PUT', ['autoscale']],
    ['POST', ['autoscale', 'evaluate']],
  ];
  for (const [method, parts] of operations) {
    upstream.mockResolvedValueOnce(Response.json({}));
    const request = new NextRequest(
      'https://agents.test/api/agentteams/enterprise/' + parts.join('/'),
      {
        method,
        headers: { cookie, host: 'agents.test', 'x-agentteams-dashboard': '1' },
        body: method === 'GET' || method === 'DELETE' ? undefined : '{}',
      },
    );
    const res = await proxy(request, ctx(...parts));
    expect(res.status).toBe(200);
    expect(upstream.mock.calls.at(-1)?.[0]).toBe(
      'http://controller/api/v1/enterprise/' + parts.join('/'),
    );
  }
  expect(
    (await proxy(req(cookie, undefined, { authorization: 'Bearer admin' }), ctx('hosting'))).status,
  ).toBe(404);
});

it('works at the root deployment path as well and can be disabled explicitly', async () => {
  vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '');
  expect(statefulWorkspace()).toBe(true);
  upstream.mockResolvedValueOnce(Response.json({ wecom: true }));
  expect(await (await features()).json()).toEqual({ enabled: true, wecom: true });
  expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/options');

  upstream.mockResolvedValueOnce(
    Response.json({ token, name: 'wx-a', permissionLevel: 2, matrixUserId: '@a:server' }),
  );
  const res = await login(req('__Host-at-wecom-ticket=' + 'a'.repeat(43)));
  expect(res.headers.get('Location')).toBe('/');

  vi.stubEnv('AGENTTEAMS_ENTERPRISE_ENABLED', 'false');
  expect(statefulWorkspace()).toBe(false);
  const before = upstream.mock.calls.length;
  expect(await (await features()).json()).toEqual({ enabled: false, wecom: false });
  expect(upstream.mock.calls.length).toBe(before);
});

it('starts WeCom SSO through the same-origin login route and relays the callback', async () => {
  vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '');
  upstream.mockResolvedValueOnce(
    new Response(null, {
      status: 302,
      headers: { Location: 'https://open.weixin.qq.com/connect/oauth2/authorize?state=s1' },
    }),
  );
  const start = await wecomLoginStart(
    new NextRequest('https://agents.test/api/auth/wecom/login', {
      headers: { host: 'agents.test', 'sec-fetch-site': 'same-origin' },
    }),
  );
  expect(start.status).toBe(303);
  expect(start.headers.get('Location')).toBe('https://open.weixin.qq.com/connect/oauth2/authorize?state=s1');
  expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/wecom/login');

  // Local mock mode: the Controller returns a relative authorize path; the
  // same-origin login route resolves it against the Controller origin.
  upstream.mockResolvedValueOnce(
    new Response(null, {
      status: 302,
      headers: { Location: '/api/v1/enterprise/wecom/mock/authorize?state=s2' },
    }),
  );
  const mockStart = await wecomLoginStart(
    new NextRequest('https://agents.test/api/auth/wecom/login', {
      headers: { host: 'agents.test', 'sec-fetch-site': 'same-origin' },
    }),
  );
  expect(mockStart.status).toBe(303);
  expect(mockStart.headers.get('Location')).toBe(
    'http://controller/api/v1/enterprise/wecom/mock/authorize?state=s2',
  );

  // Cross-site starts are rejected without touching the Controller.
  const before = upstream.mock.calls.length;
  const blocked = await wecomLoginStart(
    new NextRequest('https://agents.test/api/auth/wecom/login', {
      headers: { host: 'agents.test', origin: 'https://evil.test' },
    }),
  );
  expect(blocked.status).toBe(303);
  expect(blocked.headers.get('Location')).toContain('reason=wecom');
  expect(upstream.mock.calls.length).toBe(before);

  upstream.mockResolvedValueOnce(
    new Response(null, {
      status: 303,
      headers: {
        Location: '/api/auth/wecom',
        'Set-Cookie': '__Host-at-wecom-ticket=' + 'b'.repeat(43) + '; Path=/; Secure; HttpOnly; SameSite=Lax',
      },
    }),
  );
  const callback = await wecomCallback(
    new NextRequest('https://agents.test/api/auth/wecom/callback?code=abc&state=s1', {
      headers: { host: 'agents.test', 'sec-fetch-site': 'cross-site' },
    }),
  );
  expect(callback.status).toBe(303);
  expect(callback.headers.get('Location')).toBe('/api/auth/wecom');
  expect(callback.headers.getSetCookie().join(' ')).toContain('__Host-at-wecom-ticket=' + 'b'.repeat(43));
  expect(upstream.mock.calls.at(-1)?.[0]).toBe(
    'http://controller/api/v1/enterprise/wecom/callback?code=abc&state=s1',
  );
});
