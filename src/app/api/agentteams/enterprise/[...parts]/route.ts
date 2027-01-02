import { NextRequest } from 'next/server';
import { getSessionFromRequest } from '@/lib/dashboard-session';
import { controllerApiUrl, enterpriseUrl, sameSite, statefulWorkspace } from '@/lib/enterprise-server';
import { getAuthToken } from '../../proxy-helper';
import { validateMcpAuditPage, utcDay, type McpAuditFilter } from '@/lib/mcp-governance-api';
import { validateTaskCenterPage,validateTaskCenterCapacity,type TaskCenterFilter } from '@/lib/solo-dev-api';
import { validateCollaborationView,validateCollaborationReceipt,validateTrainingExport,validateCollaborationAuditExport } from '@/lib/solo-dev-collaboration-api';

// Fixed API surface, no request-supplied backend, token, cookies or redirect.
// Never replay a write on connection loss. Key creation returns a secret once.
// IM admin routes share the same-origin proxy and forward to /api/v1/im/*.
const channelID = '[a-z0-9][a-z0-9_-]{0,63}';
const subjectKind = '(org|Org|team|Team|human|Human|worker|Worker|endpoint|Endpoint|imchannel|IMChannel)';
const subjectName = '[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}';
const repoName = '[a-z0-9][a-z0-9._-]{0,62}';
const taskID = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}';
const shareName = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
const shareKind = '(worker|managed)';
const syncSourceID = '[a-z0-9]([a-z0-9-]{0,63}[a-z0-9])?';
// solo-dev 命名项目（docs/design/solo-dev-team.zh-CN.md §11.1）：
// ^[a-z][a-z0-9-]{2,63}$；路径式寻址 solo-dev/projects/<project>/… 与旧路由一一对应。
const soloProject = '[a-z][a-z0-9-]{2,63}';
const soloBase = 'solo-dev\/(projects\/' + soloProject + '\/)?';
const soloRuns = soloBase + 'requirements/' + taskID + '/runs';
const submitSoloRun = new RegExp('^' + soloRuns + '$');
const collaborationPath='solo-dev/projects/('+soloProject+')/requirements/('+taskID+')/';
const collaborationAction=new RegExp('^'+collaborationPath+'(collaboration|collaborations|collaboration/training-export|collaboration/learning-draft|collaboration/rating|collaboration/audit-export|collaboration/cancel)$');
const operations: Record<string, RegExp> = {
  GET: new RegExp(
    '^(me|organization|resources|sessions|autoscale|endpoints|cloud|cloud\/vpcs\/[a-zA-Z0-9_-]+\/connectivity|remote-agents|images|mcp|mcp/audit|mcp\/[a-z0-9-]+\/tools|im\/options|im\/channels|im\/channels\/' +
      channelID +
      '|im\/channels\/' +
      channelID +
      '\/health|quotas|quotas\/status|quotas\/' +
      subjectKind +
      '\/' +
      subjectName +
      '|usage|repositories|repositories\/' +
      repoName +
      '|agent-shares|agent-shares\/' +
      shareKind +
      '\/' +
      shareName +
      '|teams\/' +
      shareName +
      '\/agents|tasks\/' +
      taskID +
      '\/git\/(status|diff)|solo-dev\/config|solo-dev\/projects|' + soloBase +
      '(overview|requirements|skills|learning|workspace|binding|refine(\/' + taskID + ')?)|solo-dev\/(projects\/' + soloProject + '\/)?requirements\/' +
      taskID +
      '|' + collaborationPath + '(collaboration|collaboration/audit-export)|solo-dev/task-center(/capacity)?|' + soloRuns + '(/' + taskID + ')?' +
      '|sync-sources|sync-sources\/' +
      syncSourceID +
      '|sync-sources\/' +
      syncSourceID +
      '\/runs)$',
  ),
  POST: new RegExp(
    '^(organization\/(preview|sync)|session\/token|endpoints\/[a-z0-9-]+(\/v1\/chat\/completions)?|cloud\/vpcs|remote-agents|images|autoscale\/evaluate|im\/messages|quotas\/reconcile|repositories|agent-shares|sync-sources|sync-sources\/' +
      syncSourceID +
      '\/(sync|preview)|tasks\/' +
      taskID +
      '\/git\/(prepare|commit)|' + soloBase + '(requirements|intake|demo|binding|refine)|' + soloBase + 'refine\/' + taskID + '\/(proposal|probe|review)|solo-dev\/(projects\/' +
      soloProject +
      '\/)?requirements\/' +
      taskID +
      '/(step|run|feedback|review)|solo-dev\\/projects\\/' + soloProject + '\\/requirements\\/' + taskID + '/(verify-local|deliver-local)|' + collaborationPath + '(collaborations|collaboration/training-export|collaboration/learning-draft|collaboration/rating|collaboration/cancel)|' + soloRuns + '(/' + taskID + '/cancel)?)$',
  ),
  DELETE: new RegExp(
    '^(sessions\/[a-f0-9]{32}|cloud\/vpcs\/[a-zA-Z0-9_-]+|remote-agents\/[a-z0-9-]+|images\/[a-z0-9-]+|im\/channels\/' +
      channelID +
      '|repositories\/' +
      repoName +
      '|agent-shares\/' +
      shareKind +
      '\/' +
      shareName +
      '\/' +
      shareName +
      '|sync-sources\/' +
      syncSourceID +
      ')$',
  ),
  PUT: new RegExp(
    '^(solo-dev\/config|mcp\/[a-z0-9-]+\/[a-z0-9.-]+|autoscale|im\/channels\/' +
      channelID +
      '|quotas\/' +
      subjectKind +
      '\/' +
      subjectName +
      '|repositories\/' +
      repoName +
      '|agent-shares\/' +
      shareKind +
      '\/' +
      shareName +
      '\/' +
      shareName +
      '|sync-sources\/' +
      syncSourceID +
      ')$',
  ),
};

// OpenAI-compatible invocation with an Endpoint key can be called by external
// systems that have no Dashboard session cookie. Only the chat-completions
// route accepts this path; the key itself is the credential.
const endpointInvocation = /^endpoints\/[a-z0-9-]+\/v1\/chat\/completions$/;
const endpointKeyBearer = /^Bearer (atk_[A-Za-z0-9_-]+)$/;

function sameOriginWrite(request: NextRequest): boolean {
  return request.headers.get('x-agentteams-dashboard') === '1' && sameSite(request);
}

function upstreamURL(path: string): string {
  if (
    path === 'im' ||
    path.startsWith('im/') ||
    path === 'quotas' ||
    path.startsWith('quotas/') ||
    path === 'usage' ||
    path.startsWith('usage/') ||
    path === 'repositories' ||
    path.startsWith('repositories/') ||
    path.startsWith('tasks/')
  )
    return controllerApiUrl() + '/' + path;
  return enterpriseUrl() + '/' + path;
}

// Forward only parameters belonging to each public API contract. The path
// itself never contains a query string (important for Controller root routing).
function allowedQuery(request: NextRequest, path: string): URLSearchParams {
  let keys: string[] = [];
  if (request.method === 'GET') {
    if (path === 'mcp/audit') keys = ['day', 'server', 'worker', 'actor', 'action', 'status', 'traceId', 'limit', 'cursor'];
    if (path === 'solo-dev/task-center') keys = ['project', 'status', 'actor', 'kind', 'limit', 'cursor'];
    if(path==='solo-dev/task-center/capacity')keys=['project'];
    if (path === 'quotas/status') keys = ['subject', 'team'];
    if (path === 'usage') keys = ['subject', 'dimension', 'window', 'from', 'to', 'groupBy'];
    if (/^tasks\/[^/]+\/git\/status$/.test(path)) keys = ['team'];
    if (/^tasks\/[^/]+\/git\/diff$/.test(path)) keys = ['repo', 'executionId', 'team'];
  }
  if (request.method === 'POST' && /^tasks\/[^/]+\/git\/(prepare|commit)$/.test(path)) keys = ['team'];
  if (request.method === 'DELETE' && (path.startsWith('agent-shares/') || path.startsWith('sync-sources/'))) keys = ['revision'];
  const query = new URLSearchParams();
  for (const key of keys) {
    const value = request.nextUrl.searchParams.get(key);
    // An explicit empty project selects the default SoloDev workspace.
    if (value || (path.startsWith('solo-dev/task-center') && key === 'project' && value !== null)) query.set(key, value);
  }
  return query;
}

class BodyTooLarge extends Error {}
async function readBoundedBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  if (!request.body) return undefined;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        void reader.cancel().catch(() => undefined);
        throw new BodyTooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return body;
}

async function forward(
  request: NextRequest,
  path: string,
  token: string,
  signal: AbortSignal,
): Promise<Response> {
  const method = request.method;
  const limit = path.endsWith('/completions') ? 4 * 1024 * 1024 : 128 * 1024;
  if (Number(request.headers.get('content-length')) > limit) return new Response(null, { status: 413 });
  const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
  try {
    const body = method === 'POST' || method === 'PUT' ? await readBoundedBody(request, limit) : undefined;
    let expectedCancelRun:string|undefined;
    if(method==='POST'&&collaborationAction.exec(path)?.[3]==='collaboration/cancel'){try{const parsed=JSON.parse(new TextDecoder().decode(body));if(!parsed||Object.keys(parsed).length!==1||typeof parsed.runId!=='string'||!/^run-[a-f0-9]{32}$/.test(parsed.runId))return Response.json({error:'必须指定同一运行编号'},{status:400,headers});expectedCancelRun=parsed.runId;}catch{return Response.json({error:'取消请求无效'},{status:400,headers});}}
    const query = allowedQuery(request, path).toString().replace(/\+/g, '%20');
    const upstreamHeaders: Record<string, string> = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token };
    if (method === 'POST' && (submitSoloRun.test(path)||collaborationAction.exec(path)?.[3]==='collaborations')) {
      const key = request.headers.get('idempotency-key');
      if (!key || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(key)) return Response.json({ error: '后台执行必须提供有效的 Idempotency-Key' }, { status: 400, headers });
      upstreamHeaders['Idempotency-Key'] = key;
    }
    const upstream = await fetch(upstreamURL(path) + (query ? '?' + query : ''), {
      method,
      body,
      headers: upstreamHeaders,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(
          path.startsWith('organization/') || path.endsWith('/completions') ? 310000 : 35000,
        ),
      ]),
    });
    const collaborationMatch=collaborationAction.exec(path);
    if(collaborationMatch){
      const [,project,requirement,operation]=collaborationMatch;
      if(!upstream.ok)return Response.json({error:'协作控制面请求失败 (HTTP '+upstream.status+')'},{status:upstream.status,headers});
      try{
        const raw=await upstream.json();
        const safe=operation==='collaboration'?validateCollaborationView(raw,project,requirement):operation==='collaboration/audit-export'?validateCollaborationAuditExport(raw,project,requirement):operation==='collaborations'||operation==='collaboration/learning-draft'||operation==='collaboration/rating'||operation==='collaboration/cancel'?validateCollaborationReceipt(raw,project,requirement):validateTrainingExport(raw);
        if(expectedCancelRun&&(!('collaboration' in safe)||safe.collaboration?.id!==expectedCancelRun))throw new Error('取消回执编号不一致');
        return Response.json(safe,{status:upstream.status,headers});
      }catch{return Response.json({error:'Controller 协作证据响应无法确认'},{status:502,headers});}
    }
    if(method==='GET'&&(path==='solo-dev/task-center'||path==='solo-dev/task-center/capacity')){
      if(!upstream.ok)return Response.json({error:'后台任务查询失败 (HTTP '+upstream.status+')'},{status:upstream.status,headers});
      try{const params=new URLSearchParams(query),project=params.has('project')?params.get('project')!:undefined,raw=await upstream.json();
        const safe=path.endsWith('/capacity')?validateTaskCenterCapacity(raw,project):validateTaskCenterPage(raw,{project,kind:(params.get('kind')||undefined) as TaskCenterFilter['kind'],status:(params.get('status')||undefined) as TaskCenterFilter['status'],actor:params.get('actor')||undefined,limit:Number(params.get('limit')||50),cursor:params.get('cursor')||undefined});
        return Response.json(safe,{status:upstream.status,headers});
      }catch{return Response.json({error:'Controller 后台任务响应无法确认'},{status:502,headers});}
    }
    if (method === 'GET' && path === 'mcp/audit') {
      // Never forward arbitrary audit payload fields, upstream error bodies,
      // input/output or credentials to the browser, even if an older/malformed
      // Controller violates the expected metadata-only contract.
      if (!upstream.ok) return Response.json({ error: 'Controller MCP 审计查询失败 (HTTP ' + upstream.status + ')' }, { status: upstream.status, headers });
      try {
        const params = new URLSearchParams(query);
        const filter: McpAuditFilter = {
          day: params.get('day') || utcDay(), limit: Number(params.get('limit') || 50),
          server: params.get('server') || undefined, worker: params.get('worker') || undefined,
          actor: params.get('actor') || undefined, action: (params.get('action') || undefined) as McpAuditFilter['action'],
          status: (params.get('status') || undefined) as McpAuditFilter['status'],
          traceId: params.get('traceId') || undefined, cursor: params.get('cursor') || undefined,
        };
        return Response.json(validateMcpAuditPage(await upstream.json(), filter), { headers });
      } catch {
        return Response.json({ error: 'Controller MCP 审计响应无法确认' }, { status: 502, headers });
      }
    }
    // New collaboration transcripts have a dedicated validated projection.
    // Older requirement/list routes keep their existing contract but never
    // forward embedded collaboration internals (including unknown provider fields).
    if(upstream.ok&&upstream.status!==204&&/^solo-dev(?:\/projects\/[a-z][a-z0-9-]{2,63})?\/requirements(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?:\/(?:step|run|review|verify-local|deliver-local))?)?$/.test(path)){
      try{
        const raw=await upstream.json();
        const withoutCollaboration=(value:unknown):unknown=>{
          if(!value||typeof value!=='object'||Array.isArray(value))return value;
          const {collaboration:_collaboration,...safe}=value as Record<string,unknown>;
          void _collaboration;
          if(Array.isArray(safe.requirements))safe.requirements=safe.requirements.map(withoutCollaboration);
          return safe;
        };
        return Response.json(withoutCollaboration(raw),{status:upstream.status,headers});
      }catch{return Response.json({error:'Controller 工单响应无法解析'},{status:502,headers});}
    }
    const receiptHeaders = new Headers(headers);
    if (method === 'PUT' && /^mcp\/[a-z0-9-]+\/[a-z0-9.-]+$/.test(path)) {
      const trace = upstream.headers.get('x-agentteams-trace-id');
      const audit = upstream.headers.get('x-agentteams-audit-status');
      if (trace && /^[a-f0-9]{32}$/.test(trace)) receiptHeaders.set('X-AgentTeams-Trace-ID', trace);
      if (audit === 'persisted' || audit === 'pending') receiptHeaders.set('X-AgentTeams-Audit-Status', audit);
    }
    return new Response(upstream.body, { status: upstream.status, headers: receiptHeaders });
  } catch (error) {
    if (error instanceof BodyTooLarge) return new Response(null, { status: 413, headers });
    return Response.json({ error: '连接中断，请刷新并核对操作结果' }, { status: 502, headers });
  }
}

async function handle(request: NextRequest, ctx: { params: Promise<{ parts: string[] }> }) {
  const { parts } = await ctx.params;
  const path = parts.join('/');
  const method = request.method;
  if (parts.some((p) => !p || p === '.' || p === '..' || p.includes('/')) || !operations[method]?.test(path))
    return new Response(null, { status: 404 });

  const session = getSessionFromRequest(request);
  if (!session) {
    // External OpenAI-compatible endpoint invocation with an atk_ key.
    if (
      method === 'POST' &&
      endpointInvocation.test(path) &&
      statefulWorkspace()
    ) {
      const token = endpointKeyBearer.exec(request.headers.get('authorization') ?? '')?.[1];
      if (token) return forward(request, path, token, request.signal);
      return Response.json({ error: '请提供 Endpoint 调用密钥' }, { status: 401 });
    }
    return Response.json({ error: '请先登录' }, { status: 401 });
  }
  if (!statefulWorkspace()) return Response.json({ error: '请先登录' }, { status: 401 });
  if (!sameOriginWrite(request)) return Response.json({ error: '需要同源请求' }, { status: 403 });
  // Quota/usage, repository, resources and agent-share reads are scoped by
  // the Controller for non-admin callers (L2 teams / L3 workers), so the proxy
  // forwards them for every authenticated session and leaves the boundary to
  // Controller. Writes (including share create/update/delete) stay admin-only.
  const agentShareRead =
    method === 'GET' &&
    (path === 'agent-shares' ||
      path.startsWith('agent-shares/') ||
      /^teams\/[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\/agents$/.test(path));
  const scopedRead =
    agentShareRead ||
    (method === 'GET' &&
      (path === 'resources' ||
        path === 'quotas' ||
        path === 'quotas/status' ||
        path.startsWith('quotas/') ||
        path === 'usage' ||
        path.startsWith('usage/') ||
        path === 'repositories' ||
        path.startsWith('repositories/')));
  const taskGit = /^tasks\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/git\/(status|diff|prepare|commit)$/.test(path);
  if (
    session.level < 3 &&
    !scopedRead &&
    !taskGit &&
    !['me', 'session/token', 'endpoints', 'im/options'].includes(path) &&
    !path.endsWith('/v1/chat/completions')
  )
    return Response.json({ error: '需要管理员权限' }, { status: 403 });
  const token = session.credential.kind === 'sa' ? await getAuthToken() : session.credential.token;
  if (!token) return Response.json({ error: '当前登录未绑定 Controller 凭据' }, { status: 403 });
  return forward(request, path, token, request.signal);
}
export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
