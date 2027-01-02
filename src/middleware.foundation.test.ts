// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { middleware,isControllerProxiedPath } from './middleware';
import { POST as auditWrite } from './app/api/agentteams/audit/route';
import { createSession, __resetSessionStoreForTests, SESSION_COOKIE_NAME, type ControllerCredential } from '@/lib/dashboard-session';
import { __resetWecomIdentityCacheForTests } from '@/lib/wecom-identity-cache';
import { listAuditEvents, setAuditLogPathForTests } from '@/lib/audit-log';
import { validateHigressCookieString } from '@/lib/api-auth';

vi.mock('@/lib/api-auth', () => ({ validateHigressCookieString: vi.fn() }));
const controller = 'http://controller.fixture';
const localUrl = 'https://dashboard.fixture/api/agentteams/audit';
let sandbox: string;
const body = JSON.stringify({ actor: 'spoofed', entity_type: 'system', entity_name: 'fixture', action: 'integration-proof' });

function loginCookie(credential: ControllerCredential, crLevel = 1) {
  const cookieValue = createSession({
    user: 'verified-user', credential, crLevel,
    ...(credential.kind === 'sa' ? { consoleCookie: '_hi_sess=fixture' } : {}),
  }).cookieValue;
  return SESSION_COOKIE_NAME + '=' + cookieValue;
}

// Exercise the real middleware on an HTTP-shaped request, then reconstruct
// the headers Next's middleware transport sends to its actual route handler.
async function throughMiddleware(cookie: string, authorization?: string) {
  const input = new NextRequest(localUrl, {
    method: 'POST',
    headers: { cookie, ...(authorization ? { authorization } : {}), 'content-type': 'application/json', 'x-agentteams-user': 'spoofed', 'x-agentteams-user-level': '3' },
    body,
  });
  const passed = await middleware(input);
  if (passed.status !== 200 || !passed.headers.get('x-middleware-next')) return passed;
  const headers = new Headers(input.headers);
  for (const field of ['x-agentteams-user', 'x-agentteams-user-level']) {
    const trusted = passed.headers.get('x-middleware-request-' + field);
    if (!trusted) headers.delete(field);
    else headers.set(field, trusted);
  }
  return auditWrite(new NextRequest(localUrl, { method: 'POST', headers, body }));
}

beforeEach(async () => {
  vi.stubEnv('DASHBOARD_SESSION_SECRET', 'a'.repeat(64));
  vi.stubEnv('AGENTTEAMS_API_URL', controller);
  vi.stubEnv('DASHBOARD_STATELESS', '0');
  vi.stubEnv('AGENTTEAMS_AUTH_DISABLED', 'false');
  __resetSessionStoreForTests();
  __resetWecomIdentityCacheForTests();
  sandbox = await mkdtemp(path.join(tmpdir(), 'agentteams-foundation-'));
  setAuditLogPathForTests(path.join(sandbox, 'audit.jsonl'));
});

afterEach(async () => {
  __resetSessionStoreForTests();
  __resetWecomIdentityCacheForTests();
  delete process.env.AGENTTEAMS_AUDIT_LOG_PATH;
  await rm(sandbox, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('Dashboard middleware → local audit authorization contract', () => {
  const credentials: Array<[string, ControllerCredential]> = [
    ['Matrix', { kind: 'matrix', token: 'matrix-fixture' }],
    ['WeCom', { kind: 'wecom', token: 'wecom-fixture', matrixUserId: '@fixture:server' }],
    ['Controller token', { kind: 'controller-token', token: 'controller-fixture' }],
    ['Console SA', { kind: 'sa' }],
  ];
  for (const [label, credential] of credentials) {
    it('attributes authenticated ' + label + ' requests to the verified identity, not browser spoofing', async () => {
      const fetchMock = vi.fn(async () => Response.json({ name: 'verified-user', permissionLevel: 1 }));
      vi.stubGlobal('fetch', fetchMock);
      vi.mocked(validateHigressCookieString).mockResolvedValue({ valid: true, user: null });
      expect((await throughMiddleware(loginCookie(credential))).status).toBe(200);
      expect(await listAuditEvents()).toMatchObject([{ actor: 'verified-user', actor_level: 3, action: 'integration-proof' }]);
      if (credential.kind === 'sa') {
        expect(validateHigressCookieString).toHaveBeenCalledWith('_hi_sess=fixture', { fresh: true, strict: true });
        expect(fetchMock).not.toHaveBeenCalled();
      } else {
        const target = credential.kind === 'controller-token' ? '/api/v1/humans?limit=1' : '/api/v1/me';
        expect(fetchMock).toHaveBeenCalledWith(controller + target, expect.objectContaining({
          headers: { Authorization: 'Bearer ' + credential.token },
        }));
      }
    });
  }

  it('does not reuse a cached stateless admin identity after its token is revoked', async () => {
    vi.stubEnv('DASHBOARD_STATELESS', '1');
    let revoked = false;
    const fetchMock = vi.fn(async () => revoked ? new Response(null, { status: 401 })
      : Response.json({ name: 'verified-user', permissionLevel: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const bearer = 'Bearer stateless-fixture';
    const warm = await middleware(new NextRequest('https://dashboard.fixture/api/agentteams/teams', {
      headers: { authorization: bearer },
    }));
    expect(warm.status).toBe(200);
    revoked = true;
    expect((await throughMiddleware('', bearer)).status).toBe(401);
    expect(await listAuditEvents()).toEqual([]);
  });

  it('rejects an immediately demoted Matrix admin at the real route', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ name: 'verified-user', permissionLevel: 3 })));
    expect((await throughMiddleware(loginCookie({ kind: 'matrix', token: 'matrix-fixture' }))).status).toBe(403);
    expect((await listAuditEvents()).some(event => event.action === 'integration-proof')).toBe(false);
  });

  it('rejects both unauthenticated browser requests and direct route calls lacking a middleware identity', async () => {
    expect((await throughMiddleware('')).status).toBe(401);
    expect((await auditWrite(new NextRequest(localUrl, { method: 'POST', body }))).status).toBe(403);
    expect(await listAuditEvents()).toEqual([]);
  });
});

it('recognizes Team Skill release as Controller-authorized without weakening legacy local Skill storage routes', async()=>{
  expect(isControllerProxiedPath('/api/agentteams/skill-releases')).toBe(true);
  expect(isControllerProxiedPath('/api/agentteams/skill-releases/skill-one/actions')).toBe(true);
  expect(isControllerProxiedPath('/api/agentteams/skills')).toBe(false);
  const request=new NextRequest('https://dashboard.fixture/api/agentteams/skill-releases?team=alpha',{headers:{cookie:loginCookie({kind:'matrix',token:'human-fixture'},2),'x-agentteams-user':'spoof','x-agentteams-user-level':'3'}});
  const upstream=vi.fn();vi.stubGlobal('fetch',upstream);
  const accepted=await middleware(request);
  expect(accepted.status).toBe(200);
  expect(accepted.headers.get('x-middleware-request-x-agentteams-user')).toBe('verified-user');
  expect(accepted.headers.get('x-middleware-request-x-agentteams-user-level')).toBe('2');
  expect(upstream).not.toHaveBeenCalled();
  expect((await middleware(new NextRequest('https://dashboard.fixture/api/agentteams/skill-releases?team=alpha'))).status).toBe(401);
});
