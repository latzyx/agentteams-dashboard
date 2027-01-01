// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST, PUT, DELETE } from './route';
import { __resetSessionStoreForTests, createSession, SESSION_COOKIE_NAME } from '@/lib/dashboard-session';

const upstream = vi.fn();
vi.mock('../../proxy-helper', () => ({
  getDefaultControllerUrl: () => 'http://controller',
  getAuthToken: vi.fn(async () => 'sa-token'),
}));

const ctx = (...parts: string[]) => ({ params: Promise.resolve({ parts }) });
function cookie(user = 'admin', crLevel = 1) {
  const { cookieValue } = createSession({ user, crLevel, credential: { kind: 'sa' } });
  return `${SESSION_COOKIE_NAME}=${cookieValue}`;
}
function req(
  path: string,
  options: { method?: string; cookie?: string; headers?: Record<string, string>; body?: string } = {},
) {
  return new NextRequest('https://agents.test/api/agentteams/enterprise/' + path, {
    method: options.method ?? 'GET',
    headers: { host: 'agents.test', ...(options.cookie ? { cookie: options.cookie } : {}), ...options.headers },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}
const sameOrigin = { 'x-agentteams-dashboard': '1' };
const handlerFor = (method: string) =>
  method === 'GET' ? GET : method === 'POST' ? POST : method === 'PUT' ? PUT : DELETE;

beforeEach(() => {
  process.env.DASHBOARD_SESSION_SECRET = 'a'.repeat(64);
  delete process.env.AGENTTEAMS_ENTERPRISE_ENABLED;
  delete process.env.DASHBOARD_STATELESS;
  delete process.env.AGENTTEAMS_AUTH_DISABLED;
  delete process.env.NEXT_PUBLIC_BASE_PATH;
  vi.stubGlobal('fetch', upstream.mockReset());
});

afterEach(() => {
  __resetSessionStoreForTests();
  vi.unstubAllGlobals();
  delete process.env.DASHBOARD_SESSION_SECRET;
});

describe('enterprise agent-share proxy routes', () => {
  it('forwards whitelisted agent-share and team-agent routes to the enterprise API', async () => {
    const admin = cookie();
    const cases: Array<[string, string[], string, string]> = [
      ['GET', ['agent-shares'], 'GET', 'http://controller/api/v1/enterprise/agent-shares'],
      ['GET', ['agent-shares', 'worker', 'w1'], 'GET', 'http://controller/api/v1/enterprise/agent-shares/worker/w1'],
      ['GET', ['teams', 'sales', 'agents'], 'GET', 'http://controller/api/v1/enterprise/teams/sales/agents'],
      ['POST', ['agent-shares'], 'POST', 'http://controller/api/v1/enterprise/agent-shares'],
      ['PUT', ['agent-shares', 'worker', 'w1', 'sales'], 'PUT', 'http://controller/api/v1/enterprise/agent-shares/worker/w1/sales'],
      [
        'DELETE',
        ['agent-shares', 'worker', 'w1', 'sales'],
        'DELETE',
        'http://controller/api/v1/enterprise/agent-shares/worker/w1/sales?revision=share-rev%201',
      ],
    ];
    for (const [method, parts, expectedMethod, expectedUrl] of cases) {
      upstream.mockResolvedValueOnce(
        method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ ok: true }),
      );
      const path =
        method === 'DELETE'
          ? parts.join('/') + '?revision=' + encodeURIComponent('share-rev 1') + '&ignored=1'
          : parts.join('/');
      const res = await handlerFor(method)(
        req(path, {
          method,
          cookie: admin,
          headers: sameOrigin,
          ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(method === 'DELETE' ? 204 : 200);
      expect(upstream.mock.calls.at(-1)?.[0]).toBe(expectedUrl);
      expect(upstream.mock.calls.at(-1)?.[1].method).toBe(expectedMethod);
      expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer sa-token');
    }
  });

  it('rejects malformed agent-share and team-agent paths', async () => {
    const admin = cookie();
    for (const [method, parts] of [
      ['GET', ['agent-shares', 'unknown', 'w1']],
      ['GET', ['agent-shares', 'worker', 'Bad_Name']],
      ['GET', ['agent-shares', 'worker', 'w1', 'sales']],
      ['GET', ['teams', 'Bad_Team', 'agents']],
      ['GET', ['teams', 'sales', 'agents', 'extra']],
      ['POST', ['agent-shares', 'worker', 'w1']],
      ['PUT', ['agent-shares', 'worker', 'w1']],
      ['DELETE', ['agent-shares', 'worker', 'w1']],
    ] as const) {
      const res = await handlerFor(method)(
        req(parts.join('/'), {
          method,
          cookie: admin,
          headers: sameOrigin,
          ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards scoped reads for L2/L3 members and keeps share writes admin-only', async () => {
    for (const crLevel of [2, 3]) {
      const member = cookie('member', crLevel);
      for (const [parts, url] of [
        [['agent-shares'], 'http://controller/api/v1/enterprise/agent-shares'],
        [['agent-shares', 'worker', 'w1'], 'http://controller/api/v1/enterprise/agent-shares/worker/w1'],
        [['teams', 'sales', 'agents'], 'http://controller/api/v1/enterprise/teams/sales/agents'],
        [['resources'], 'http://controller/api/v1/enterprise/resources'],
      ] as const) {
        upstream.mockResolvedValueOnce(Response.json({ ok: true }));
        const res = await GET(req(parts.join('/'), { cookie: member, headers: sameOrigin }), ctx(...parts));
        expect(res.status).toBe(200);
        expect(upstream.mock.calls.at(-1)?.[0]).toBe(url);
      }
      for (const [method, parts] of [
        ['POST', ['agent-shares']],
        ['PUT', ['agent-shares', 'worker', 'w1', 'sales']],
        ['DELETE', ['agent-shares', 'worker', 'w1', 'sales']],
      ] as const) {
        const res = await handlerFor(method)(
          req(parts.join('/'), {
            method,
            cookie: member,
            headers: sameOrigin,
            ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
          }),
          ctx(...parts),
        );
        expect(res.status).toBe(403);
      }
    }
  });

  it('requires same-origin writes and a dashboard session', async () => {
    const admin = cookie();
    expect(
      (
        await POST(
          req('agent-shares', { method: 'POST', cookie: admin, body: '{}' }),
          ctx('agent-shares'),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await PUT(
          req('agent-shares/worker/w1/sales', { method: 'PUT', cookie: admin, body: '{}' }),
          ctx('agent-shares', 'worker', 'w1', 'sales'),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await DELETE(
          req('agent-shares/worker/w1/sales?revision=r1', { method: 'DELETE', cookie: admin }),
          ctx('agent-shares', 'worker', 'w1', 'sales'),
        )
      ).status,
    ).toBe(403);
    expect((await GET(req('agent-shares', { headers: sameOrigin }), ctx('agent-shares'))).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
});
