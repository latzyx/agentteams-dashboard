import { apiUrl } from './api-base';
import { ApiError, NetworkError } from './api-error';

export type McpAuditAction='grant'|'revoke'|'call';
export type McpAuditStatus='pending'|'succeeded'|'denied'|'failed';
export interface McpAuditFilter {
  day:string; server?:string; worker?:string; actor?:string;
  action?:McpAuditAction; status?:McpAuditStatus; traceId?:string; limit?:number; cursor?:string;
}
export interface McpAuditRecord {
  traceId:string; startedAt:string; finishedAt?:string; action:McpAuditAction; status:McpAuditStatus;
  actor:string; role:string; team?:string; departmentId?:number; worker?:string; server:string; tool?:string; tools?:string[];
  httpStatus?:number; reason?:string; latencyMs?:number; policyRevision?:string;
}
export interface McpAuditPage {
  records:McpAuditRecord[]; nextCursor?:string; scanLimited?:boolean; day:string; storage:'oss'; scope:'mcp_platform';
}
export interface McpWriteReceipt { traceId?:string; auditStatus?:'persisted'|'pending' }
export const mcpTracePattern=/^[a-f0-9]{32}$/;
const cursorPattern=/^[A-Za-z0-9_-]+={0,2}$/;
export const actionLabels:Record<McpAuditAction,string>={grant:'授予工具',revoke:'撤销工具',call:'平台工具调用'};
export const auditStatusLabels:Record<McpAuditStatus,string>={pending:'待核对',succeeded:'成功',denied:'已拒绝',failed:'失败'};
const reasonLabels:Record<string,string>={
  forbidden:'权限不足',tool_not_granted:'工具未授权',malformed:'请求格式不合法',method_not_allowed:'方法不允许',
  upstream_error:'上游服务异常',mcp_error:'MCP 服务错误',conflict:'策略版本冲突',unavailable:'服务不可用',bad_request:'请求无效',
};
export const mcpAuditReason=(reason?:string)=>reason ? (Object.hasOwn(reasonLabels,reason)?reasonLabels[reason]:'未识别的服务端安全原因代码'):'未记录';
export const utcDay=()=>new Date().toISOString().slice(0,10);
const textField=(v:unknown,max=512):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\u0000-\u001f]/.test(v);
const instant=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const optionalText=(v:unknown,max?:number)=>v===undefined||textField(v,max);
const optionalInstant=(v:unknown)=>v===undefined||instant(v);

export function validateMcpAuditPage(raw:unknown,filter:McpAuditFilter):McpAuditPage {
  const page=raw as Partial<McpAuditPage>|null;
  if (!page||page.scope!=='mcp_platform'||page.storage!=='oss'||page.day!==filter.day||!Array.isArray(page.records)||page.records.length>(filter.limit??50)
    || (page.scanLimited!==undefined&&typeof page.scanLimited!=='boolean')||(page.scanLimited===true&&!page.nextCursor)
    || (page.nextCursor!==undefined&&(!textField(page.nextCursor,512)||!cursorPattern.test(page.nextCursor))))
    throw new Error('服务端审计范围或分页响应无法确认');
  const seen=new Set<string>();
  const records=page.records.map(record=>{
    if (!record||typeof record.traceId!=='string'||!mcpTracePattern.test(record.traceId)||seen.has(record.traceId)||(filter.traceId!==undefined&&record.traceId!==filter.traceId)
      ||!instant(record.startedAt)||new Date(record.startedAt).toISOString().slice(0,10)!==filter.day||!optionalInstant(record.finishedAt)
      ||!Object.hasOwn(actionLabels,record.action)||!Object.hasOwn(auditStatusLabels,record.status)
      ||!textField(record.actor)||!textField(record.role)||!textField(record.server)
      ||!optionalText(record.worker)||!optionalText(record.team)||!optionalText(record.tool)||!optionalText(record.policyRevision)
      ||(record.tools!==undefined&&(!Array.isArray(record.tools)||record.tools.length>500||record.tools.some(v=>!textField(v))))
      ||(record.httpStatus!==undefined&&(!Number.isInteger(record.httpStatus)||record.httpStatus<100||record.httpStatus>599))
      ||(record.latencyMs!==undefined&&(!Number.isFinite(record.latencyMs)||record.latencyMs<0))
      ||(record.departmentId!==undefined&&(!Number.isInteger(record.departmentId)||record.departmentId<0))
      ||(filter.server!==undefined&&record.server!==filter.server)||(filter.worker!==undefined&&record.worker!==filter.worker)||(filter.actor!==undefined&&record.actor!==filter.actor)
      ||(filter.action!==undefined&&record.action!==filter.action)||(filter.status!==undefined&&record.status!==filter.status))
      throw new Error('服务端 MCP 审计记录格式或筛选范围无法确认');
    seen.add(record.traceId);
    // Explicit browser projection: never pass through arbitrary error text,
    // prompt/arguments/results, headers or unknown nested upstream fields.
    return {
      traceId:record.traceId, startedAt:record.startedAt, finishedAt:record.finishedAt,
      action:record.action,status:record.status,actor:record.actor,role:record.role,server:record.server,
      worker:record.worker,team:record.team,departmentId:record.departmentId,tool:record.tool,tools:record.tools,
      httpStatus:record.httpStatus,latencyMs:record.latencyMs,policyRevision:record.policyRevision,
      reason:record.reason===undefined?undefined:typeof record.reason==='string'&&Object.hasOwn(reasonLabels,record.reason)?record.reason:'unknown',
    };
  });
  return {records,day:page.day,scope:page.scope,storage:page.storage,nextCursor:page.nextCursor,scanLimited:page.scanLimited};
}
const headers={'X-AgentTeams-Dashboard':'1','Content-Type':'application/json'};
export async function getMcpAudit(filter:McpAuditFilter,signal?:AbortSignal):Promise<McpAuditPage> {
  const params=new URLSearchParams({day:filter.day,limit:String(filter.limit??50)});
  for (const key of ['server','worker','actor','action','status','traceId','cursor'] as const) if (filter[key]) params.set(key,filter[key]!);
  const url=apiUrl('/api/agentteams/enterprise/mcp/audit?'+params);
  let response:Response;
  try { response=await fetch(url,{headers,cache:'no-store',signal}); }
  catch(error) { if (error instanceof DOMException&&error.name==='AbortError') throw error; throw new NetworkError(url,error); }
  if (!response.ok) throw new ApiError('MCP 审计接口返回 HTTP '+response.status,response.status,url);
  return validateMcpAuditPage(await response.json(),filter);
}
export class McpPolicyWriteError extends ApiError {
  readonly receipt:McpWriteReceipt;
  constructor(status:number,url:string,receipt:McpWriteReceipt) { super('MCP 策略接口返回 HTTP '+status,status,url); this.receipt=receipt; }
}
export async function updateMcpPolicy(server:string,worker:string,revision:string,tools:string[]):Promise<McpWriteReceipt> {
  const url=apiUrl('/api/agentteams/enterprise/mcp/'+encodeURIComponent(server)+'/'+encodeURIComponent(worker));
  let response:Response;
  try { response=await fetch(url,{method:'PUT',headers,cache:'no-store',body:JSON.stringify({revision,tools})}); }
  catch(error) { throw new NetworkError(url,error); }
  const trace=response.headers.get('X-AgentTeams-Trace-ID');
  const status=response.headers.get('X-AgentTeams-Audit-Status');
  const receipt:McpWriteReceipt={
    traceId:trace&&mcpTracePattern.test(trace)?trace:undefined,
    auditStatus:status==='persisted'||status==='pending'?status:undefined,
  };
  if (!response.ok) throw new McpPolicyWriteError(response.status,url,receipt);
  return receipt;
}
