// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST, PUT, DELETE } from './route';
import {
  __resetSessionStoreForTests,
  createSession,
  SESSION_COOKIE_NAME,
} from '@/lib/dashboard-session';

const upstream = vi.fn();
vi.mock('../../proxy-helper', () => ({
  getDefaultControllerUrl: () => 'http://controller',
  getAuthToken: vi.fn(async () => 'sa-token'),
}));

const ctx = (...parts: string[]) => ({ params: Promise.resolve({ parts }) });

function sessionCookie(user = 'admin', crLevel = 1, credential: Parameters<typeof createSession>[0]['credential'] = { kind: 'sa' }) {
  const { cookieValue } = createSession({ user, crLevel, credential });
  return `${SESSION_COOKIE_NAME}=${cookieValue}`;
}

function req(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
) {
  return new NextRequest('https://agents.test/api/agentteams/enterprise/' + path, {
    method: options.method ?? 'GET',
    headers: {
      host: 'agents.test',
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: options.body }),
  });
}

const sameOrigin = { 'x-agentteams-dashboard': '1' };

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

describe('enterprise proxy route authorization', () => {
  it('requires a dashboard session (or an endpoint key for chat completions)', async () => {
    const res = await GET(req('organization', { headers: sameOrigin }), ctx('organization'));
    expect(res.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('allows whitelisted methods/paths and forwards the session token', async () => {
    const cookie = sessionCookie();
    const cases: Array<[string, string[], string, number]> = [
      ['GET', ['endpoints'], 'GET', 200],
      ['GET', ['me'], 'GET', 200],
      ['POST', ['session', 'token'], 'POST', 200],
      ['PUT', ['autoscale'], 'PUT', 200],
      ['DELETE', ['sessions', 'a'.repeat(32)], 'DELETE', 204],
      ['POST', ['endpoints', 'support', 'v1', 'chat', 'completions'], 'POST', 200],
    ];
    for (const [method, parts, expectedMethod, status] of cases) {
      upstream.mockResolvedValueOnce(
        status === 204 ? new Response(null, { status: 204 }) : Response.json({ ok: true }),
      );
      const request = req(parts.join('/'), {
        method,
        cookie,
        headers: sameOrigin,
        ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
      });
      const handler = method === 'GET' ? GET : method === 'POST' ? POST : method === 'PUT' ? PUT : DELETE;
      const res = await handler(request, ctx(...parts));
      expect(res.status).toBe(status);
      expect(upstream.mock.calls.at(-1)?.[0]).toBe(
        'http://controller/api/v1/enterprise/' + parts.join('/'),
      );
      expect(upstream.mock.calls.at(-1)?.[1].method).toBe(expectedMethod);
      expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer sa-token');
      expect(res.headers.get('Cache-Control')).toBe('no-store');
    }
  });

  it('rejects paths outside the fixed whitelist, unknown methods and traversal segments', async () => {
    const cookie = sessionCookie();
    for (const parts of [['hosting'], ['wecom', 'exchange'], ['organization', '..'], ['organization', 'a/b'], ['']]) {
      const res = await GET(req(parts.join('/'), { cookie, headers: sameOrigin }), ctx(...parts));
      expect(res.status).toBe(404);
    }
    const res = await DELETE(req('organization', { cookie, headers: sameOrigin, method: 'DELETE' }), ctx('organization'));
    expect(res.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('enforces same-origin / CSRF header on session-bearing writes and reads', async () => {
    const cookie = sessionCookie();
    expect((await GET(req('organization', { cookie }), ctx('organization'))).status).toBe(403);
    expect(
      (
        await GET(req('organization', { cookie, headers: { ...sameOrigin, origin: 'https://evil.test' } }), ctx('organization'))
      ).status,
    ).toBe(403);
    expect(
      (
        await GET(
          req('organization', { cookie, headers: { ...sameOrigin, 'sec-fetch-site': 'cross-site' } }),
          ctx('organization'),
        )
      ).status,
    ).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('gates admin-only operations by dashboard session level', async () => {
    const cookie = sessionCookie('bob', 2, { kind: 'matrix', token: 'syt_bob' });
    // Allowed for non-admin members: me, session/token, endpoints list, chat completions.
    for (const [method, parts] of [
      ['GET', ['me']],
      ['POST', ['session', 'token']],
      ['GET', ['endpoints']],
      ['POST', ['endpoints', 'support', 'v1', 'chat', 'completions']],
    ] as const) {
      upstream.mockResolvedValueOnce(Response.json({}));
      const handler = method === 'GET' ? GET : POST;
      const res = await handler(
        req(parts.join('/'), {
          method,
          cookie,
          headers: sameOrigin,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(200);
      expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer syt_bob');
    }
    // Denied for non-admin members.
    for (const [method, parts] of [
      ['GET', ['organization']],
      ['GET', ['sessions']],
      ['DELETE', ['sessions', 'a'.repeat(32)]],
      ['POST', ['organization', 'sync']],
    ] as const) {
      const handler = method === 'GET' ? GET : method === 'DELETE' ? DELETE : POST;
      const res = await handler(
        req(parts.join('/'), {
          method,
          cookie,
          headers: sameOrigin,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(403);
    }
  });

  it('rejects oversized content-length and oversized bodies with 413', async () => {
    const cookie = sessionCookie();
    const declared = req('organization/preview', {
      method: 'POST',
      cookie,
      headers: { ...sameOrigin, 'content-length': String(128 * 1024 + 1) },
      body: '{}',
    });
    expect((await POST(declared, ctx('organization', 'preview'))).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();

    const body = 'x'.repeat(128 * 1024 + 1);
    const actual = req('mcp/server/worker', {
      method: 'PUT',
      cookie,
      headers: sameOrigin,
      body,
    });
    expect((await PUT(actual, ctx('mcp', 'server', 'worker'))).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('answers 502 when the upstream connection fails and passes upstream errors through', async () => {
    const cookie = sessionCookie();
    upstream.mockRejectedValueOnce(new Error('boom'));
    const failed = await POST(
      req('organization/preview', { method: 'POST', cookie, headers: sameOrigin, body: '{}' }),
      ctx('organization', 'preview'),
    );
    expect(failed.status).toBe(502);
    await expect(failed.json()).resolves.toEqual({ error: '连接中断，请刷新并核对操作结果' });

    upstream.mockResolvedValueOnce(Response.json({ error: '冲突' }, { status: 409 }));
    const conflict = await POST(
      req('organization/preview', { method: 'POST', cookie, headers: sameOrigin, body: '{}' }),
      ctx('organization', 'preview'),
    );
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toEqual({ error: '冲突' });
  });

  it('accepts external OpenAI-compatible chat invocations with an atk_ key only', async () => {
    upstream.mockResolvedValueOnce(Response.json({ choices: [] }));
    const invoked = await POST(
      req('endpoints/support/v1/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer atk_live_key', 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'support', messages: [] }),
      }),
      ctx('endpoints', 'support', 'v1', 'chat', 'completions'),
    );
    expect(invoked.status).toBe(200);
    expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer atk_live_key');

    // Non-chat routes and non-endpoint keys are still rejected without a session.
    expect(
      (await GET(req('endpoints', { headers: { authorization: 'Bearer atk_live_key' } }), ctx('endpoints'))).status,
    ).toBe(401);
    expect(
      (
        await POST(
          req('endpoints/support/v1/chat/completions', {
            method: 'POST',
            headers: { authorization: 'Bearer not-an-endpoint-key', 'content-type': 'application/json' },
            body: '{}',
          }),
          ctx('endpoints', 'support', 'v1', 'chat', 'completions'),
        )
      ).status,
    ).toBe(401);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});
