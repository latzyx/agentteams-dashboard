import { resourceBearer, resourceIdentity } from './lib/mobile-resources';
import { getDefaultControllerUrl } from './app/api/agentteams/proxy-helper';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  getSessionFromRequest,
  isWecomCredential,
  wecomCredentialToken,
} from './lib/dashboard-session';
import { isStatelessAuthMode, statelessDegradedResponse } from './lib/static-mode';
import { resolveStaticIdentity } from './lib/static-identity';
import {
  cacheWecomIdentity,
  getCachedWecomIdentity,
  invalidateWecomIdentity,
  type WecomHumanIdentity,
} from './lib/wecom-identity-cache';

// Force Node.js runtime because api-auth.ts imports higress/proxy-helper which
// uses AbortController/timeout patterns that are safer under Node runtime.
export const runtime = 'nodejs';

// Public endpoints that do NOT require a Higress browser session.
// Only genuinely public endpoints (health checks, setup bootstrap) belong here.
// setup/status used to be listed here, but it proxies the controller's setup
// state with the server-side SA token attached — an unauthenticated caller
// could abuse ?controllerUrl= to make the dashboard relay that credential to
// an arbitrary internal host:port (SEC-06). The page only calls it from the
// authenticated branch (page.tsx), so it now sits behind the normal gate.
const PUBLIC_PATHS = [
  '/api/agentteams/setup/ensure-ai',
  // F1 backend setup: the pre-login first-launch flow must be reachable
  // before any session exists. Writes are token-gated (pre-login one-shot)
  // or level-3 session-gated (post-login) inside the route itself.
  '/api/agentteams/setup/backends',
  // F7: the mode probe must be reachable pre-login so the client can pick
  // the right login flow (discloses no secrets — only the deployment shape).
  '/api/agentteams/mode',
  // Pre-login connectivity probe: client-auth-fetch polls this to check the
  // data plane is up. It discloses nothing beyond reachability, and a 401
  // here is indistinguishable to the client from a real auth failure, so
  // it stays public (matches both /healthz and /healthz/ via startsWith).
  '/api/agentteams/healthz',
];

// Route families whose handlers proxy to the Controller with the session's
// own credential. The Controller re-authenticates and re-validates the Human
// CR on each request, so middleware skips its duplicate `/api/v1/me` check.
const CONTROLLER_PROXIED_PREFIXES = [
  '/api/agentteams/enterprise',
  '/api/agentteams/workers',
  '/api/agentteams/teams',
  '/api/agentteams/humans',
  '/api/agentteams/managers',
  '/api/agentteams/tasks',
  '/api/agentteams/coding-runs',
  '/api/agentteams/collaboration-files',
  '/api/agentteams/secure-inputs',
  '/api/agentteams/gateway',
  '/api/agentteams/members',
  '/api/agentteams/model-access-tables',
  '/api/agentteams/mcp-catalog',
  '/api/agentteams/assistant',
  '/api/agentteams/chat',
  '/api/agentteams/navigation',
  '/api/agentteams/native-models',
  '/api/agentteams/native-status',
  '/api/agentteams/models/probe-policy',
  '/api/agentteams/models/voice-navigation',
  '/api/agentteams/files',
  '/api/agentteams/millforge',
  '/api/agentteams/runtimes',
  '/api/agentteams/admin',
  '/api/agentteams/observability',
  '/api/agentteams/status',
  '/api/agentteams/version',
  '/api/agentteams/cluster-status',
  '/api/agentteams/monitoring',
  '/api/agentteams/traces',
];

export function isControllerProxiedPath(pathname: string): boolean {
  return CONTROLLER_PROXIED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix + '/'),
  );
}

const USER_NAME_HEADER = 'x-agentteams-user';
const USER_LEVEL_HEADER = 'x-agentteams-user-level';

function withUserHeaders(request: NextRequest, user: { name: string; level: number } | null): Headers {
  const headers = new Headers(request.headers);
  if (user) {
    headers.set(USER_NAME_HEADER, user.name);
    headers.set(USER_LEVEL_HEADER, String(user.level));
  } else {
    headers.delete(USER_NAME_HEADER);
    headers.delete(USER_LEVEL_HEADER);
  }
  return headers;
}

// Backward compatibility for embedded mode: old /dashboard/ URLs redirect to root
// because the dashboard is now served at "/" when NEXT_PUBLIC_BASE_PATH is empty.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Legacy redirect
  if (!process.env.NEXT_PUBLIC_BASE_PATH && (pathname === '/dashboard' || pathname.startsWith('/dashboard/'))) {
    const target = pathname.replace(/^\/dashboard/, '') || '/';
    const url = request.nextUrl.clone();
    url.pathname = target;
    return NextResponse.redirect(url);
  }

  // CORS preflight requests never carry credentials — let them through so
  // browsers can complete the OPTIONS handshake.
  if (request.method === 'OPTIONS') {
    return NextResponse.next();
  }

  // API auth gate: protect ALL /api/agentteams/* routes.
  // Identity = the dashboard session cookie (at_dash_sess), created by the
  // dual-track login (M19): L1 = Higress Console admin (SA credential,
  // dashboard level 3) or L2 = Matrix login (own Matrix token, level 2).
  // The Controller credential (SA or Matrix token) never leaves the server —
  // see proxy-helper: "NEVER trust browser-supplied Authorization header".
  if (pathname.startsWith('/api/agentteams/')) {
    const isPublicPath = PUBLIC_PATHS.some((p) => pathname.startsWith(p));
    if (isPublicPath) {
      return NextResponse.next();
    }

    // Escape hatch for environments without a Higress Console in front of
    // the dashboard (local dev, hosted previews): there is no browser
    // session to validate, so the gate would 401 every request including
    // data reads. Production deployments leave this unset to keep the gate.
    // Read per-request (not module-level) so env changes apply on reload.
    // A synthetic identity is injected so server-side RBAC evaluation and
    // audit read/write attribution keep working (the audit routes reject
    // identity-less requests, which would permanently break the audit
    // viewer in local mode). Defaults to platform-admin level 3 — local
    // mode is a single-user trusted environment — and can be overridden.
    if (process.env.AGENTTEAMS_AUTH_DISABLED === 'true') {
      const localUser = {
        name: process.env.AGENTTEAMS_LOCAL_USER ?? 'local-admin',
        level: Number(process.env.AGENTTEAMS_LOCAL_USER_LEVEL ?? 3),
      };
      const headers = withUserHeaders(request, {
        name: localUser.name,
        level: Number.isFinite(localUser.level) ? localUser.level : 3,
      });
      const res = NextResponse.next({ request: { headers } });
      res.headers.set('x-agentteams-auth-mode', 'disabled');
      return res;
    }

    // ── F7 stateless mode: the browser bearer token IS the credential ──
    // No server session. Identity is derived per token (cached) from the
    // controller + homeserver; any client-claimed identity headers are
    // overwritten by withUserHeaders (anti-forgery — the token, not the
    // header, is the credential, and the Controller re-authenticates every
    // data call natively).
    if (isStatelessAuthMode()) {
      // Route families that need server-side credentials degrade with an
      // actionable 501 instead of an opaque upstream failure.
      const degraded = statelessDegradedResponse(pathname);
      if (degraded) return degraded;

      const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')?.trim();
      if (!bearer) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const result = await resolveStaticIdentity(request);
      if (result === null) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      if (result.ok === 'unreachable') {
        return NextResponse.json(
          { error: '无法解析身份（后端不可达）', detail: result.detail },
          { status: 503 },
        );
      }
      if (result.ok === 'invalid') {
        return NextResponse.json(
          { error: '凭据无效或已失效，请重新登录', detail: result.detail },
          { status: 401 },
        );
      }
      const headers = withUserHeaders(request, { name: result.identity.name, level: result.identity.level });
      const res = NextResponse.next({ request: { headers } });
      res.headers.set('x-agentteams-auth-mode', 'stateless');
      return res;
    }

    const session = getSessionFromRequest(request);
    if (!session) {
      // External OpenAI-compatible endpoint invocation: the Endpoint key is
      // the credential, no Dashboard session cookie is involved. The route
      // handler validates the key/path and forwards only that bearer.
      if (
        request.method === 'POST' &&
        /^\/api\/agentteams\/enterprise\/endpoints\/[a-z0-9-]+\/v1\/chat\/completions$/.test(pathname) &&
        /^Bearer atk_[A-Za-z0-9_-]+$/.test(request.headers.get('authorization') ?? '')
      ) {
        return NextResponse.next({ request: { headers: withUserHeaders(request, null) } });
      }
      const bearer = resourceBearer(request);
      if (bearer) {
        try {
          const identity = await resourceIdentity(getDefaultControllerUrl(), bearer);
          if (identity) return NextResponse.next({ request: { headers: withUserHeaders(request, identity) } });
        } catch {
          return NextResponse.json({ error: '身份服务暂不可用' }, { status: 503 });
        }
      }
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    // Enterprise (WeCom) sessions:
    // - Controller-proxied routes forward the session's `ates_` token; the
    //   Controller re-authenticates and re-validates the Human binding on
    //   every call, so middleware must NOT add a duplicate `/api/v1/me` round
    //   trip there.
    // - Dashboard-local routes (audit, speech, storage, ...) have no
    //   Controller enforcement, so validate `/api/v1/me` with a short TTL
    //   cache (10s). 401/403 evicts immediately; transient failures fail
    //   closed with 503 rather than serving stale authorization.
    if (isWecomCredential(session.credential)) {
      const token = wecomCredentialToken(session.credential);
      if (!token) return NextResponse.json({ error: '企业会话无效' }, { status: 401 });
      if (!isControllerProxiedPath(pathname)) {
        let human = getCachedWecomIdentity(session.sid) as WecomHumanIdentity | null;
        if (!human) {
          try {
            const res = await fetch(getDefaultControllerUrl() + '/api/v1/me', {
              headers: { Authorization: 'Bearer ' + token },
              cache: 'no-store',
              redirect: 'error',
              signal: AbortSignal.timeout(5000),
            });
            if (!res.ok) {
              if ([401, 403].includes(res.status)) invalidateWecomIdentity(session.sid);
              return NextResponse.json(
                { error: '企业会话验证失败' },
                { status: [401, 403].includes(res.status) ? 401 : 503 },
              );
            }
            const payload = (await res.json()) as WecomHumanIdentity;
            if (
              payload.name !== session.user ||
              ![1, 2, 3].includes(payload.permissionLevel) ||
              typeof payload.name !== 'string'
            ) {
              invalidateWecomIdentity(session.sid);
              return NextResponse.json({ error: '请重新登录' }, { status: 401 });
            }
            human = payload;
            cacheWecomIdentity(session.sid, human);
          } catch {
            return NextResponse.json({ error: '暂时无法验证企业会话' }, { status: 503 });
          }
        }
        session.level = human.permissionLevel === 1 ? 3 : human.permissionLevel === 2 ? 2 : 1;
        session.crLevel = human.permissionLevel;
        session.teams = human.accessibleTeams ?? [];
      }
    }

    // Forward the resolved identity downstream so route handlers (and the
    // Controller proxy) can apply server-side RBAC + audit attribution.
    // `level` is already the dashboard rbac-engine level (E5 mapping applied
    // at session creation: CRD 1→3, 2→2, 3→1).
    return NextResponse.next({
      request: { headers: withUserHeaders(request, { name: session.user, level: session.level }) },
    });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/dashboard', '/dashboard/:path*', '/api/agentteams/:path*'],
};
