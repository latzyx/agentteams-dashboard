// @vitest-environment node
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET as login } from './route';
import { POST as logout } from '../logout/route';
import { GET as features } from '../enterprise/route';
import { GET as proxy } from '../../agentteams/enterprise/[...parts]/route';
import { getAccessToken, getMatrixHomeserver } from '../../matrix/proxy-helper';
import { __resetSessionStoreForTests, createSession, getSessionFromRequest } from '@/lib/dashboard-session';
import { middleware } from '@/middleware';

const token = 'ates_' + 'k'.repeat(43);
const upstream = vi.fn();
vi.mock('../../agentteams/proxy-helper', () => ({
  getDefaultControllerUrl: () => 'http://controller',
  getAuthToken: () => 'admin',
}));
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_BASE_PATH', '/dashboard');
  vi.stubEnv('DASHBOARD_SESSION_SECRET', 'a'.repeat(64));
  vi.stubGlobal('fetch', upstream.mockReset());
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
it('exchanges the one-use ticket for a scoped Dashboard login, including chat and logout', async () => {
  upstream.mockResolvedValueOnce(
    Response.json({ token, name: 'wx-a', permissionLevel: 3, matrixUserId: '@a:server' }),
  );
  const res = await login(req('__Host-at-wecom-ticket=' + 'a'.repeat(43)));
  expect(res.headers.get('Location')).toBe('/dashboard/');
  const cookies = res.headers.getSetCookie();
  expect(cookies.join(' ')).not.toContain(token);
  const cookie = cookies.find((c) => c.startsWith('at_dash_sess='))!;
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  expect(getSessionFromRequest(req(cookie))?.level).toBe(1);
  const chat = req(cookie, '/api/matrix/sync/?homeserver=https://wecom.invalid', {
    authorization: 'Bearer dashboard-wecom',
  });
  expect(getAccessToken(chat)).toBe(token);
  expect(getMatrixHomeserver(chat)).toBe('http://controller/api/v1/enterprise/matrix');
  expect(() =>
    getAccessToken(
      req(cookie, '/api/matrix/sync/?homeserver=https://other.test', {
        authorization: 'Bearer dashboard-wecom',
      }),
    ),
  ).toThrow();
  upstream.mockResolvedValueOnce(Response.json([]));
  expect(
    (await proxy(req(cookie, undefined, { authorization: 'Bearer admin' }), ctx('endpoints'))).status,
  ).toBe(200);
  expect(upstream.mock.calls[1][1].headers.Authorization).toBe('Bearer ' + token);
  expect((await proxy(req(cookie), ctx('organization'))).status).toBe(403);
  upstream.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await middleware(req(cookie))).status).toBe(401);
  upstream.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await logout(req(cookie))).status).toBe(200);
  expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/logout');
  expect(getSessionFromRequest(req(cookie))).toBeNull();
});
it('does not expose unconfigured login methods or trust a browser token or cross-site requests', async () => {
  upstream.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect(await (await features()).json()).toEqual({ enabled: false, wecom: false });
  expect((await login(req(''))).headers.get('Location')).toContain('reason=wecom');
  expect(
    (await proxy(req('', undefined, { authorization: 'Bearer admin' }), ctx('organization'))).status,
  ).toBe(401);
  const cookie =
    'at_dash_sess=' + createSession({ user: 'admin', crLevel: 1, credential: { kind: 'sa' } }).cookieValue;
  expect(
    (await proxy(req(cookie, undefined, { origin: 'https://evil.test' }), ctx('organization'))).status,
  ).toBe(403);
  expect((await proxy(req(cookie), ctx('wecom', 'exchange'))).status).toBe(404);
  expect(upstream).toHaveBeenCalledTimes(1);
});
it('proxies enterprise cloud, remote agent, image and autoscale operations', async () => {
  const cookie =
    'at_dash_sess=' +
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
