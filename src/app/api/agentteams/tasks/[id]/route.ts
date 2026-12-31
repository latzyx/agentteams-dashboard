import { NextRequest } from 'next/server';
import { getControllerUrl, proxyToAgentTeams } from '../../proxy-helper';

export const dynamic = 'force-dynamic';

// GET /api/agentteams/tasks/{id}?team=
// Proxies the Controller's task resource view (GET /api/v1/tasks/{id}),
// including the optional usage / quotaPaused fields used by the quota UI.
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const team = request.nextUrl.searchParams.get('team');
  const path = `/api/v1/tasks/${encodeURIComponent(id)}${team ? `?team=${encodeURIComponent(team)}` : ''}`;
  return proxyToAgentTeams(request, getControllerUrl(request), path, { forwardBody: false });
}
