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
function cookie(crLevel = 1) {
  const { cookieValue } = createSession({ user: 'admin', crLevel, credential: { kind: 'sa' } });
  return `${SESSION_COOKIE_NAME}=${cookieValue}`;
}
function req(path: string, options: { method?: string; cookie?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new NextRequest('https://agents.test/api/agentteams/enterprise/' + path, {
    method: options.method ?? 'GET',
    headers: { host: 'agents.test', ...(options.cookie ? { cookie: options.cookie } : {}), ...options.headers },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}
const sameOrigin = { 'x-agentteams-dashboard': '1' };
const handlerFor = (method: string) => (method === 'GET' ? GET : method === 'POST' ? POST : method === 'PUT' ? PUT : DELETE);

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

describe('quota/git enterprise proxy routes', () => {
  it('forwards whitelisted quota, usage, repository and task-git routes to the controller API', async () => {
    const admin = cookie(1);
    const cases: Array<[string, string[], string]> = [
      ['GET', ['quotas'], 'http://controller/api/v1/quotas'],
      ['GET', ['quotas', 'status'], 'http://controller/api/v1/quotas/status'],
      ['GET', ['quotas', 'team', 'alpha'], 'http://controller/api/v1/quotas/team/alpha'],
      ['PUT', ['quotas', 'team', 'alpha'], 'http://controller/api/v1/quotas/team/alpha'],
      ['GET', ['usage'], 'http://controller/api/v1/usage'],
      ['GET', ['repositories'], 'http://controller/api/v1/repositories'],
      ['GET', ['repositories', 'acme-web'], 'http://controller/api/v1/repositories/acme-web'],
      ['POST', ['repositories'], 'http://controller/api/v1/repositories'],
      ['PUT', ['repositories', 'acme-web'], 'http://controller/api/v1/repositories/acme-web'],
      ['DELETE', ['repositories', 'acme-web'], 'http://controller/api/v1/repositories/acme-web'],
      ['GET', ['tasks', 'task-1', 'git', 'status'], 'http://controller/api/v1/tasks/task-1/git/status'],
      ['GET', ['tasks', 'task-1', 'git', 'diff'], 'http://controller/api/v1/tasks/task-1/git/diff'],
      ['POST', ['tasks', 'task-1', 'git', 'prepare'], 'http://controller/api/v1/tasks/task-1/git/prepare'],
      ['POST', ['tasks', 'task-1', 'git', 'commit'], 'http://controller/api/v1/tasks/task-1/git/commit'],
    ];
    for (const [method, parts, expectedUrl] of cases) {
      upstream.mockResolvedValueOnce(Response.json({ ok: true }));
      const res = await handlerFor(method)(
        req(parts.join('/'), {
          method,
          cookie: admin,
          headers: sameOrigin,
          ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(200);
      expect(upstream.mock.calls.at(-1)?.[0]).toBe(expectedUrl);
      expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer sa-token');
    }
  });

  it('forwards contract query fields without arbitrary parameters or host overrides', async () => {
    const cases: Array<[string, string[], string, string]> = [
      ['GET', ['quotas', 'status'], 'subject=team%3Aalpha&team=alpha&secret=drop', 'subject=team%3Aalpha&team=alpha'],
      ['GET', ['usage'], 'subject=team%3Aalpha&dimension=tokens&window=day&from=2027-01-01&to=2027-01-02&groupBy=human&controllerUrl=evil', 'subject=team%3Aalpha&dimension=tokens&window=day&from=2027-01-01&to=2027-01-02&groupBy=human'],
      ['GET', ['tasks', 'task-1', 'git', 'diff'], 'repo=acme&executionId=exec-1&team=alpha&unexpected=x', 'repo=acme&executionId=exec-1&team=alpha'],
      ['POST', ['tasks', 'task-1', 'git', 'commit'], 'team=alpha&evil=x', 'team=alpha'],
      ['DELETE', ['sync-sources', 'source-a'], 'revision=rev-1&evil=x', 'revision=rev-1'],
    ];
    for (const [method, parts, query, expected] of cases) {
      upstream.mockResolvedValueOnce(Response.json({ ok: true }));
      const response = await handlerFor(method)(req(parts.join('/') + '?' + query, {
        method, cookie: cookie(), headers: sameOrigin, ...(method === 'POST' ? { body: '{}' } : {}),
      }), ctx(...parts));
      expect(response.status).toBe(200);
      const upstreamUrl = new URL(upstream.mock.calls.at(-1)?.[0]);
      expect(upstreamUrl.pathname).toBe((parts[0] === 'sync-sources' ? '/api/v1/enterprise/' : '/api/v1/') + parts.join('/'));
      expect(upstreamUrl.searchParams.toString()).toBe(expected);
    }
  });

  it('stops reading an oversized chunked body before upstream mutation', async () => {
    let pulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
      cancel() { cancelled = true; },
    });
    const request = new NextRequest('https://agents.test/api/agentteams/enterprise/solo-dev/requirements', {
      method: 'POST', body: stream, duplex: 'half',
      headers: { host: 'agents.test', cookie: cookie(), ...sameOrigin },
    } as NonNullable<ConstructorParameters<typeof NextRequest>[1]> & { duplex: 'half' });
    expect((await POST(request, ctx('solo-dev', 'requirements'))).status).toBe(413);
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(6);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('rejects unknown, traversal and malformed paths', async () => {
    const admin = cookie(1);
    for (const parts of [
      ['quotas', 'unknown', 'alpha'],
      ['quotas', 'team', '..'],
      ['repositories', 'Bad_Name'],
      ['repositories', 'acme-web', 'extra'],
      ['tasks', 't1', 'git', 'merge'],
      ['tasks', '..', 'git', 'status'],
      ['usage', 'raw'],
    ]) {
      const res = await GET(req(parts.join('/'), { cookie: admin, headers: sameOrigin }), ctx(...parts));
      expect(res.status).toBe(404);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('forwards scoped quota and repository reads for L2/L3 members while keeping writes admin-only', async () => {
    for (const crLevel of [2, 3]) {
      const member = cookie(crLevel);
      for (const parts of [
        ['quotas'],
        ['quotas', 'status'],
        ['quotas', 'team', 'alpha'],
        ['usage'],
        ['repositories'],
        ['repositories', 'acme-web'],
      ]) {
        upstream.mockResolvedValueOnce(Response.json({ ok: true }));
        const res = await GET(req(parts.join('/'), { cookie: member, headers: sameOrigin }), ctx(...parts));
        expect(res.status).toBe(200);
      }
      for (const [method, parts] of [
        ['PUT', ['quotas', 'team', 'alpha']],
        ['POST', ['repositories']],
        ['PUT', ['repositories', 'acme-web']],
        ['DELETE', ['repositories', 'acme-web']],
      ] as const) {
        const res = await handlerFor(method)(
          req(parts.join('/'), {
            method,
            cookie: member,
            headers: sameOrigin,
            ...(method !== 'DELETE' ? { body: '{}' } : {}),
          }),
          ctx(...parts),
        );
        expect(res.status).toBe(403);
      }
    }
    const member = cookie(2);
    for (const [method, parts] of [
      ['GET', ['tasks', 'task-1', 'git', 'status']],
      ['GET', ['tasks', 'task-1', 'git', 'diff']],
      ['POST', ['tasks', 'task-1', 'git', 'commit']],
    ] as const) {
      upstream.mockResolvedValueOnce(Response.json({ ok: true }));
      const res = await handlerFor(method)(
        req(parts.join('/'), {
          method,
          cookie: member,
          headers: sameOrigin,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(200);
    }
  });

  it('keeps same-origin CSRF checks on writes and session requirement', async () => {
    const admin = cookie(1);
    expect(
      (await PUT(req('quotas/team/alpha', { method: 'PUT', cookie: admin, body: '{}' }), ctx('quotas', 'team', 'alpha'))).status,
    ).toBe(403);
    expect(
      (await POST(req('tasks/t1/git/commit', { method: 'POST', cookie: admin, body: '{}' }), ctx('tasks', 't1', 'git', 'commit'))).status,
    ).toBe(403);
    expect((await GET(req('quotas', { headers: sameOrigin }), ctx('quotas'))).status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
});
