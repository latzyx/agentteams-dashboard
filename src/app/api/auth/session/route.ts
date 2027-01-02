// GET /api/auth/session - Resolve the browser's dashboard session (M19).
//
// The dashboard session cookie (at_dash_sess) is created by the dual-track
// login. `username` is the Human CR name (never a Higress consumer name —
// the old /v1/consumers probe reported the first consumer, which is why the
// UI used to show "manager" for everyone). `level` is the dashboard
// rbac-engine level (3 Admin / 2 Operator / 1 Observer) used by the UI
// level gate; the security boundary remains server-side (middleware +
// Controller A2).
import { NextRequest, NextResponse } from 'next/server';
import { validateHigressCookieString, validateHigressSession } from '@/lib/api-auth';
import {
  getSessionFromRequest,
  destroySession,
  isWecomCredential,
  wecomMatrixUserId,
} from '@/lib/dashboard-session';
import { isStatelessAuthMode } from '@/lib/static-mode';
import { resolveStaticIdentity } from '@/lib/static-identity';
import { getDefaultControllerUrl } from '../../agentteams/proxy-helper';
import { invalidateWecomIdentity } from '@/lib/wecom-identity-cache';

export async function GET(request: NextRequest) {
  // F7 stateless mode: no server session — resolve the identity from the
  // bearer token the client sent (the same resolver the middleware uses,
  // so the UI and the data plane agree). `reason` distinguishes "no
  // credential yet" (show the login page) from "backend unreachable"
  // (show a retryable error — the stored token may still be valid).
  if (isStatelessAuthMode()) {
    const result = await resolveStaticIdentity(request, { fresh: true });
    if (result === null) {
      return NextResponse.json({ authenticated: false, reason: 'no-credential' }, { status: 200 });
    }
    if (result.ok === 'unreachable') {
      return NextResponse.json(
        { authenticated: false, reason: 'unreachable', detail: result.detail },
        { status: 200 },
      );
    }
    if (result.ok === 'invalid') {
      return NextResponse.json(
        { authenticated: false, reason: 'invalid', detail: result.detail },
        { status: 200 },
      );
    }
    return NextResponse.json({
      authenticated: true,
      username: result.identity.name,
      level: result.identity.level,
      teams: result.identity.teams,
      mode: 'stateless',
    }, { status: 200 });
  }

  const session = getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 200 });
  }

  if (session.credential.kind === 'matrix' || session.credential.kind === 'wecom') {
    try {
      const response = await fetch(`${getDefaultControllerUrl().replace(/\/+$/, '')}/api/v1/me`, {
        headers: { Authorization: `Bearer ${session.credential.token}` },
        signal: AbortSignal.timeout(5000), cache: 'no-store', redirect: 'error',
      });
      if (response.status === 401 || response.status === 403) {
        invalidateWecomIdentity(session.sid);
        destroySession(session.sid);
        return NextResponse.json({ authenticated: false }, { status: 200 });
      }
      if (!response.ok) {
        invalidateWecomIdentity(session.sid);
        return NextResponse.json({ error: 'Controller identity lookup failed' }, { status: 503 });
      }
      const human = await response.json() as { name: string; permissionLevel: number; accessibleTeams?: string[] };
      if (!human || human.name !== session.user || ![1, 2, 3].includes(human.permissionLevel)) {
        invalidateWecomIdentity(session.sid);
        destroySession(session.sid);
        return NextResponse.json({ authenticated: false }, { status: 200 });
      }
      invalidateWecomIdentity(session.sid);
      session.level = human.permissionLevel === 1 ? 3 : human.permissionLevel === 2 ? 2 : 1;
      session.crLevel = human.permissionLevel;
      session.teams = human.accessibleTeams ?? [];
      session.user = human.name;
      const wecom = isWecomCredential(session.credential);
      return NextResponse.json({
        authenticated: true,
        username: session.user,
        level: session.level,
        mode: wecom ? 'wecom' : 'matrix',
        higressSession: false,
        ...(wecom ? { wecomUserId: wecomMatrixUserId(session.credential) } : {}),
      });
    } catch {
      invalidateWecomIdentity(session.sid);
      return NextResponse.json({ error: 'Controller identity lookup failed' }, { status: 503 });
    }
  }

  // Non-Human administration sessions also lose access on definitive
  // credential rejection. The Controller token probe uses the same contract as
  // the login track; console SA sessions use only their login-bound cookie.
  const invalidate = () => {
    invalidateWecomIdentity(session.sid);
    destroySession(session.sid);
    return NextResponse.json({ authenticated: false });
  };
  if (session.credential.kind === 'controller-token') {
    try {
      const result = await fetch(getDefaultControllerUrl().replace(/\/+$/, '') + '/api/v1/humans?limit=1', {
        headers: { Authorization: 'Bearer ' + session.credential.token },
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
      });
      if ([401, 403].includes(result.status)) return invalidate();
      if (!result.ok) return NextResponse.json({ error: 'Controller identity lookup failed' }, { status: 503 });
    } catch {
      invalidateWecomIdentity(session.sid);
      return NextResponse.json({ error: 'Controller identity lookup failed' }, { status: 503 });
    }
  }
  if (session.credential.kind === 'sa') {
    if (!session.consoleCookie) return invalidate();
    try {
      const result = await validateHigressCookieString(session.consoleCookie, { fresh: true, strict: true });
      if (!result.valid) return invalidate();
      return NextResponse.json({ authenticated: true, username: session.user, level: session.level, mode: 'higress', higressSession: true });
    } catch {
      return NextResponse.json({ error: 'Console identity lookup failed' }, { status: 503 });
    }
  }

  // 12.15（装验反馈：luo 登录后模型页仍打 /api/higress/* 拿 401）：
  // 浏览器是否持有有效 Higress Console 会话——网关管理面的真实门控。
  // 客户端此前误用 dashboard 会话判定 canManage（登录≠Console 会话）。
  let higressSession = false;
  try {
    higressSession = (await validateHigressSession(request)).valid;
    if (!higressSession) {
      // 12.16: server-bound Console session (L1 + admin verification).
      const bound = getSessionFromRequest(request);
      if (bound?.consoleCookie) {
        higressSession = (await validateHigressCookieString(bound.consoleCookie)).valid;
      }
    }
  } catch {
    higressSession = false;
  }

  return NextResponse.json({
    authenticated: true,
    username: session.user,
    level: session.level,
    mode: 'controller-token',
    higressSession,
  }, { status: 200 });
}
