// GET /api/auth/wecom/login — same-origin start of the WeCom SSO flow.
//
// The browser never has to reach the Controller's `/api/v1` mount directly:
// this route proxies to the Controller's `/wecom/login`, follows the upstream
// redirect manually and returns the IdP authorize URL to the browser. The
// OAuth callback itself can be routed back through the same-origin
// `/api/auth/wecom/callback` route by setting the Controller's
// `AGENTTEAMS_WECOM_REDIRECT_URL` to `<dashboard-origin><basePath>/api/auth/wecom/callback`.
import { NextRequest, NextResponse } from 'next/server';
import { enterpriseUrl, sameSite, statefulWorkspace } from '@/lib/enterprise-server';

function homeFailure(request: NextRequest) {
  const base = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const target = new URL(base + '/?reason=wecom', request.url);
  return NextResponse.redirect(target, { status: 303 });
}

export async function GET(request: NextRequest) {
  if (!statefulWorkspace() || !sameSite(request)) return homeFailure(request);
  try {
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    const proto = request.headers.get('x-forwarded-proto') || request.nextUrl.protocol.replace(':', '');
    const upstream = await fetch(enterpriseUrl() + '/wecom/login', {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      headers: {
        ...(host ? { 'x-forwarded-host': host } : {}),
        ...(proto ? { 'x-forwarded-proto': proto } : {}),
      },
      signal: AbortSignal.timeout(10000),
    });
    const location = upstream.headers.get('location');
    // Production WeCom returns an absolute IdP URL. The local mock directory
    // returns a relative Controller path (/api/v1/enterprise/wecom/mock/...);
    // resolve it against the Controller origin so mock SSO works from the
    // same-origin login route too. Protocol-relative //host URLs are rejected.
    const target =
      location && /^https?:\/\//i.test(location)
        ? location
        : location && location.startsWith('/') && !location.startsWith('//')
          ? new URL(location, enterpriseUrl()).toString()
          : null;
    if (upstream.status >= 300 && upstream.status < 400 && target) {
      const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      for (const cookie of upstream.headers.getSetCookie()) headers.append('set-cookie', cookie);
      headers.set('Location', target);
      return new NextResponse(null, { status: 303, headers });
    }
    return homeFailure(request);
  } catch {
    return homeFailure(request);
  }
}
