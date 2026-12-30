import type { NextRequest } from 'next/server';
import { getSessionFromRequest, type DashboardSession } from './dashboard-session';
import { isStatelessAuthMode } from './static-mode';
import { getDefaultControllerUrl } from '@/app/api/agentteams/proxy-helper';

export const enterpriseUrl = () => getDefaultControllerUrl().replace(/\/$/, '') + '/api/v1/enterprise';

export function statefulWorkspace() {
  return (
    process.env.NEXT_PUBLIC_BASE_PATH === '/dashboard' &&
    !isStatelessAuthMode() &&
    process.env.AGENTTEAMS_AUTH_DISABLED !== 'true'
  );
}

export function wecomToken(session: DashboardSession | null) {
  return session?.credential.kind === 'matrix' && session.credential.wecomUserId
    ? session.credential.token
    : null;
}

// Both lookups must agree. Never combine a server-side bearer and a user-supplied URL.
export function wecomMatrix(request: NextRequest) {
  if (request.headers.get('authorization') !== 'Bearer dashboard-wecom') return null;
  const token = wecomToken(getSessionFromRequest(request));
  if (
    !token ||
    request.nextUrl.searchParams.get('homeserver') !== 'https://wecom.invalid' ||
    !sameSite(request)
  )
    throw new Error('企业微信登录已失效，请重新登录');
  return { token, url: enterpriseUrl() + '/matrix' };
}

export function sameSite(request: Request) {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false;
  }
}

export async function endWecomSession(session: DashboardSession) {
  const token = wecomToken(session);
  if (!token) return true;
  try {
    const result = await fetch(enterpriseUrl() + '/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    return result.ok || result.status === 401;
  } catch {
    return false;
  }
}
