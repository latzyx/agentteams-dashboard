// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST, PUT, DELETE } from './route';
import {materializationFixture} from '@/lib/solo-dev-materialization.test-fixture';
import { makeOrchestrationFixture, orchestrationAt } from '@/lib/solo-dev-orchestration.test-fixture';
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
      ['PUT', ['quotas', 'team', 'alpha']],
      ['POST', ['repositories']],
    ] as const) {
      const handler = method === 'GET' ? GET : method === 'DELETE' ? DELETE : method === 'PUT' ? PUT : POST;
      const res = await handler(
        req(parts.join('/'), {
          method,
          cookie,
          headers: sameOrigin,
          ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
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

  it('forwards whitelisted IM admin routes to /api/v1/im/*', async () => {
    const cookie = sessionCookie();
    const cases: Array<[string, string[], number]> = [
      ['GET', ['im', 'options'], 200],
      ['GET', ['im', 'channels'], 200],
      ['GET', ['im', 'channels', 'wecom-support'], 200],
      ['GET', ['im', 'channels', 'wecom-support', 'health'], 200],
      ['PUT', ['im', 'channels', 'wecom-support'], 200],
      ['DELETE', ['im', 'channels', 'wecom-support'], 200],
      ['POST', ['im', 'messages'], 200],
    ];
    for (const [method, parts, status] of cases) {
      upstream.mockResolvedValueOnce(Response.json({ ok: true }));
      const request = req(parts.join('/'), {
        method,
        cookie,
        headers: sameOrigin,
        ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
      });
      const handler = method === 'GET' ? GET : method === 'POST' ? POST : method === 'PUT' ? PUT : DELETE;
      const res = await handler(request, ctx(...parts));
      expect(res.status).toBe(status);
      expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/' + parts.join('/'));
      expect(upstream.mock.calls.at(-1)?.[1].method).toBe(method);
      expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer sa-token');
    }
    // Invalid channel ids, unknown IM paths and non-same-origin writes stay blocked.
    for (const parts of [
      ['im', 'channels', 'Bad_ID'],
      ['im', 'webhook', 'wecom-support'],
      ['im', 'channels', '..'],
    ]) {
      expect((await GET(req(parts.join('/'), { cookie, headers: sameOrigin }), ctx(...parts))).status).toBe(404);
    }
    expect(
      (
        await PUT(
          req('im/channels/wecom-support', { method: 'PUT', cookie, body: '{}' }),
          ctx('im', 'channels', 'wecom-support'),
        )
      ).status,
    ).toBe(403);
  });

  it('gates IM channel administration behind admin sessions but keeps options readable', async () => {
    const cookie = sessionCookie('bob', 2, { kind: 'matrix', token: 'syt_bob' });
    upstream.mockResolvedValueOnce(Response.json({ enabled: true }));
    const options = await GET(
      req('im/options', { cookie, headers: sameOrigin }),
      ctx('im', 'options'),
    );
    expect(options.status).toBe(200);
    expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/im/options');

    for (const [method, parts] of [
      ['GET', ['im', 'channels']],
      ['GET', ['im', 'channels', 'wecom-support', 'health']],
      ['PUT', ['im', 'channels', 'wecom-support']],
      ['DELETE', ['im', 'channels', 'wecom-support']],
      ['POST', ['im', 'messages']],
    ] as const) {
      const handler = method === 'GET' ? GET : method === 'POST' ? POST : method === 'PUT' ? PUT : DELETE;
      const res = await handler(
        req(parts.join('/'), {
          method,
          cookie,
          headers: sameOrigin,
          ...(method === 'POST' || method === 'PUT' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(403);
    }
    // IM routes are unavailable when the enterprise surface is disabled.
    delete process.env.AGENTTEAMS_ENTERPRISE_ENABLED;
    process.env.AGENTTEAMS_ENTERPRISE_ENABLED = 'false';
    const disabled = await GET(
      req('im/options', { cookie, headers: sameOrigin }),
      ctx('im', 'options'),
    );
    expect(disabled.status).toBe(401);
    delete process.env.AGENTTEAMS_ENTERPRISE_ENABLED;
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

  it('proxies solo-dev closed-loop operations for admins and gates member writes', async () => {
    const admin = sessionCookie('admin', 1);
    const member = sessionCookie('bob', 2, { kind: 'matrix', token: 'syt_bob' });
    for (const [method, parts] of [
      ['GET', ['solo-dev', 'overview']],
      ['GET', ['solo-dev', 'requirements']],
      ['GET', ['solo-dev', 'skills']],
      ['POST', ['solo-dev', 'demo']],
      ['POST', ['solo-dev', 'requirements', 'req-1', 'run']],
      ['POST', ['solo-dev', 'requirements', 'req-1', 'feedback']],
      ['POST', ['solo-dev', 'requirements', 'req-1', 'review']],
    ] as const) {
      upstream.mockResolvedValueOnce(Response.json({ ok: true }));
      const handler = method === 'GET' ? GET : POST;
      const res = await handler(
        req(parts.join('/'), {
          method,
          cookie: admin,
          headers: sameOrigin,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(200);
    }
    expect(
      (await GET(req('solo-dev/overview', { cookie: member, headers: sameOrigin }), ctx('solo-dev', 'overview'))).status,
    ).toBe(403);
    expect(
      (await POST(req('solo-dev/demo', { method: 'POST', cookie: member, headers: sameOrigin, body: '{}' }), ctx('solo-dev', 'demo'))).status,
    ).toBe(403);
  });

  it('whitelists solo-dev multi-project addressing and rejects unknown shapes', async () => {
    const admin = sessionCookie('admin', 1);
    for (const [method, parts] of [
      ['GET', ['solo-dev', 'projects']],
      ['GET', ['solo-dev', 'projects', 'web', 'overview']],
      ['GET', ['solo-dev', 'projects', 'web', 'requirements']],
      ['POST', ['solo-dev', 'projects', 'web', 'requirements']],
      ['POST', ['solo-dev', 'projects', 'web', 'demo']],
      ['POST', ['solo-dev', 'projects', 'web', 'requirements', 'req-1', 'step']],
      ['POST', ['solo-dev', 'projects', 'web', 'requirements', 'req-1', 'review']],
      ['GET', ['solo-dev', 'binding']],
      ['POST', ['solo-dev', 'binding']],
      ['GET', ['solo-dev', 'projects', 'web', 'binding']],
      ['POST', ['solo-dev', 'projects', 'web', 'binding']],
      ['GET', ['solo-dev', 'refine']],
      ['POST', ['solo-dev', 'refine']],
      ['GET', ['solo-dev', 'refine', 'refine-1']],
      ['POST', ['solo-dev', 'refine', 'refine-1', 'proposal']],
      ['POST', ['solo-dev', 'refine', 'refine-1', 'probe']],
      ['POST', ['solo-dev', 'refine', 'refine-1', 'review']],
      ['GET', ['solo-dev', 'projects', 'web', 'refine']],
      ['GET', ['solo-dev', 'projects', 'web', 'refine', 'refine-1']],
    ] as const) {
      upstream.mockResolvedValueOnce(Response.json({ ok: true }));
      const handler = method === 'GET' ? GET : POST;
      const res = await handler(
        req(parts.join('/'), {
          method,
          cookie: admin,
          headers: sameOrigin,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(200);
    }
    // 项目名不合法（^[a-z][a-z0-9-]{2,63}$）或路径形状未知 → 白名单直接 404
    for (const [method, parts] of [
      ['GET', ['solo-dev', 'projects', 'Web', 'overview']],
      ['GET', ['solo-dev', 'projects', 'ab', 'overview']],
      ['GET', ['solo-dev', 'projects', 'web', 'unknown']],
      ['POST', ['solo-dev', 'projects', 'web', 'intake2']],
    ] as const) {
      const handler = method === 'GET' ? GET : POST;
      const res = await handler(
        req(parts.join('/'), {
          method,
          cookie: admin,
          headers: sameOrigin,
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
        ctx(...parts),
      );
      expect(res.status).toBe(404);
    }
    expect(upstream).toHaveBeenCalledTimes(19);
  });

  it('projects collaboration responses, authenticates named scope and forwards only creation idempotency', async()=>{
    const admin=sessionCookie('admin',1),member=sessionCookie('bob',2,{kind:'matrix',token:'syt_bob'});
    const base=['solo-dev','projects','pytimeparse-pilot','requirements','req-1'];
    const read=[...base,'collaboration'],create=[...base,'collaborations'];
    const at='2027-01-02T00:00:00Z';
    const record={id:'run-'+'a'.repeat(32),project:'pytimeparse-pilot',requirementId:'req-1',actor:'admin',status:'queued',model:'qwen',source:'configured_loopback_model',createdAt:at,updatedAt:at,messages:[],credential:'secret-to-strip'};
    expect((await GET(req(read.join('/'),{cookie:member,headers:sameOrigin}),ctx(...read))).status).toBe(403);
    expect((await GET(req(read.join('/'),{headers:sameOrigin}),ctx(...read))).status).toBe(401);
    expect((await POST(req(create.join('/'),{method:'POST',cookie:admin,headers:sameOrigin}),ctx(...create))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValueOnce(Response.json({collaboration:record},{status:202}));
    const response=await POST(req(create.join('/'),{method:'POST',cookie:admin,headers:{...sameOrigin,'idempotency-key':'exact-fixed-key'}}),ctx(...create));
    expect(response.status).toBe(202);expect(JSON.stringify(await response.json())).not.toContain('secret-to-strip');
    expect(upstream.mock.calls.at(-1)?.[1].headers['Idempotency-Key']).toBe('exact-fixed-key');
    upstream.mockResolvedValueOnce(Response.json({enabled:false,required:true,collaboration:record}));
    const get=await GET(req(read.join('/'),{cookie:admin,headers:{...sameOrigin,'idempotency-key':'not-forwarded'}}),ctx(...read));
    expect(get.status).toBe(200);expect((await get.json()).required).toBe(true);expect(upstream.mock.calls.at(-1)?.[1].headers['Idempotency-Key']).toBeUndefined();
    upstream.mockResolvedValueOnce(Response.json({enabled:true,required:true,collaboration:{...record,project:'other'}}));
    expect((await GET(req(read.join('/'),{cookie:admin,headers:sameOrigin}),ctx(...read))).status).toBe(502);
    // Ordinary requirement detail must not expose embedded raw collaboration internals.
    upstream.mockResolvedValueOnce(Response.json({id:'req-1',title:'existing',collaboration:{credential:'sensitive'}}));
    const got=await GET(req(base.join('/'),{cookie:admin,headers:sameOrigin}),ctx(...base));
    expect(await got.json()).toEqual({id:'req-1',title:'existing'});
  });

  it('V11 projects actual materialization and preserves strict named scope and private-field redaction',async()=>{
    const admin=sessionCookie('admin',1),member=sessionCookie('bob',2,{kind:'matrix',token:'syt_bob'});
    const c=materializationFixture(),parts=['solo-dev','projects',c.project,'requirements',c.requirementId,'collaboration'];
    expect((await GET(req(parts.join('/'),{cookie:member,headers:sameOrigin}),ctx(...parts))).status).toBe(403);
    const raw={...c,materialization:{...c.materialization,localPath:'/private/original',receipt:{...c.materialization!.receipt!,repoPath:'/private/generated'}}};
    upstream.mockResolvedValueOnce(Response.json({enabled:true,required:true,collaboration:raw}));
    const result=await GET(req(parts.join('/'),{cookie:admin,headers:sameOrigin}),ctx(...parts));
    expect(result.status).toBe(200);const parsed=await result.json();expect(parsed.collaboration.materialization.receipt.headSha).toBe(c.toolEvidence!.git.headSha);expect(parsed.collaboration.toolEvidence.patch.source).toBe('model_selected_trusted_recipe');expect(JSON.stringify(parsed)).not.toContain('/private/');
    upstream.mockResolvedValueOnce(Response.json({enabled:true,required:true,collaboration:{...c,materialization:{...c.materialization,receipt:{...c.materialization!.receipt!,testsPerformed:true}}}}));
    expect((await GET(req(parts.join('/'),{cookie:admin,headers:sameOrigin}),ctx(...parts))).status).toBe(502);
  });

  it('exposes V9 operational audit only with scoped admin GET, never raw provider internals or writes',async()=>{
    const admin=sessionCookie('admin',1),member=sessionCookie('bob',2,{kind:'matrix',token:'syt_bob'});
    const parts=['solo-dev','projects','pytimeparse-pilot','requirements','req-1','collaboration','audit-export'];
    expect((await GET(req(parts.join('/'),{cookie:member,headers:sameOrigin}),ctx(...parts))).status).toBe(403);
    expect((await GET(req(parts.join('/'),{headers:sameOrigin}),ctx(...parts))).status).toBe(401);
    expect((await POST(req(parts.join('/'),{method:'POST',cookie:admin,headers:sameOrigin,body:'{}'}),ctx(...parts))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
    const c=makeOrchestrationFixture('needs_review');const audit={schema:'agentteams.solodev.collaboration-audit.v1',project:c.project,requirementId:c.requirementId,policy:c.policy,collaboration:{...c,privatePrompt:'not-public',attempts:c.attempts!.map(a=>({...a,privateReasoning:'not-public'}))},delivery:{state:'blocked'},exportedAt:orchestrationAt,trainingPerformed:false};
    upstream.mockResolvedValueOnce(Response.json(audit));const res=await GET(req(parts.join('/'),{cookie:admin,headers:sameOrigin}),ctx(...parts));expect(res.status).toBe(200);const parsed=await res.json();expect(parsed.collaboration.objective.status).toBe('needs_human');expect(JSON.stringify(parsed)).not.toContain('not-public');
    upstream.mockResolvedValueOnce(Response.json({...audit,requirementId:'other'}));expect((await GET(req(parts.join('/'),{cookie:admin,headers:sameOrigin}),ctx(...parts))).status).toBe(502);
  });

  it('scopes fixed local verification and delivery to named projects and admin requests', async () => {
    const admin=sessionCookie('admin',1), member=sessionCookie('bob',2,{kind:'matrix',token:'syt_bob'});
    for(const action of ['verify-local','deliver-local']){
      const parts=['solo-dev','projects','web','requirements','req-1',action];
      upstream.mockResolvedValueOnce(Response.json({id:'req-1'}));
      expect((await POST(req(parts.join('/'),{method:'POST',cookie:admin,headers:sameOrigin,body:'{}'}),ctx(...parts))).status).toBe(200);
      expect((await POST(req(parts.join('/'),{method:'POST',cookie:member,headers:sameOrigin,body:'{}'}),ctx(...parts))).status).toBe(403);
      const root=['solo-dev','requirements','req-1',action];
      expect((await POST(req(root.join('/'),{method:'POST',cookie:admin,headers:sameOrigin,body:'{}'}),ctx(...root))).status).toBe(404);
    }
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('whitelists solo-dev runtime config read/write for admins only', async () => {
    const admin = sessionCookie('admin', 1);
    const member = sessionCookie('bob', 2, { kind: 'matrix', token: 'syt_bob' });
    for (const method of ['GET', 'PUT'] as const) {
      upstream.mockResolvedValueOnce(Response.json({ config: {}, effective: {} }));
      const handler = method === 'GET' ? GET : PUT;
      const res = await handler(
        req('solo-dev/config', {
          method,
          cookie: admin,
          headers: sameOrigin,
          ...(method === 'PUT' ? { body: '{"execLayer":"embedded"}' } : {}),
        }),
        ctx('solo-dev', 'config'),
      );
      expect(res.status).toBe(200);
      expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/solo-dev/config');
      expect(upstream.mock.calls.at(-1)?.[1].method).toBe(method);
      expect(upstream.mock.calls.at(-1)?.[1].headers.Authorization).toBe('Bearer sa-token');
    }
    for (const method of ['GET', 'PUT'] as const) {
      const handler = method === 'GET' ? GET : PUT;
      const res = await handler(
        req('solo-dev/config', {
          method,
          cookie: member,
          headers: sameOrigin,
          ...(method === 'PUT' ? { body: '{}' } : {}),
        }),
        ctx('solo-dev', 'config'),
      );
      expect(res.status).toBe(403);
    }
    expect(
      (
        await GET(
          req('solo-dev/config/extra', { cookie: admin, headers: sameOrigin }),
          ctx('solo-dev', 'config', 'extra'),
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await PUT(
          req('solo-dev/projects/web/config', { method: 'PUT', cookie: admin, headers: sameOrigin, body: '{}' }),
          ctx('solo-dev', 'projects', 'web', 'config'),
        )
      ).status,
    ).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});

describe('durable SoloDev run proxy contract', () => {
  it('preserves default and named project paths, 202 admission/200 replay and idempotency only on submission', async () => {
    const cookie = sessionCookie('admin', 1, { kind: 'matrix', token: 'admin-fixture' });
    const accepted = { run: { id: 'run-1', status: 'queued' } };
    for (const prefix of [['solo-dev'], ['solo-dev', 'projects', 'web']]) {
      const parts = [...prefix, 'requirements', 'req-1', 'runs'];
      for (const status of [202, 200]) {
        upstream.mockResolvedValueOnce(Response.json(accepted, { status }));
        const response = await POST(req(parts.join('/'), { method: 'POST', cookie, headers: { ...sameOrigin, 'Idempotency-Key': 'intent:one', 'x-client-extra': 'drop' } }), ctx(...parts));
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual(accepted);
        expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/' + parts.join('/'));
        expect(upstream.mock.calls.at(-1)?.[1].headers).toEqual({
          'Content-Type': 'application/json', Authorization: 'Bearer admin-fixture', 'Idempotency-Key': 'intent:one',
        });
      }
      for (const [method, suffix] of [['GET', []], ['GET', ['run-1']], ['POST', ['run-1', 'cancel']]] as const) {
        upstream.mockResolvedValueOnce(Response.json(accepted));
        const route = [...parts, ...suffix];
        const handler = method === 'GET' ? GET : POST;
        const response = await handler(req(route.join('/'), { method, cookie, headers: { ...sameOrigin, 'Idempotency-Key': 'must-not-forward' } }), ctx(...route));
        expect(response.status).toBe(200);
        expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/' + route.join('/'));
        expect(upstream.mock.calls.at(-1)?.[1].headers).not.toHaveProperty('Idempotency-Key');
      }
    }
  });

  it('denies anonymous, members, malformed keys and unapproved subroutes without upstream calls', async () => {
    const route = ['solo-dev', 'requirements', 'req-1', 'runs'];
    expect((await POST(req(route.join('/'), { method: 'POST', headers: { ...sameOrigin, 'Idempotency-Key': 'valid' } }), ctx(...route))).status).toBe(401);
    const member = sessionCookie('bob', 2, { kind: 'matrix', token: 'member-fixture' });
    expect((await GET(req(route.join('/'), { cookie: member, headers: sameOrigin }), ctx(...route))).status).toBe(403);
    expect((await POST(req(route.join('/'), { method: 'POST', cookie: member, headers: { ...sameOrigin, 'Idempotency-Key': 'valid' } }), ctx(...route))).status).toBe(403);
    const admin = sessionCookie();
    for (const key of ['', '.invalid', 'contains space', 'x'.repeat(129)]) {
      expect((await POST(req(route.join('/'), { method: 'POST', cookie: admin, headers: { ...sameOrigin, ...(key ? { 'Idempotency-Key': key } : {}) } }), ctx(...route))).status).toBe(400);
    }
    expect((await POST(req(route.join('/') + '/run-1/retry', { method: 'POST', cookie: admin, headers: sameOrigin }), ctx(...route, 'run-1', 'retry'))).status).toBe(404);
    expect((await GET(req(route.join('/') + '/run-1/cancel', { cookie: admin, headers: sameOrigin }), ctx(...route, 'run-1', 'cancel'))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('never retries a lost upstream submission response and leaves reconciliation to the same key', async () => {
    const route = ['solo-dev', 'requirements', 'req-1', 'runs'];
    upstream.mockRejectedValueOnce(new Error('response lost'));
    const result = await POST(req(route.join('/'), { method: 'POST', cookie: sessionCookie(), headers: { ...sameOrigin, 'Idempotency-Key': 'same-intent' } }), ctx(...route));
    expect(result.status).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe('enterprise background task-center read scope', () => {
  it('forwards only exact supported filters and retains explicit default-project scope', async () => {
    const route = ['solo-dev', 'task-center'];
    const cookie = sessionCookie();
    upstream.mockResolvedValueOnce(Response.json({ runs: [], scope: 'project', storage: 'oss', globalAdmissionEnforced: false }));
    const query = 'project=&status=running&actor=matrix%3Aalice&cursor=abc_12&limit=50&unexpected=ignore';
    const result = await GET(req(route.join('/') + '?' + query, { cookie, headers: { ...sameOrigin, 'Idempotency-Key': 'not-allowed' } }), ctx(...route));
    expect(result.status).toBe(200);
    expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/solo-dev/task-center?project=&status=running&actor=matrix%3Aalice&limit=50&cursor=abc_12');
    expect(upstream.mock.calls.at(-1)?.[1].headers).not.toHaveProperty('Idempotency-Key');
  });

  it('allows no read for anonymous/member and no writes or unapproved subroutes', async () => {
    const route = ['solo-dev', 'task-center'];
    expect((await GET(req(route.join('/'), { headers: sameOrigin }), ctx(...route))).status).toBe(401);
    for (const crLevel of [2, 3]) {
      expect((await GET(req(route.join('/'), { cookie: sessionCookie('member', crLevel), headers: sameOrigin }), ctx(...route))).status).toBe(403);
    }
    const cookie = sessionCookie();
    expect((await POST(req(route.join('/'), { method: 'POST', cookie, headers: sameOrigin }), ctx(...route))).status).toBe(404);
    expect((await GET(req(route.join('/') + '/extra', { cookie, headers: sameOrigin }), ctx(...route, 'extra'))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('platform MCP governance audit proxy', () => {
  const trace='a'.repeat(32), route=['mcp','audit'];
  const day='2027-01-02';
  const item={traceId:trace,startedAt:day+'T00:00:00Z',action:'call',status:'denied',actor:'alice',role:'worker',worker:'worker-1',server:'mcp-one',reason:'tool_not_granted'};
  it('maps only precise audit filters and never forwards unknown secret metadata', async () => {
    upstream.mockResolvedValueOnce(Response.json({scope:'mcp_platform',storage:'oss',day,records:[{...item,apiKey:'secret-1',input:{token:'secret-2'},untrusted:{value:'secret-3'},reason:'upstream secret-4'}]}));
    const response=await GET(req('mcp/audit?day='+day+'&server=mcp-one&worker=worker-1&actor=alice&action=call&status=denied&limit=50&cursor=abc&authorization=bad',{cookie:sessionCookie(),headers:sameOrigin}),ctx(...route));
    expect(response.status).toBe(200);
    const text=await response.text();
    expect(text).not.toContain('secret-');
    expect(JSON.parse(text).records[0]).toMatchObject({traceId:trace,reason:'unknown',worker:'worker-1'});
    expect(upstream.mock.calls.at(-1)?.[0]).toBe('http://controller/api/v1/enterprise/mcp/audit?day='+day+'&server=mcp-one&worker=worker-1&actor=alice&action=call&status=denied&limit=50&cursor=abc');
  });
  it('fails closed for unauthorized or malformed scope, never displays raw errors', async()=>{
    expect((await GET(req('mcp/audit',{headers:sameOrigin}),ctx(...route))).status).toBe(401);
    expect((await GET(req('mcp/audit',{cookie:sessionCookie('member',2),headers:sameOrigin}),ctx(...route))).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValueOnce(Response.json({scope:'mcp_platform',storage:'oss',day,records:[{...item,server:'other'}]}));
    expect((await GET(req('mcp/audit?day='+day+'&server=mcp-one',{cookie:sessionCookie(),headers:sameOrigin}),ctx(...route))).status).toBe(502);
    upstream.mockResolvedValueOnce(Response.json({error:'secret-upstream-error'},{status:503}));
    const response=await GET(req('mcp/audit?day='+day,{cookie:sessionCookie(),headers:sameOrigin}),ctx(...route));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('secret-upstream-error');
    expect((await POST(req('mcp/audit',{cookie:sessionCookie(),method:'POST',headers:sameOrigin}),ctx(...route))).status).toBe(404);
  });
  it('preserves only validated trace receipt headers for existing policy writes', async()=>{
    upstream.mockResolvedValueOnce(Response.json({ok:true},{headers:{'X-AgentTeams-Trace-ID':trace,'X-AgentTeams-Audit-Status':'pending','X-Raw-Token':'secret-1'}}));
    const path=['mcp','mcp-one','worker-1'];
    const result=await PUT(req(path.join('/'),{cookie:sessionCookie(),method:'PUT',headers:sameOrigin,body:'{"revision":"rev1","tools":[]}'}),ctx(...path));
    expect(result.status).toBe(200);
    expect(result.headers.get('X-AgentTeams-Trace-ID')).toBe(trace);
    expect(result.headers.get('X-AgentTeams-Audit-Status')).toBe('pending');
    expect(result.headers.has('X-Raw-Token')).toBe(false);
  });
});

describe('V10 shared task admission and cancellation proxy',()=>{
 it('forwards only capacity project including default and validates PG/OSS claims',async()=>{
  const parts=['solo-dev','task-center','capacity'],cookie=sessionCookie();
  const capacity={storage:'postgresql',globalAdmissionEnforced:true,limits:{projectActive:16,globalActive:32,globalRunning:4,actorActive:8},global:{active:4,running:2},actor:{active:1},project:{active:2,running:1},asOf:orchestrationAt};
  expect((await GET(req(parts.join('/'),{cookie:sessionCookie('member',2),headers:sameOrigin}),ctx(...parts))).status).toBe(403);expect((await POST(req(parts.join('/'),{method:'POST',cookie,headers:sameOrigin,body:'{}'}),ctx(...parts))).status).toBe(404);expect(upstream).not.toHaveBeenCalled();
  upstream.mockResolvedValueOnce(Response.json({...capacity,secret:'do-not-forward'}));const good=await GET(req(parts.join('/')+'?project=&actor=forged',{cookie,headers:sameOrigin}),ctx(...parts));expect(good.status).toBe(200);expect(JSON.stringify(await good.json())).not.toContain('do-not-forward');expect(upstream.mock.calls.at(-1)?.[0]).toContain('task-center/capacity?project=');expect(upstream.mock.calls.at(-1)?.[0]).not.toContain('actor');
  upstream.mockResolvedValueOnce(Response.json({...capacity,storage:'oss'}));expect((await GET(req(parts.join('/')+'?project=',{cookie,headers:sameOrigin}),ctx(...parts))).status).toBe(502);
 });
 it('allows exact collaboration cancellation only and rejects body actor override or swapped run receipt',async()=>{
  const parts=['solo-dev','projects','pytimeparse-pilot','requirements','req-1','collaboration','cancel'],cookie=sessionCookie(),c=makeOrchestrationFixture();const id=c.id;
  expect((await POST(req(parts.join('/'),{method:'POST',cookie:sessionCookie('member',2),headers:sameOrigin,body:JSON.stringify({runId:id})}),ctx(...parts))).status).toBe(403);
  expect((await GET(req(parts.join('/'),{cookie,headers:sameOrigin}),ctx(...parts))).status).toBe(404);
  expect((await POST(req(parts.join('/'),{method:'POST',cookie,headers:sameOrigin,body:JSON.stringify({runId:id,actor:'other'})}),ctx(...parts))).status).toBe(400);expect(upstream).not.toHaveBeenCalled();
  upstream.mockResolvedValueOnce(Response.json({collaboration:{...c,id:'run-'+'e'.repeat(32)}}));expect((await POST(req(parts.join('/'),{method:'POST',cookie,headers:sameOrigin,body:JSON.stringify({runId:id})}),ctx(...parts))).status).toBe(502);
  upstream.mockResolvedValueOnce(Response.json({collaboration:c}));expect((await POST(req(parts.join('/'),{method:'POST',cookie,headers:sameOrigin,body:JSON.stringify({runId:id})}),ctx(...parts))).status).toBe(200);
 });
});
