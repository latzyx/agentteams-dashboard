import { NextRequest, NextResponse } from 'next/server';
import {
  createSession,
  destroySession,
  getSessionFromRequest,
  sessionCookieHeader,
} from '@/lib/dashboard-session';
import { endWecomSession, enterpriseUrl, statefulWorkspace } from '@/lib/enterprise-server';
import { invalidateWecomIdentity } from '@/lib/wecom-identity-cache';

const ticketName = '__Host-at-wecom-ticket';

export async function GET(request: NextRequest) {
  const ticket = request.cookies.get(ticketName)?.value;
  const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  headers.append('Set-Cookie', ticketName + '=; Max-Age=0; Secure; HttpOnly; Path=/; SameSite=Lax');
  const base = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const home = (success: boolean) => {
    headers.set('Location', success ? base + '/' : base + '/?reason=wecom');
    return new NextResponse(null, { status: 303, headers });
  };
  if (!statefulWorkspace() || !ticket || !/^[\w-]{43}$/.test(ticket)) return home(false);
  try {
    const res = await fetch(enterpriseUrl() + '/wecom/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket }),
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
      cache: 'no-store',
    });
    if (!res.ok) return home(false);
    const { name, matrixUserId, token, permissionLevel, teams } = await res.json();
    if (
      typeof name !== 'string' ||
      !name ||
      typeof matrixUserId !== 'string' ||
      !matrixUserId.startsWith('@') ||
      ![1, 2, 3].includes(permissionLevel) ||
      typeof token !== 'string' ||
      !/^ates_[\w-]{43}$/.test(token)
    )
      return home(false);
    const { cookieValue } = createSession({
      user: name,
      crLevel: permissionLevel,
      teams,
      credential: { kind: 'wecom', token, matrixUserId },
    });
    const old = getSessionFromRequest(request);
    if (old) {
      destroySession(old.sid);
      invalidateWecomIdentity(old.sid);
      if (!(await endWecomSession(old))) console.warn('Failed to revoke previous WeCom session');
    }
    const value = sessionCookieHeader(cookieValue, request);
    headers.append('Set-Cookie', /; Secure/i.test(value) ? value : value + '; Secure');
    // Do not carry a prior administrator's gateway session into this identity.
    headers.append('Set-Cookie', '_hi_sess=; Path=/; Secure; HttpOnly; Max-Age=0');
    return home(true);
  } catch {
    return home(false);
  }
}
