// GET /api/auth/wecom/callback — same-origin OAuth callback relay.
//
// Forwards `code`/`state` to the Controller's `/wecom/callback`, then relays
// the `__Host-at-wecom-ticket` cookie and redirect (normally to the
// Dashboard's `/api/auth/wecom` exchange route) back to the browser. This lets
// a standalone Dashboard complete SSO without registering an `/api/v1` route
// at the gateway, provided the Controller is configured with
// `AGENTTEAMS_WECOM_REDIRECT_URL=<dashboard-origin><basePath>/api/auth/wecom/callback`.
import { NextRequest, NextResponse } from 'next/server';
import { enterpriseUrl, statefulWorkspace } from '@/lib/enterprise-server';

function homeFailure(request: NextRequest) {
  const base = process.env.NEXT_PUBLIC_BASE_PATH || '';
  return NextResponse.redirect(new URL(base + '/?reason=wecom', request.url), { status: 303 });
}

export async function GET(request: NextRequest) {
  // Top-level navigation from the IdP carries Sec-Fetch-Site: cross-site;
  // the one-time OAuth state is validated by the Controller callback.
  if (!statefulWorkspace()) return homeFailure(request);
  const code = request.nextUrl.searchParams.get('code') ?? '';
  const state = request.nextUrl.searchParams.get('state') ?? '';
  if (!code || !state) return homeFailure(request);
  try {
    const query = new URLSearchParams({ code, state }).toString();
    const upstream = await fetch(enterpriseUrl() + '/wecom/callback?' + query, {
      method: 'GET',
      redirect: 'manual',
      cache: 'no-store',
      headers: { Accept: 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(15000),
    });
    const headers = new Headers({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    for (const cookie of upstream.headers.getSetCookie()) headers.append('set-cookie', cookie);
    const location = upstream.headers.get('location');
    if (location) headers.set('Location', location);
    return new NextResponse(null, { status: upstream.status >= 300 && upstream.status < 400 ? 303 : 502, headers });
  } catch {
    return homeFailure(request);
  }
}
