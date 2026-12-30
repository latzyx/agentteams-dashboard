import { enterpriseUrl, statefulWorkspace } from '@/lib/enterprise-server';

export async function GET() {
  if (statefulWorkspace()) {
    try {
      const res = await fetch(enterpriseUrl() + '/options', {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.wecom === 'boolean') return Response.json({ enabled: true, wecom: data.wecom });
      }
    } catch {
      /* Older or unavailable controllers keep the standard login. */
    }
  }
  return Response.json({ enabled: false, wecom: false });
}
