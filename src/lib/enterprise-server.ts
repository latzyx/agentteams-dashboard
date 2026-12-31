import type { NextRequest } from 'next/server';
import {
  getSessionFromRequest,
  isWecomCredential,
  wecomCredentialToken,
  type DashboardSession,
} from './dashboard-session';
import { isStatelessAuthMode } from './static-mode';
import { getDefaultControllerUrl } from '@/app/api/agentteams/proxy-helper';

export const controllerApiUrl = () => getDefaultControllerUrl().replace(/\/$/, '') + '/api/v1';
export const enterpriseUrl = () => controllerApiUrl() + '/enterprise';

/**
 * Enterprise workspace availability.
 *
 * No longer tied to `NEXT_PUBLIC_BASE_PATH === '/dashboard'`: deployments at
 * the root path (`NEXT_PUBLIC_BASE_PATH` unset/empty) support the same
 * stateful enterprise surface. Operators can still disable the extensions
 * explicitly with `AGENTTEAMS_ENTERPRISE_ENABLED=false`.
 */
export function statefulWorkspace() {
  const flag = process.env.AGENTTEAMS_ENTERPRISE_ENABLED;
  return (
    flag !== 'false' &&
    flag !== '0' &&
    !isStatelessAuthMode() &&
    process.env.AGENTTEAMS_AUTH_DISABLED !== 'true'
  );
}

export function wecomToken(session: DashboardSession | null) {
  return session ? wecomCredentialToken(session.credential) : null;
}

/**
 * Resolve a WeCom Matrix access route from the server-side session.
 *
 * The credential comes from the HttpOnly Dashboard session cookie; legacy
 * `Bearer dashboard-wecom` + `https://wecom.invalid` sentinels are no longer
 * required (or trusted). Same-origin is still enforced because the request
 * rides on the session cookie.
 */
export function wecomMatrix(request: NextRequest) {
  const session = getSessionFromRequest(request);
  if (!session || !isWecomCredential(session.credential)) return null;
  const token = wecomCredentialToken(session.credential);
  if (!token || !sameSite(request)) throw new Error('企业微信登录已失效，请重新登录');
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
