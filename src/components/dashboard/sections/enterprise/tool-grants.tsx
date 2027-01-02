'use client';

import { useState, useRef, useLayoutEffect } from 'react';
import { useQuery, useQueryClient, onlineManager } from '@tanstack/react-query';
import { AlertCircle, ExternalLink, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { ApiError } from '@/lib/api-error';
import { auditHash } from '@/lib/nav-hash';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { CopyButton } from '@/components/dashboard/copy-button';
import { updateMcpPolicy, McpPolicyWriteError, utcDay, type McpWriteReceipt } from '@/lib/mcp-governance-api';
import { McpAuditPanel, type McpAuditFocus } from './mcp-audit-panel';
import { api, Form, Grid, muted, type Resources, panel, row } from './shared';

type Policy = { server: string; worker: string; tools: string[]; revision: string };
type Edit = { server: string; worker: string; revision: string; tools: string[]; remove?: boolean };
type Receipt = { warning?: boolean; message: string; revision?: string; write?: McpWriteReceipt; focus?: McpAuditFocus };
const sameTools = (a: string[], b: string[]) => [...new Set(a)].sort().join('\u0000') === [...new Set(b)].sort().join('\u0000');
const permissionError = (error: unknown) => error instanceof ApiError && [401,403].includes(error.status);
const policyKey = (p: Pick<Policy, 'server' | 'worker'>) => JSON.stringify([p.server,p.worker]);
function validatePolicies(data: unknown): Policy[] {
  if (!Array.isArray(data)) throw new Error('服务端授权列表格式无法确认');
  const seen = new Set<string>();
  return data.map(entry => {
    if (!entry || typeof entry.server !== 'string' || !entry.server || typeof entry.worker !== 'string' || !entry.worker
      || typeof entry.revision !== 'string' || !entry.revision || !Array.isArray(entry.tools)
      || !entry.tools.every((tool: unknown) => typeof tool === 'string' && tool.length > 0 && !tool.includes('\u0000')))
      throw new Error('服务端授权记录格式无法确认');
    const item = { server: entry.server, worker: entry.worker, revision: entry.revision, tools: [...new Set<string>(entry.tools)] };
    const key = policyKey(item);
    if (seen.has(key)) throw new Error('服务端返回重复授权记录');
    seen.add(key);
    return item;
  });
}
function validateDiscovery(data: unknown): string[] {
  if (!Array.isArray(data) || data.some(tool => typeof tool !== 'string' || !tool.length || tool.includes('\u0000')))
    throw new Error('服务端工具目录格式无法确认');
  return [...new Set<string>(data)];
}

export default function ToolGrants() {
  const username = useAgentTeamsStore(s => s.sessionUser);
  const mode = useAgentTeamsStore(s => s.sessionMode);
  const controller = useAgentTeamsStore(s => s.controllerUrl);
  const level = useAgentTeamsStore(s => s.userLevel);
  const enterprise = useAgentTeamsStore(s => s.enterpriseEnabled);
  let controllerScope = 'configured-controller';
  try { const url = new URL(controller); controllerScope = url.origin + url.pathname; } catch { /* configured server */ }
  const identity = JSON.stringify([username,mode,controllerScope]);
  if (!username || level !== 3 || !enterprise) return <p role="alert" className="rounded-md border p-4 text-sm">仅已验证的企业管理员可以管理 MCP 工具授权。</p>;
  return <McpGovernance key={identity} identity={identity} />;
}

function McpGovernance({identity}:{identity:string}) {
  const [tab,setTab]=useState('grants');
  const [focus,setFocus]=useState<McpAuditFocus>();
  return <Tabs value={tab} onValueChange={setTab} className="gap-4">
    <TabsList aria-label="MCP 企业治理"><TabsTrigger value="grants">工具授权</TabsTrigger><TabsTrigger value="audit">调用与授权审计</TabsTrigger></TabsList>
    <TabsContent value="grants"><AuthorizedToolGrants identity={identity} onAudit={(value)=>{setFocus(value);setTab('audit');}}/></TabsContent>
    <TabsContent value="audit"><McpAuditPanel key={focus?.traceId??'all'} identity={identity} focus={focus}/></TabsContent>
  </Tabs>;
}

function AuthorizedToolGrants({ identity,onAudit }: { identity: string;onAudit:(_focus:McpAuditFocus)=>void }) {
  const client = useQueryClient();
  const prefix = ['mcp-governance',identity] as const;
  const policyQuery = [...prefix,'policies'];
  const policies = useQuery({ queryKey:policyQuery, queryFn: async ({signal}) => validatePolicies(await api('mcp','GET',undefined,signal)), retry:false, staleTime:0, refetchOnWindowFocus:'always' });
  const resources = useQuery({ queryKey:[...prefix,'resources'], queryFn: ({signal}) => api<Resources>('resources','GET',undefined,signal), retry:false, staleTime:0, refetchOnWindowFocus:'always' });
  const [search,setSearch] = useState('');
  const [state,setState] = useState<'all'|'active'|'revoked'>('all');
  const [edit,setEdit] = useState<Edit>();
  const [receipt,setReceipt] = useState<Receipt>();
  const [uncertain,setUncertain] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const servers = Object.keys(resources.data?.targets ?? {}).filter(s => resources.data?.targets[s] === 'mcp');
  const workers = resources.data?.workers ?? [];
  const discovery = useQuery({
    queryKey:[...prefix,'discovery',edit?.server],
    queryFn: async ({signal}) => validateDiscovery(await api('mcp/'+encodeURIComponent(edit!.server)+'/tools','GET',undefined,signal)),
    enabled: !!edit?.server && !edit.remove,
    retry:false, staleTime:0,
  });
  const readError = policies.error || resources.error;
  const accessRevoked = permissionError(policies.error) || permissionError(resources.error) || permissionError(discovery.error);
  const visiblePolicies = accessRevoked ? [] : policies.data ?? [];
  const authoritative = policies.isSuccess && resources.isSuccess && !readError && !policies.isFetching && !resources.isFetching && !policies.isPaused && !resources.isPaused;
  const matching = (server:string,worker:string) => visiblePolicies.find(p => p.server===server && p.worker===worker);
  const open = (server:string,worker:string,remove=false) => {
    const snapshot=matching(server,worker);
    setEdit({server,worker,revision:snapshot?.revision ?? '',tools:[...(snapshot?.tools ?? [])],remove});
    setUncertain(false);setReceipt(undefined);
  };
  const selected = edit && matching(edit.server,edit.worker);
  const revisionChanged = !!edit && (selected?.revision ?? '') !== edit.revision;
  const scopeAvailable = !!edit && servers.includes(edit.server) && workers.some(w=>w.name===edit.worker);
  const discovered = discovery.data ?? [];
  const staleTools = edit?.tools.filter(tool=>!discovered.includes(tool)) ?? [];
  const unchanged = !!edit&&!edit.remove&&!!selected&&sameTools(edit.tools,selected.tools);
  const disabled = unchanged || !authoritative || uncertain || accessRevoked || revisionChanged || !edit
    || (!edit.remove && (!scopeAvailable || !discovery.isSuccess || discovery.isFetching || discovery.isPaused || !!discovery.error || !edit.tools.length || staleTools.length>0));
  const refresh = () => client.invalidateQueries({queryKey:prefix});

  const makeFocus=(snapshot:Edit,write?:McpWriteReceipt,day=utcDay()):McpAuditFocus|undefined=>write?.traceId?{traceId:write.traceId,server:snapshot.server,worker:snapshot.worker,day}:undefined;
  async function readback(snapshot:Edit, requested:string[], acknowledge:boolean,write:McpWriteReceipt|undefined,day:string) {
    const list=validatePolicies(await api('mcp','GET'));
    client.setQueryData<Policy[]>(policyQuery,list);
    const confirmed=list.find(p=>p.server===snapshot.server&&p.worker===snapshot.worker);
    // No row means never configured, not a confirmed revoke. The Controller
    // persists an explicit empty policy with a new revision for revocation.
    if (!confirmed || !sameTools(confirmed.tools,requested) || confirmed.revision===snapshot.revision) throw new Error('授权策略读回与请求不一致');
    if (mounted.current) {
      setReceipt({ message: acknowledge ? '服务端已确认授权策略，独立读回一致。' : '原提交回执未确认；独立查询显示当前策略与请求一致（不证明该请求的因果）。', revision:confirmed?.revision,write,focus:makeFocus(snapshot,write,day) });
      setEdit(undefined);setUncertain(false);
    }
  }

  const save = async () => {
    if (disabled || !edit || busy.current || !onlineManager.isOnline()) throw new Error('当前策略或连接状态待确认，请刷新后再操作');
    busy.current=true;
    const snapshot={...edit,tools:[...edit.tools]};
    const requested=snapshot.remove?[]:snapshot.tools;
    const day=utcDay();
    let acknowledged=false, failed:unknown,write:McpWriteReceipt|undefined;
    try {
      write=await updateMcpPolicy(snapshot.server,snapshot.worker,snapshot.revision,requested);
      acknowledged=true;
    } catch (error) { failed=error;if(error instanceof McpPolicyWriteError)write=error.receipt; }
    try {
      if (failed instanceof ApiError && [400,401,403,404,405,409,412,422].includes(failed.status)) {
        if (mounted.current) {
          setUncertain(true);
          setReceipt({warning:true,message:failed.status===409||failed.status===412 ? '策略版本冲突，未覆盖其他人的修改。请重新读取后审阅再提交。' : '服务端拒绝授权修改，请核对权限及资源状态。',write,focus:makeFocus(snapshot,write,day)});
        }
        await refresh();
        throw new Error('修改未获确认。请关闭本次编辑，读取最新策略。');
      }
      try { await readback(snapshot,requested,acknowledged,write,day); }
      catch {
        if (mounted.current) {
          setUncertain(true);
          setReceipt({warning:true,message:acknowledged?'服务端接受了请求，但独立读回未确认。':'提交回执未确认，且独立读回未确认。',write,focus:makeFocus(snapshot,write,day)});
        }
        throw new Error('授权状态待核对。不会自动重发；关闭本次编辑并刷新。');
      }
      // Audit queries refresh independently; the policy acknowledgement is not
      // an assertion that runtime tool use has already been observed.
      void client.invalidateQueries({queryKey:['audit-events']});
    } finally { busy.current=false; }
  };

  const filtered=visiblePolicies.filter(p=>(state==='all'||(state==='active'?p.tools.length>0:!p.tools.length))&&
    (!search.trim()||[p.server,p.worker,...p.tools].some(v=>v.toLowerCase().includes(search.trim().toLowerCase()))));
  return <div className="space-y-4 text-sm">
    <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/20 p-3 text-xs">
      <ShieldCheck className="size-4 text-primary" />
      <span>管理服务端 MCP 工具白名单（按 MCP 服务和 Agent）；保存、撤销均以独立策略读回为准，不代表已现场验证工具调用。</span>
      <Button asChild size="sm" variant="outline" className="ml-auto"><a href={auditHash()}>查看操作审计 <ExternalLink className="size-3" /></a></Button>
    </div>
    {readError && <p role="alert" className="rounded-md border border-destructive/30 p-3 text-xs text-destructive"><AlertCircle className="mr-1 inline size-4" />无法确认服务端策略。{accessRevoked?'权限已失效，已隐藏受保护记录。':'当前记录可能过期，写操作暂停。'}</p>}
    {receipt && <div role={receipt.warning?'alert':'status'} className={'rounded-md border p-3 text-xs '+(receipt.warning?'text-status-waiting':'text-status-done')}>{receipt.message}{receipt.revision&&<span className="ml-2 font-mono">版本 {receipt.revision}</span>}
      <span className="mt-1 block text-muted-foreground">审计回执：{receipt.write?.auditStatus==='persisted'?'已持久记录（仍需查询确认终态）':receipt.write?.auditStatus==='pending'?'待核对，不视为终态':'服务端未提供，不能宣称已记录'}</span>
      {receipt.focus&&<div className="mt-1 flex flex-wrap items-center gap-1"><code className="break-all">{receipt.focus.traceId}</code><CopyButton text={receipt.focus.traceId} label="复制授权 Trace ID"/><Button size="sm" variant="outline" onClick={()=>onAudit(receipt.focus!)}>查询该审计回执</Button></div>}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="搜索 MCP 授权" value={search} onChange={event=>setSearch(event.target.value)} placeholder="搜索服务、Agent、工具" className="h-9 w-64 max-w-full" />
        <NativeSelect aria-label="授权状态" value={state} onChange={event=>setState(event.target.value as typeof state)} className="h-9"><option value="all">全部</option><option value="active">有授权</option><option value="revoked">已撤销</option></NativeSelect>
      </div>
      <div className={row}>
        <Button size="sm" variant="outline" disabled={policies.isFetching||resources.isFetching} onClick={()=>{void refresh();}}>刷新</Button>
        <Button size="sm" disabled={!authoritative||!servers.length||!workers.length||accessRevoked} onClick={()=>open(servers[0],workers[0].name)}>新建授权</Button>
      </div>
    </div>
    {(policies.isPending||resources.isPending)&&<p role="status" className={muted}>读取资源和授权策略…</p>}
    {!accessRevoked && policies.data && <div className={panel+' overflow-x-auto'}>
      <Grid headers={['MCP 服务','Agent','允许工具 / 状态','策略版本','操作']} empty={readError?'无法确认授权列表':'当前筛选无授权记录'} rows={filtered.map(p=>[
        p.server,<span key="worker">{p.worker}{workers.find(w=>w.name===p.worker)?.shared&&<Badge variant="secondary" className="ml-1">团队共享</Badge>}</span>,
        <span key="tools"><Badge variant="outline">{p.tools.length?'有授权':'已撤销'}</Badge><span className="mt-1 block text-xs">{p.tools.join('、')||'无允许工具'}</span></span>,
        <code key="revision" className="break-all text-xs">{p.revision}</code>,
        <div key="actions" className={row}><Button size="sm" variant="outline" disabled={!authoritative} onClick={()=>open(p.server,p.worker)}>调整</Button>{p.tools.length>0&&<Button size="sm" variant="ghost" disabled={!authoritative} className="text-destructive" onClick={()=>open(p.server,p.worker,true)}>撤销</Button>}</div>,
      ])} />
    </div>}
    {edit&&!accessRevoked&&<Form title={edit.remove?'撤销授权':'MCP 工具授权'} close={()=>setEdit(undefined)} submit={edit.remove?'确认撤销':'保存授权'} danger={edit.remove} disabled={disabled} save={save}>
      <p className="text-xs text-muted-foreground">按打开时的策略版本提交，不会用新的版本覆盖其他人的改动。{edit.revision?' 当前版本 '+edit.revision:' 当前无已登记策略。'}</p>
      {unchanged&&<p className="text-xs text-muted-foreground">工具选择没有变化，无需提交。</p>}
      {revisionChanged&&<p role="alert" className="text-xs text-status-waiting">策略已被修改。请关闭编辑并重新读取，不允许使用旧选择覆盖新版本。</p>}
      {edit.remove?<p>撤销 {edit.worker} 对 {edit.server} 的全部工具授权。</p>:<>
        <label className="block">MCP 服务<NativeSelect value={edit.server} className="w-full" onChange={e=>open(e.target.value,edit.worker)}>{servers.map(s=><option key={s}>{s}</option>)}</NativeSelect></label>
        <label className="block">Agent<NativeSelect value={edit.worker} className="w-full" onChange={e=>open(edit.server,e.target.value)}>{workers.map(w=><option key={w.name} value={w.name}>{w.name}{w.shared?'（团队共享）':''}</option>)}</NativeSelect></label>
        <p>允许调用的工具</p>
        {!scopeAvailable&&<p role="alert">当前服务或 Agent 已不在可授权资源中。</p>}
        {discovery.error?<p role="alert">工具目录读取失败，停止修改。</p>:discovery.isPending?<p>正在读取工具…</p>:<div className="grid gap-2">
          {discovered.map(tool=><label key={tool} className="flex items-center gap-2"><input type="checkbox" checked={edit.tools.includes(tool)} onChange={e=>setEdit(current=>current?{...current,tools:e.target.checked?[...current.tools,tool]:current.tools.filter(t=>t!==tool)}:current)}/><span className="break-all">{tool}</span></label>)}
          {staleTools.map(tool=><label key={tool} className="flex gap-2 text-status-waiting"><input type="checkbox" checked onChange={()=>setEdit(current=>current?{...current,tools:current.tools.filter(t=>t!==tool)}:current)}/>{tool}（目录不再提供，请明确移除）</label>)}
          {!discovered.length&&<p className={muted}>服务端未返回可授权工具。</p>}
        </div>}
      </>}
      {uncertain&&<p role="alert" className="text-xs text-status-waiting">本次状态待核对，请关闭并重新打开，禁止直接重复提交。</p>}
    </Form>}
  </div>;
}
