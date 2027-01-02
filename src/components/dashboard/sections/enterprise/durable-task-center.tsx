'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient, onlineManager } from '@tanstack/react-query';
import { AlertCircle, ArrowLeft, ArrowRight, Clock3, ExternalLink, ListChecks, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SectionHeader } from '@/components/dashboard/section-header';
import { SectionEmptyState } from '@/components/dashboard/section-empty-state';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { hashForSection, resolveHash } from '@/lib/nav-hash';
import { ApiError } from '@/lib/api-error';
import {
  durableRunLabels, isDurableRunActive, soloDevApi, soloDevError, soloProjectNamePattern, statusLabels,
  type DurableRunStatus, type TaskCenterFilter, type TaskCenterRun, type TaskCenterKind,
} from '@/lib/solo-dev-api';
import { formatTime } from '../solo-dev/solo-dev-ui';
import {TaskCenterCapacity} from './task-center-capacity';
import {CollaborationTaskDetail} from './collaboration-task-detail';

const section = 'durable-task-center';
const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const terminalAuthError = (err: unknown) => err instanceof ApiError && [401, 403, 404, 405].includes(err.status);
const accessDenied = (err: unknown) => err instanceof ApiError && [401, 403].includes(err.status);
const knownRejection = (err: unknown) => err instanceof ApiError && [400, 401, 403, 404, 405, 409, 413, 422].includes(err.status);
const selectClass = 'h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm';
type RunSelection = { project: string; requirement: string; run: string; actor?: string;kind:TaskCenterKind };
type FilterDraft = { project: string; status: string; actor: string;kind:''|TaskCenterKind };
const initialFilter: FilterDraft = { project: '*', status: '', actor: '',kind:'' };
const scopeKey = (identity: string) => ['solo-dev-task-center', identity] as const;
const selectionKey = (s: RunSelection) => JSON.stringify([s.project, s.requirement, s.run,s.kind]);

function readSelection(): RunSelection | null {
  if (typeof window === 'undefined') return null;
  const route = resolveHash(window.location.hash.replace(/^#/, ''), id => id === section);
  if (route?.section !== section) return null;
  const project = route.params?.get('project');
  const requirement = route.params?.get('requirement') ?? '';
  const run = route.params?.get('run') ?? '';
  const kind=route.params?.get('kind')??'solo_dev';
  if (project === null || project === undefined || (project !== '' && !soloProjectNamePattern.test(project))
      || !idPattern.test(requirement) || !idPattern.test(run)||!['solo_dev','solo_dev_collaboration'].includes(kind)||(kind==='solo_dev_collaboration'&&!project)) return null;
  return { project, requirement, run,kind:kind as TaskCenterKind };
}

function writeSelection(selection: RunSelection | null) {
  if (typeof window === 'undefined') return;
  if (window.location.hash && resolveHash(window.location.hash.replace(/^#/, ''), id => id === section)?.section !== section) return;
  const query = selection ? '?' + new URLSearchParams({ project: selection.project, requirement: selection.requirement, run: selection.run,...(selection.kind==='solo_dev_collaboration'?{kind:selection.kind}:{}) }) : '';
  const hash = '#' + hashForSection(section) + query;
  if (window.location.hash !== hash) window.history.replaceState(window.history.state, '', hash);
}

function Status({ status }: { status: DurableRunStatus }) {
  const tone = status === 'succeeded' ? 'border-status-done/40 text-status-done'
    : status === 'failed' ? 'border-status-failed/40 text-status-failed'
      : status === 'needs_review' || status === 'queued' ? 'border-status-waiting/40 text-status-waiting'
        : status === 'running' ? 'border-status-running/40 text-status-running' : '';
  return <Badge variant="outline" className={'whitespace-nowrap ' + tone}>{durableRunLabels[status]}</Badge>;
}

function ReadError({ error }: { error: unknown }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md border border-status-failed/30 bg-status-failed/5 p-3 text-xs leading-5 text-status-failed">
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <span>无法确认服务端数据：{soloDevError(error)}。操作已暂停。{accessDenied(error) ? ' 授权失效，已隐藏此前读取的受保护记录。' : ' 已展示记录仅为上次读回。'}
        {error instanceof ApiError && [404, 405].includes(error.status) && ' 请核对 Controller 版本或任务所在项目。'}
        {error instanceof ApiError && error.status === 503 && ' 如全部项目扫描受限，可以按明确项目查询。'}
      </span>
    </div>
  );
}

function Detail({ identity, selection, close }: { identity: string; selection: RunSelection; close: () => void }) {
  const client = useQueryClient();
  const { project, requirement, run } = selection;
  const detailKey = [...scopeKey(identity), 'detail', project, requirement, run];
  const historyKey = [...scopeKey(identity), 'history', project, requirement];
  const detail = useQuery({
    queryKey: detailKey, queryFn: ({ signal }) => soloDevApi.durableRun(requirement, run, project, signal),
    retry: false, staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: 'always',
    refetchInterval: q => q.state.error && terminalAuthError(q.state.error) ? false : q.state.data && isDurableRunActive(q.state.data) ? 2000 : 5000,
  });
  const history = useQuery({
    queryKey: historyKey, queryFn: ({ signal }) => soloDevApi.durableRuns(requirement, project, signal),
    retry: false, staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: 'always',
    refetchInterval: q => q.state.error && terminalAuthError(q.state.error) ? false : 5000,
  });
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<{ text: string; warning?: boolean } | null>(null);
  const lock = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: scopeKey(identity) }),
      client.invalidateQueries({ queryKey: ['solo-dev','durable-runs'], predicate: q => q.queryKey[4] === project && q.queryKey[5] === requirement }),
    ]);
  };
  const cancel = useMutation({
    mutationFn: () => soloDevApi.cancelDurableRun(requirement, run, project),
    retry: false, networkMode: 'always',
    onSuccess: async (receipt) => {
      if (mounted.current) setNotice({ text: '收到服务端取消回执：' + durableRunLabels[receipt.status] + '。将重新查询同一运行编号确认状态。' });
      await refresh();
    },
    onError: async (error) => {
      if (mounted.current) setNotice({ warning: true, text: knownRejection(error)
        ? '取消请求被拒绝：' + soloDevError(error)
        : '取消回执未确认。请查询原运行，不自动重发，不将断线视为已取消。' });
      await refresh();
    },
    onSettled: () => { lock.current = false; },
  });
  const record = accessDenied(detail.error) ? undefined : detail.data;
  const historyRecords = accessDenied(detail.error) || accessDenied(history.error) ? undefined : history.data;
  const authoritative = detail.isSuccess && !detail.isError && !detail.isFetching && !detail.isPaused;
  const canCancel = authoritative && record && isDurableRunActive(record) && !record.cancelRequested && !cancel.isPending;
  const requestCancel = () => {
    if (!canCancel || lock.current || !onlineManager.isOnline()) return;
    lock.current = true;
    setConfirm(false);
    setNotice(null);
    cancel.mutate();
  };
  const ticketHash = '#' + hashForSection('solo-dev') + '?' + new URLSearchParams({ project, ticket: requirement });
  return (
    <Sheet open onOpenChange={open => { if (!open) close(); }}>
      <SheetContent side="right" className="overflow-y-auto sm:max-w-xl">
        <SheetHeader className="border-b">
          <SheetTitle>后台运行详情</SheetTitle>
          <SheetDescription>运行编号、当前执行状态与同工单的服务端历史记录。不是外部 CLI/Git 或生产发布记录。</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="break-all text-xs">{run}</code>
            <Button size="sm" variant="outline" disabled={detail.isFetching || history.isFetching} onClick={() => { void refresh(); }}><RefreshCw className="size-3.5" /> 刷新详情</Button>
          </div>
          {detail.isPending && <p className="text-xs text-muted-foreground">读取运行详情…</p>}
          {detail.isError && <ReadError error={detail.error} />}
          {detail.isPaused && <p role="status" className="text-xs text-status-waiting">连接不可用，详情为上次读取，暂停操作。</p>}
          {notice && <p role={notice.warning ? 'alert' : 'status'} className={'rounded-md border p-3 text-xs ' + (notice.warning ? 'text-status-waiting' : 'text-muted-foreground')}>{notice.text}</p>}
          {record && (
            <section aria-label="运行属性" className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2"><Status status={record.status} /> <span className="text-xs text-muted-foreground">尝试 {record.attempt}/{record.maxAttempts} · 已推进 {record.stepsCompleted} 步</span></div>
              <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-2 gap-y-3 text-xs">
                <dt className="text-muted-foreground">项目</dt><dd className="break-all">{project || '默认项目'}</dd>
                <dt className="text-muted-foreground">工单编号</dt><dd className="break-all font-mono">{requirement}</dd>
                <dt className="text-muted-foreground">发起人</dt><dd className="break-all">{record.actor || selection.actor || '详情接口未提供'}</dd>
                <dt className="text-muted-foreground">工单状态</dt><dd>{statusLabels[record.requirementStatus]}</dd>
                <dt className="text-muted-foreground">提交时间</dt><dd>{formatTime(record.createdAt)}</dd>
                <dt className="text-muted-foreground">开始时间</dt><dd>{record.startedAt ? formatTime(record.startedAt) : '尚未开始'}</dd>
                <dt className="text-muted-foreground">更新时间</dt><dd>{formatTime(record.updatedAt)}</dd>
                <dt className="text-muted-foreground">结束时间</dt><dd>{record.finishedAt ? formatTime(record.finishedAt) : '尚未结束'}</dd>
                <dt className="text-muted-foreground">Trace ID</dt><dd>服务端未提供（运行编号不等于 Trace ID）</dd>
              </dl>
              {record.error && <div className="whitespace-pre-wrap break-words rounded-md bg-status-failed/5 p-3 text-xs text-status-failed">{record.error}</div>}
              {record.skillPublicationPending && <p className="text-xs text-status-waiting">技能草稿已持久化，尚未发布共享技能库。</p>}
              {record.status === 'needs_review' && <p className="text-xs text-status-waiting">待人工核对，不应自动重试。</p>}
              {record.cancelRequested && isDurableRunActive(record) && <p className="text-xs text-status-waiting">取消已请求，等待后台确认。</p>}
              <div className="flex flex-wrap gap-2 border-t pt-3">
                <Button asChild size="sm" variant="outline"><a href={ticketHash}>打开工单 <ExternalLink className="size-3" /></a></Button>
                {isDurableRunActive(record) && !record.cancelRequested && (
                  <Button size="sm" variant="outline" disabled={!canCancel} onClick={() => setConfirm(true)}>请求取消运行</Button>
                )}
              </div>
              {confirm && (
                <div className="space-y-2 rounded-md border border-status-waiting/40 p-3 text-xs">
                  <p>取消停止该运行后续推进，已持久化的检查点不会自动回滚。确认后仍需查看服务端结果。</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>返回</Button>
                    <Button size="sm" variant="destructive" disabled={!canCancel} onClick={requestCancel}>确认取消运行</Button>
                  </div>
                </div>
              )}
            </section>
          )}
          <section aria-label="工单运行历史" className="space-y-2">
            <h3 className="text-sm font-semibold">同工单运行历史</h3>
            {history.isPending && <p className="text-xs text-muted-foreground">读取历史…</p>}
            {history.isError && <ReadError error={history.error} />}
            {history.isPaused && <p role="status" className="text-xs text-status-waiting">历史记录可能不是最新。</p>}
            {historyRecords && historyRecords.length === 0 && !history.isError ? <p className="text-xs text-muted-foreground">服务端暂无运行历史。</p> : null}
            <ol className="space-y-2">
              {historyRecords?.map(item => <li key={item.id} className="space-y-1.5 rounded-md border p-3 text-xs" aria-current={item.id === run ? 'true' : undefined}>
                <div className="flex flex-wrap items-center gap-2"><Status status={item.status} /> {item.id === run && <span className="text-muted-foreground">当前运行</span>}</div>
                <code className="block break-all">{item.id}</code>
                <span className="text-muted-foreground">{formatTime(item.createdAt)} · 尝试 {item.attempt}/{item.maxAttempts} · {item.stepsCompleted} 步</span>
                {item.error && <p className="break-words text-status-failed">{item.error}</p>}
              </li>)}
            </ol>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export default function DurableTaskCenter() {
  const username = useAgentTeamsStore(s => s.sessionUser);
  const mode = useAgentTeamsStore(s => s.sessionMode);
  const controller = useAgentTeamsStore(s => s.controllerUrl);
  const level = useAgentTeamsStore(s => s.userLevel);
  const enterprise = useAgentTeamsStore(s => s.enterpriseEnabled);
  // Account/backend changes remount the entire view: never expose stale rows
  // or send a write from a previous screen under a new session.
  let controllerScope = 'configured-controller';
  try { const url = new URL(controller); controllerScope = url.origin + url.pathname; } catch { /* configured server origin */ }
  const identity = JSON.stringify([mode, username, controllerScope]);
  if (!username || level !== 3 || !enterprise) return <p role="alert" className="rounded-md border p-4 text-sm text-muted-foreground">此页面仅面向已验证的企业管理员。</p>;
  return <AuthorizedTaskCenter key={identity} identity={identity} />;
}

function AuthorizedTaskCenter({ identity }: { identity: string }) {
  const [draft, setDraft] = useState<FilterDraft>(initialFilter);
  const [applied, setApplied] = useState<TaskCenterFilter>({ limit: 50 });
  const [cursorStack, setCursorStack] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursorStack[cursorStack.length - 1];
  const [selection, setSelection] = useState<RunSelection | null>(readSelection);
  const [filterError, setFilterError] = useState('');
  const projects = useQuery({ queryKey: [...scopeKey(identity),'projects'], queryFn: soloDevApi.projects, retry: false, staleTime: 30000 });
  const list = useQuery({
    queryKey: [...scopeKey(identity), 'list', applied, cursor],
    queryFn: ({ signal }) => soloDevApi.taskCenter({ ...applied, cursor }, signal),
    retry: false, staleTime: 0, refetchOnWindowFocus: 'always', refetchOnMount: 'always',
    refetchInterval: q => q.state.error && terminalAuthError(q.state.error) ? false : 5000,
  });
  const page = accessDenied(list.error) ? undefined : list.data;
  const fresh = list.isSuccess && !list.isError && !list.isFetching && !list.isPaused;
  useEffect(() => {
    const fn = () => setSelection(readSelection());
    window.addEventListener('hashchange', fn);
    return () => window.removeEventListener('hashchange', fn);
  }, []);

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const actor = draft.actor.trim();
    if (new TextEncoder().encode(actor).length > 256) { setFilterError('发起人筛选最多 256 字节。'); return; }
    setFilterError('');
    const next: TaskCenterFilter = { limit: 50, ...(draft.project === '*' ? {} : { project: draft.project }),
      ...(draft.status ? { status: draft.status as DurableRunStatus } : {}), ...(actor ? { actor } : {}),...(draft.kind?{kind:draft.kind}:{}) };
    setApplied(next);
    setCursorStack([undefined]);
  };
  const reset = () => { setDraft(initialFilter); setApplied({ limit: 50 }); setCursorStack([undefined]); setFilterError(''); };
  const open = (row: TaskCenterRun) => {
    const next = { project: row.project, requirement: row.requirementId, run: row.id, actor: row.actor,kind:row.kind };
    setSelection(next); writeSelection(next);
  };
  const close = () => { setSelection(null); writeSelection(null); };
  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader title="后台任务中心" description="统一查看一人团队嵌入运行与 Agent Loop 后台任务，项目/发起人/类型精确筛选；原工作台和交付入口保留。" onRefresh={() => { void list.refetch(); }} isRefreshing={list.isFetching} />
      <TaskCenterCapacity key={JSON.stringify([identity,applied.project])} identity={identity} project={applied.project}/>
      {page && <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3 text-xs">
        <Badge variant="outline">{page.scope === 'all' ? '全部项目' : (applied.project || '默认项目')}</Badge>
        <Badge variant="outline">{page.storage === 'postgresql' ? 'PostgreSQL 持久化' : 'OSS 文档持久化'}</Badge>
        <span className="text-muted-foreground">{page.globalAdmissionEnforced ? '服务端启用跨项目准入控制' : '服务端未启用全局准入控制'}</span>
        {!fresh && <span className="text-status-waiting">当前记录正在核对或未刷新</span>}
        <span className="ml-auto text-muted-foreground">本页 {page.runs.length} 条 · 非全局统计</span>
      </div>}
      <form onSubmit={apply} aria-label="后台任务筛选" className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,.9fr)_minmax(0,1.2fr)_auto]">
        <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">项目
          <select className={selectClass} value={draft.project} onChange={e => setDraft(d => ({ ...d, project: e.target.value }))}>
            <option value="*">全部项目</option><option value="">默认项目</option>
            {projects.data?.projects?.filter(p => soloProjectNamePattern.test(p.name)).map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">运行状态
          <select className={selectClass} value={draft.status} onChange={e => setDraft(d => ({ ...d, status: e.target.value }))}>
            <option value="">全部状态</option>{Object.entries(durableRunLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">任务类型
          <select className={selectClass} value={draft.kind} onChange={e=>setDraft(d=>({...d,kind:e.target.value as FilterDraft['kind']}))}><option value="">全部类型</option><option value="solo_dev">嵌入运行</option><option value="solo_dev_collaboration">Agent Loop</option></select>
        </label>
        <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">发起人（精确）
          <Input className="h-9" value={draft.actor} onChange={e => setDraft(d => ({ ...d, actor: e.target.value }))} placeholder="服务端记录的发起人" />
        </label>
        <div className="flex items-end gap-2"><Button type="submit" size="sm" className="h-9">查询</Button><Button type="button" size="sm" variant="outline" className="h-9" onClick={reset}>重置</Button></div>
        {filterError && <p role="alert" className="col-span-full text-xs text-status-failed">{filterError}</p>}
        {projects.isError && <p className="col-span-full text-xs text-status-waiting">项目名称暂不可读；仍可查询全部或默认项目。</p>}
      </form>
      {list.isPending && <p role="status" className="text-sm text-muted-foreground">读取后台任务…</p>}
      {list.isError && <ReadError error={list.error} />}
      {list.isPaused && <p role="status" className="text-xs text-status-waiting">当前连接不可用，列表为上次读取。</p>}
      {page && page.runs.length === 0 && !list.isError && <SectionEmptyState icon={ListChecks} title="当前筛选下暂无后台运行。" />}
      {page && page.runs.length > 0 && (
        <div role="region" aria-label="后台运行列表（可横向滚动）" tabIndex={0} className="max-w-full overflow-x-auto rounded-lg border outline-offset-2">
          <Table className="min-w-[720px] table-fixed text-xs">
            <TableHeader><TableRow className="bg-muted/40">
              <TableHead className="w-[20%]">任务类型 / 运行编号</TableHead><TableHead className="w-[14%]">项目 / 工单</TableHead>
              <TableHead className="w-[14%]">发起人</TableHead><TableHead className="w-[15%] text-center">状态</TableHead>
              <TableHead className="w-[10%] text-center">尝试 / 步数</TableHead><TableHead className="w-[20%]">提交 / 更新</TableHead>
              <TableHead className="w-[10%] text-center">操作</TableHead>
            </TableRow></TableHeader>
            <TableBody>{page.runs.map(row => (
              <TableRow key={JSON.stringify([row.project,row.id])} className="align-middle">
                <TableCell className="space-y-0.5 py-2"><Badge variant="secondary">{row.kind==='solo_dev_collaboration'?'Agent Loop':'嵌入运行'}</Badge><code className="block truncate" title={row.id}>{row.id}</code></TableCell>
                <TableCell className="space-y-0.5"><span className="block truncate" title={row.project || '默认项目'}>{row.project || '默认项目'}</span><span className="block truncate text-muted-foreground" title={row.requirementId}>{row.requirementId}</span></TableCell>
                <TableCell className="truncate" title={row.actor}>{row.actor}</TableCell>
                <TableCell className="text-center"><Status status={row.status} />{row.cancelRequested&&isDurableRunActive(row)&&<span className="mt-0.5 block text-[11px] text-status-waiting">取消待确认</span>}{row.skillPublicationPending && <span className="mt-0.5 block text-[11px] text-status-waiting">技能草稿</span>}</TableCell>
                <TableCell className="text-center">{row.attempt}/{row.maxAttempts} · {row.stepsCompleted} {row.kind==='solo_dev_collaboration'?'角色':'步'}</TableCell>
                <TableCell className="space-y-0.5"><span className="block whitespace-nowrap">{formatTime(row.createdAt)}</span><span className="block whitespace-nowrap text-muted-foreground">{formatTime(row.updatedAt)}</span></TableCell>
                <TableCell className="text-center"><Button size="sm" variant="ghost" disabled={!fresh} onClick={() => open(row)} aria-label={'查看运行 ' + row.id}>详情</Button></TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        </div>
      )}
      {page && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><Clock3 className="size-3" /> 第 {cursorStack.length} 页 · 按服务端游标翻页</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={cursorStack.length === 1 || list.isFetching} onClick={() => setCursorStack(s => s.slice(0,-1))}><ArrowLeft className="size-3" /> 上一页</Button>
          <Button size="sm" variant="outline" disabled={!fresh || !page.nextCursor || page.nextCursor === cursor} onClick={() => { if (page.nextCursor) setCursorStack(s => [...s, page.nextCursor]); }}>下一页 <ArrowRight className="size-3" /></Button>
        </div>
      </div>}
      {selection&&(selection.kind==='solo_dev_collaboration'?<CollaborationTaskDetail key={selectionKey(selection)} identity={identity} selection={selection} close={close}/>:<Detail key={selectionKey(selection)} identity={identity} selection={selection} close={close}/>)}
    </div>
  );
}
