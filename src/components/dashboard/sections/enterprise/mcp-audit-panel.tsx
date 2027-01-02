'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, ArrowRight, ClipboardList } from 'lucide-react';
import { SectionHeader } from '@/components/dashboard/section-header';
import { SectionEmptyState } from '@/components/dashboard/section-empty-state';
import { CopyButton } from '@/components/dashboard/copy-button';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle } from '@/components/ui/sheet';
import { Table,TableBody,TableCell,TableHead,TableHeader,TableRow } from '@/components/ui/table';
import { ApiError } from '@/lib/api-error';
import { actionLabels,auditStatusLabels,getMcpAudit,mcpAuditReason,mcpTracePattern,utcDay,type McpAuditAction,type McpAuditFilter,type McpAuditRecord,type McpAuditStatus } from '@/lib/mcp-governance-api';

export interface McpAuditFocus { traceId:string; day:string; server:string; worker:string }
type Draft={day:string;server:string;worker:string;actor:string;action:string;status:string;traceId:string};
const initialDraft=(focus?:McpAuditFocus):Draft=>({day:focus?.day??utcDay(),server:focus?.server??'',worker:focus?.worker??'',actor:'',action:'',status:'',traceId:focus?.traceId??''});
const filterFor=(d:Draft):McpAuditFilter=>({day:d.day,limit:50,...(d.server?{server:d.server}:{}),...(d.worker?{worker:d.worker}:{}),...(d.actor?{actor:d.actor}:{}),...(d.action?{action:d.action as McpAuditAction}:{}),...(d.status?{status:d.status as McpAuditStatus}:{}),...(d.traceId?{traceId:d.traceId}:{})});
const time=(value?:string)=>value?new Date(value).toLocaleString('zh-CN',{timeZone:'UTC',hour12:false}):'未记录';
const noPolling=(error:unknown)=>error instanceof ApiError&&[401,403,404,405].includes(error.status);
function Status({status}:{status:McpAuditStatus}) {
  const tone=status==='succeeded'?'text-status-done border-status-done/40':status==='pending'?'text-status-waiting border-status-waiting/40':'text-status-failed border-status-failed/40';
  return <Badge variant="outline" className={'whitespace-nowrap '+tone}>{auditStatusLabels[status]}</Badge>;
}

export function McpAuditPanel({identity,focus}:{identity:string;focus?:McpAuditFocus}) {
  const [draft,setDraft]=useState(()=>initialDraft(focus));
  const [applied,setApplied]=useState(()=>filterFor(initialDraft(focus)));
  const [cursors,setCursors]=useState<(string|undefined)[]>([undefined]);
  const [selected,setSelected]=useState<string|undefined>(focus?.traceId);
  const [notice,setNotice]=useState('');
  const cursor=cursors.at(-1);
  const list=useQuery({
    queryKey:['mcp-governance',identity,'audit',applied,cursor],queryFn:({signal})=>getMcpAudit({...applied,cursor},signal),
    retry:false,staleTime:0,refetchOnWindowFocus:'always',refetchOnMount:'always',
    refetchInterval:q=>q.state.error&&noPolling(q.state.error)?false:7000,
  });
  const denied=list.error instanceof ApiError&&[401,403].includes(list.error.status);
  const page=denied?undefined:list.data;
  const fresh=list.isSuccess&&!list.isError&&!list.isFetching&&!list.isPaused;
  const record=page?.records.find(item=>item.traceId===selected);
  const apply=(event:React.FormEvent)=>{
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.day)||!Number.isFinite(Date.parse(draft.day+'T00:00:00Z'))) {setNotice('请选择有效 UTC 日期。');return;}
    if (draft.traceId.trim()&&!mcpTracePattern.test(draft.traceId.trim())){setNotice('Trace ID 必须为服务端返回的 32 位小写十六进制编号。');return;}
    if ([draft.server,draft.worker,draft.actor].some(v=>new TextEncoder().encode(v).length>256)){setNotice('筛选字段超长，请缩短后查询。');return;}
    setNotice('');setApplied(filterFor({...draft,server:draft.server.trim(),worker:draft.worker.trim(),actor:draft.actor.trim(),traceId:draft.traceId.trim()}));setCursors([undefined]);setSelected(undefined);
  };
  const reset=()=>{const next=initialDraft();setDraft(next);setApplied(filterFor(next));setCursors([undefined]);setSelected(undefined);setNotice('');};
  return <div className="space-y-4 min-w-0">
    <SectionHeader title="MCP 调用与授权审计" description="仅记录 AgentTeams 自身 MCP 平台授权、撤销和受控调用。不是 Higress 网关全部流量，不记录调用输入、输出、API Key 或模型 Token。按 UTC 日及服务端游标查询。" onRefresh={()=>{void list.refetch();}} isRefreshing={list.isFetching} />
    <form aria-label="MCP 审计筛选" onSubmit={apply} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="grid gap-1 text-xs text-muted-foreground">UTC 日期<Input type="date" value={draft.day} onChange={e=>setDraft(d=>({...d,day:e.target.value}))}/></label>
      <label className="grid gap-1 text-xs text-muted-foreground">MCP 服务（精确）<Input value={draft.server} onChange={e=>setDraft(d=>({...d,server:e.target.value}))}/></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Agent（精确）<Input value={draft.worker} onChange={e=>setDraft(d=>({...d,worker:e.target.value}))}/></label>
      <label className="grid gap-1 text-xs text-muted-foreground">操作者（精确）<Input value={draft.actor} onChange={e=>setDraft(d=>({...d,actor:e.target.value}))}/></label>
      <label className="grid gap-1 text-xs text-muted-foreground">操作<NativeSelect value={draft.action} onChange={e=>setDraft(d=>({...d,action:e.target.value}))}><option value="">全部操作</option>{Object.entries(actionLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</NativeSelect></label>
      <label className="grid gap-1 text-xs text-muted-foreground">结果<NativeSelect value={draft.status} onChange={e=>setDraft(d=>({...d,status:e.target.value}))}><option value="">全部结果</option>{Object.entries(auditStatusLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</NativeSelect></label>
      <label className="grid gap-1 text-xs text-muted-foreground">Trace ID（精确）<Input value={draft.traceId} onChange={e=>setDraft(d=>({...d,traceId:e.target.value}))}/></label>
      <div className="col-span-full flex gap-2"><Button type="submit" size="sm">查询</Button><Button type="button" size="sm" variant="outline" onClick={reset}>重置</Button></div>
      {notice&&<p role="alert" className="col-span-full text-xs text-destructive">{notice}</p>}
    </form>
    {list.isPending&&<p role="status" className="text-sm text-muted-foreground">读取服务端审计记录…</p>}
    {list.isError&&<div role="alert" className="flex gap-2 rounded-md border border-destructive/30 p-3 text-xs text-destructive"><AlertCircle className="size-4 shrink-0"/>
      {denied?'权限已失效，已隐藏受保护审计记录。':list.error instanceof ApiError&&[404,405].includes(list.error.status)?'当前 Controller 未启用平台 MCP 审计（或版本尚不支持）；不能视为没有日志。':'无法确认当前审计记录，请刷新。既有记录仅为之前读回。'}
    </div>}
    {list.isPaused&&<p role="status" className="text-xs text-status-waiting">连接不可用，当前记录未更新。</p>}
    {page&&<div className="flex flex-wrap items-center gap-2 text-xs"><Badge variant="outline">数据源：Controller OSS</Badge><span className="text-muted-foreground">UTC {page.day} · 本页 {page.records.length} 条，不是全局统计。</span>{!fresh&&<span className="text-status-waiting">正在核对最新记录</span>}</div>}
    {focus&&selected===focus.traceId&&!record&&page&&<div className="rounded-md border p-3 text-xs">提交回执 Trace ID：<code className="break-all">{focus.traceId}</code><CopyButton text={focus.traceId} label="复制提交 Trace ID"/><span className="block text-muted-foreground">服务端尚未读到该 Trace ID；刷新或按返回的游标继续查，不能视为已审计。</span></div>}
    {page?.scanLimited&&<p role="status" className="text-xs text-status-waiting">本次已达到服务端扫描边界；即使本页无匹配，也须继续下一页才能确认后续记录。</p>}
    {page&&!page.scanLimited&&!page.nextCursor&&!list.isError&&page.records.length===0&&<SectionEmptyState icon={ClipboardList} title="当前查询日期和范围暂无审计记录。" />}
    {page&&page.records.length>0&&<div role="region" aria-label="MCP 审计列表（可横向滚动）" tabIndex={0} className="max-w-full overflow-x-auto rounded-md border">
      <Table className="min-w-[760px] table-fixed text-xs">
        <TableHeader><TableRow className="bg-muted/40"><TableHead className="w-[20%]">UTC 时间 / Trace ID</TableHead><TableHead className="w-[18%]">服务 / Agent</TableHead><TableHead className="w-[17%]">操作者 / 角色</TableHead><TableHead>操作</TableHead><TableHead className="text-center">结果</TableHead><TableHead className="text-center">耗时</TableHead><TableHead className="text-right">详情</TableHead></TableRow></TableHeader>
        <TableBody>{page.records.map(item=><TableRow key={item.traceId}>
          <TableCell className="space-y-1"><span className="block whitespace-nowrap">{time(item.startedAt)}</span><code className="block truncate text-muted-foreground" title={item.traceId}>{item.traceId}</code></TableCell>
          <TableCell className="space-y-1"><span className="block truncate" title={item.server}>{item.server}</span><span className="block truncate text-muted-foreground">{item.worker??'未记录 Agent'}</span></TableCell>
          <TableCell className="space-y-1"><span className="block truncate" title={item.actor}>{item.actor}</span><span className="block truncate text-muted-foreground">{item.role}</span></TableCell>
          <TableCell>{actionLabels[item.action]}</TableCell><TableCell className="text-center"><Status status={item.status}/></TableCell>
          <TableCell className="text-center">{item.latencyMs!==undefined?item.latencyMs+'ms':'未记录'}</TableCell>
          <TableCell className="text-right"><Button size="sm" variant="ghost" disabled={!fresh} onClick={()=>setSelected(item.traceId)} aria-label={'查看审计 '+item.traceId}>查看</Button></TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </div>}
    {page&&<div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>第 {cursors.length} 页 · 服务端游标</span><div className="flex gap-2">
      <Button size="sm" variant="outline" disabled={cursors.length===1||list.isFetching} onClick={()=>{setCursors(c=>c.slice(0,-1));}}><ArrowLeft className="size-3"/>上一页</Button>
      <Button size="sm" variant="outline" disabled={!fresh||!page.nextCursor||cursor===page.nextCursor} onClick={()=>{if(page.nextCursor)setCursors(c=>[...c,page.nextCursor]);}}>下一页<ArrowRight className="size-3"/></Button>
    </div></div>}
    <Sheet open={!!record} onOpenChange={open=>{if(!open)setSelected(undefined);}}>
      <SheetContent className="overflow-y-auto sm:max-w-lg">
        <SheetHeader><SheetTitle>MCP 审计详情</SheetTitle><SheetDescription>服务端记录的脱敏元数据；没有工具调用明文、API Key 或提示词。</SheetDescription></SheetHeader>
        {record&&<AuditDetail record={record}/>}
      </SheetContent>
    </Sheet>
  </div>;
}

function AuditDetail({record}:{record:McpAuditRecord}) {
  return <div className="space-y-3 px-4 pb-4 text-sm">
    <div className="flex flex-wrap items-center gap-2"><Status status={record.status}/><span>{actionLabels[record.action]}</span></div>
    <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-2 gap-y-3 text-xs">
      <dt className="text-muted-foreground">Trace ID</dt><dd className="flex min-w-0 items-start gap-1"><code className="break-all">{record.traceId}</code><CopyButton text={record.traceId} label="复制 Trace ID"/></dd>
      <dt className="text-muted-foreground">发起人 / 角色</dt><dd className="break-all">{record.actor} / {record.role}</dd>
      <dt className="text-muted-foreground">团队 / 部门</dt><dd className="break-all">{record.team??'未记录'} / {record.departmentId??'未记录'}</dd>
      <dt className="text-muted-foreground">MCP 服务</dt><dd className="break-all">{record.server}</dd>
      <dt className="text-muted-foreground">Agent</dt><dd className="break-all">{record.worker??'未记录'}</dd>
      <dt className="text-muted-foreground">工具</dt><dd className="break-all">{record.tool??(record.tools?.join('、')||'未记录或无允许工具')}</dd>
      <dt className="text-muted-foreground">策略版本</dt><dd className="break-all font-mono">{record.policyRevision??'未记录'}</dd>
      <dt className="text-muted-foreground">开始 / 结束</dt><dd>{time(record.startedAt)} UTC<br/>{time(record.finishedAt)} UTC</dd>
      <dt className="text-muted-foreground">HTTP / 耗时</dt><dd>{record.httpStatus??'未记录'} / {record.latencyMs!==undefined?record.latencyMs+' ms':'未记录'}</dd>
      <dt className="text-muted-foreground">安全原因</dt><dd>{mcpAuditReason(record.reason)}</dd>
    </dl>
    {record.status==='pending'&&<p className="rounded-md border border-status-waiting/30 p-3 text-xs text-status-waiting">终态未确认，不应自动重试或视为已完成。</p>}
    <p className="text-xs text-muted-foreground">此 Trace ID 仅关联 MCP 平台审计事件，不冒充全平台分布式调用链。</p>
  </div>;
}
