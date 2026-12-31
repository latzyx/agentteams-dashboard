// POST /api/auth/logout - Clear the dashboard session (M19).
//
// Destroys the server-side session record and clears the dashboard session
// cookie, so a stolen cookie value cannot be replayed after logout (the
// signed cookie alone stays valid for its Max-Age otherwise). Also clears
// the Higress Console cookie (_hi_sess) when present, so a full logout
// leaves no stale credentials in the browser.
import { NextResponse } from 'next/server';
import { endWecomSession } from '@/lib/enterprise-server';
import {
  clearSessionCookieHeader,
  destroySession,
  getSessionFromRequest,
  isWecomCredential,
  parseCookies,
} from '@/lib/dashboard-session';
import { invalidateWecomIdentity } from '@/lib/wecom-identity-cache';

const HIGRESS_SESSION_COOKIE = '_hi_sess';

export async function POST(request: Request) {
  const session = getSessionFromRequest(request);
  let revoked = true;
  if (session) {
    destroySession(session.sid);
    invalidateWecomIdentity(session.sid);
    if (isWecomCredential(session.credential)) {
      revoked = await endWecomSession(session);
    }
  }

  const headers = new Headers();
  headers.set('content-type', 'application/json');
  headers.set('cache-control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  headers.append('set-cookie', clearSessionCookieHeader());

  const cookies = parseCookies(request.headers.get('cookie'));
  if (cookies[HIGRESS_SESSION_COOKIE]) {
    headers.append('set-cookie', `${HIGRESS_SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0`);
  }

  if (!revoked) return NextResponse.json({ error: '已退出工作区，企业会话撤销失败，请联系管理员' }, {status: 502, headers});
  return new NextResponse(JSON.stringify({ success: true }), { status: 200, headers });
}
