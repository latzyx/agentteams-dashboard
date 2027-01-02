'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, Boxes, CheckCircle2, CircleAlert, Cloud, GitBranch, Inbox,
  LayoutList, ListChecks, LoaderCircle, MessageSquareText, Play, Plus, Rocket, Search,
  Send, Server, Settings, SlidersHorizontal, Sparkles, SquareKanban, TestTube2,
  Workflow, Wrench, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Sheet, SheetContent, SheetDescription } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { ListPagination, useListPagination } from '@/components/dashboard/list-pagination';
import { SectionEmptyState } from '@/components/dashboard/section-empty-state';
import { SectionHeader } from '@/components/dashboard/section-header';
import {
  soloDevApi, soloDevError, soloProjectNamePattern, sourceLabels, statusLabels,
  type RequirementStatus, type SoloRequirement,
} from '@/lib/solo-dev-api';
import { Form } from '../enterprise/shared';
import { RefinePanel } from './refine-panel';
import { RuntimeConfigPanel } from './runtime-config-panel';
import { StatusPill } from './status-pill';
import { SystemEnvironmentPanel } from './system-environment-panel';
import { TicketDetail } from './ticket-detail';
import {AgentLoopWorkspace} from './agent-loop-workspace';
import {useScopedWorkbenchRequirement} from './use-scoped-workbench-requirement';
import {collaborationPilot} from './model-collaboration-panel';
import { readSoloDevLocation, writeSoloDevLocation } from './solo-dev-location';
import {
  chip, countStages, formatTime, matchStage, meta, muted, panel,
  panelHead, STAGE_FILTERS, stageOf, type StageID,
} from './solo-dev-ui';

const ACTIVE_STATUSES: RequirementStatus[] = ['intake', 'planned', 'working', 'verifying', 'delivered', 'awaiting_review', 'approved_for_delivery'];

type SortBy = 'updated' | 'created' | 'priority';
type WorkspaceView = 'tickets' | 'environment' | 'skills' | 'refine' | 'learning' | 'settings';
type TicketView = 'list' | 'board';

const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

const STAGE_META: Record<StageID, { hint: string; icon: typeof ListChecks; accent: string; dot: string }> = {
  all: { hint: '所有工单', icon: ListChecks, accent: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground' },
  queue: { hint: '待拆解 / 待执行', icon: Inbox, accent: 'bg-status-info/10 text-status-info', dot: 'bg-muted-foreground' },
  sandbox: { hint: '执行与验证记录', icon: TestTube2, accent: 'bg-status-running/10 text-status-running', dot: 'bg-status-running' },
  uat: { hint: '待审核或历史交付记录', icon: Rocket, accent: 'bg-status-info/10 text-status-info', dot: 'bg-status-info' },
  done: { hint: '按服务端记录的流程结束', icon: CheckCircle2, accent: 'bg-status-done/10 text-status-done', dot: 'bg-status-done' },
  blocked: { hint: '阻塞 / 需人工核对', icon: CircleAlert, accent: 'bg-status-failed/10 text-status-failed', dot: 'bg-status-failed' },
};

const BOARD_STAGES = STAGE_FILTERS.filter((f) => f.id !== 'all');

const NAV_ITEMS: { id: WorkspaceView; label: string; icon: typeof ListChecks }[] = [
  { id: 'tickets', label: '工单', icon: ListChecks },
  { id: 'environment', label: '环境与发布', icon: Server },
  { id: 'skills', label: '技能', icon: BookOpen },
  { id: 'refine', label: '精炼实验', icon: Workflow },
  { id: 'learning', label: '学习', icon: Sparkles },
  { id: 'settings', label: '设置', icon: Settings },
];

function parseTags(raw: string, fallbackTitle: string): string[] {
  const fromInput = raw.split(/[\s,，]+/).map((t) => t.trim()).filter(Boolean);
  const source = fromInput.length > 0 ? fromInput : fallbackTitle.split(/[\s,，]+/).filter(Boolean);
  return Array.from(new Set(source)).slice(0, 6);
}

function timeValue(value?: string): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function priorityTone(priority: string): string {
  if (priority === 'P0') return 'text-status-failed';
  if (priority === 'P1') return 'text-status-waiting';
  return 'text-muted-foreground';
}

function navItemClass(active: boolean): string {
  return `relative flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full ${
    active
      ? 'bg-accent font-medium text-foreground before:bg-primary'
      : 'text-muted-foreground before:bg-transparent hover:bg-accent/50 hover:text-foreground'
  }`;
}

function ErrorAlert({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-failed/30 bg-status-failed/5 px-3 py-2.5 text-xs text-status-failed">
      <span className="flex items-center gap-1.5"><CircleAlert className="size-3.5 shrink-0" /> {message}</span>
      {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>重试</Button>}
    </div>
  );
}

const selectClass = 'h-9 rounded-md border border-input bg-background px-2.5 text-sm';

export function SoloDevSection() {
  const client = useQueryClient();
  const [viewMode, setViewMode] = useState('systems');
  const [project, setProject] = useState(() => readSoloDevLocation()?.project ?? '');
  const [selectedId, setSelectedId] = useState(() => readSoloDevLocation()?.ticket ?? '');
  const [presentation,setPresentation]=useState<'workspace'|'drawer'|undefined>(()=>readSoloDevLocation()?.presentation);
  const currentTicket = useRef({project, id:selectedId});
  useEffect(()=>{currentTicket.current={project,id:selectedId};},[project,selectedId]);
  const [pendingExecutions, setPendingExecutions] = useState<Set<string>>(() => new Set());
  const executionLocks = useRef(new Set<string>());
  const [activeTab, setActiveTab] = useState<WorkspaceView>('tickets');
  const [ticketView, setTicketView] = useState<TicketView>('list');

  const [systemDialogOpen, setSystemDialogOpen] = useState(false);
  const [newSystemName, setNewSystemName] = useState('');
  const [sysTitle, setSysTitle] = useState('');
  const [sysBody, setSysBody] = useState('');
  const [sysPriority, setSysPriority] = useState('P1');

  const [ticketSearch, setTicketSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<StageID>('all');
  const [sortBy, setSortBy] = useState<SortBy>('updated');
  const [pageSize, setPageSize] = useState(20);

  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createBody, setCreateBody] = useState('');
  const [createPriority, setCreatePriority] = useState('P1');
  const [createTags, setCreateTags] = useState('');

  const [imText, setImText] = useState('');
  const [imFrom, setImFrom] = useState('@lazy-zyx');
  const [imError, setImError] = useState('');

  const [rating, setRating] = useState('5');
  const [comment, setComment] = useState('');

  useEffect(() => {
    const restoreLocation = () => {
      const location = readSoloDevLocation();
      if (!location) return;
      setProject(location.project);
      setSelectedId(location.ticket);
      setPresentation(location.presentation);
      setActiveTab('tickets');
      setViewMode('systems');
    };
    window.addEventListener('hashchange', restoreLocation);
    return () => window.removeEventListener('hashchange', restoreLocation);
  }, []);

  const projects = useQuery({ queryKey: ['solo-dev', 'projects'], queryFn: soloDevApi.projects, retry: false });
  const overview = useQuery({ queryKey: ['solo-dev', 'overview', project], queryFn: () => soloDevApi.overview(project), retry: false });
  const requirements = useQuery({
    queryKey: ['solo-dev', 'requirements', project],
    queryFn: () => soloDevApi.requirements(project),
    retry: false,
    refetchInterval: (query) => {
      const data = query.state.data as SoloRequirement[] | undefined;
      return data?.some((r) => ACTIVE_STATUSES.includes(r.status)) ? 5000 : false;
    },
  });
  const skills = useQuery({ queryKey: ['solo-dev', 'skills', project], queryFn: () => soloDevApi.skills(project), retry: false });
  const learning = useQuery({ queryKey: ['solo-dev', 'learning', project], queryFn: () => soloDevApi.learning(project), retry: false });
  const binding = useQuery({
    queryKey: ['solo-dev', 'binding', project],
    queryFn: () => soloDevApi.binding(project),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const runtimeConfig = useQuery({ queryKey: ['solo-dev', 'config'], queryFn: soloDevApi.config, retry: false, enabled: !!selectedId });

  const refreshAll = () => client.invalidateQueries({ queryKey: ['solo-dev'] });

  // 用写接口返回的工单即时回填列表缓存：切换详情/推进状态无需等列表重新拉取，
  // 同时仍 invalidate 全量刷新概览与统计，保证与后端口径一致。
  const cacheRequirement = (projectKey: string, req: SoloRequirement) => {
    client.setQueryData<SoloRequirement[]>(['solo-dev', 'requirements', projectKey], (prev) => {
      if (!prev) return [req];
      const existing = prev.find((r) => r.id === req.id);
      if (existing && timeValue(existing.updatedAt) > timeValue(req.updatedAt)) return prev;
      return prev.some((r) => r.id === req.id)
        ? prev.map((r) => (r.id === req.id ? req : r))
        : [req, ...prev];
    });
  };

  const openTicket = (id: string, ticketProject = project) => {
    setSelectedId(id);
    setPresentation(undefined);
    writeSoloDevLocation(ticketProject, id);
    setRating('5');
    setComment('');
  };

  const closeTicket = () => {
    setSelectedId('');
    setPresentation(undefined);
    writeSoloDevLocation(project, '');
  };

  const selectSystem = (next: string) => {
    setViewMode('systems');
    setProject(next);
    setSelectedId('');
    setPresentation(undefined);
    writeSoloDevLocation(next, '');
    setActiveTab('tickets');
    setTicketSearch('');
    setStageFilter('all');
    setSortBy('updated');
    setCreateOpen(false);
  };

  const openSystemDialog = () => {
    setNewSystemName('');
    setSysTitle('');
    setSysBody('');
    setSysPriority('P1');
    setSystemDialogOpen(true);
  };

  const openCreateTicket = () => {
    setCreateTitle('');
    setCreateBody('');
    setCreatePriority('P1');
    setCreateTags('');
    setCreateOpen(true);
  };

  const demo = useMutation({
    mutationFn: (target:string) => soloDevApi.demo(target),
    onSuccess: async (res,target) => {
      await refreshAll();
      if(currentTicket.current.project===target) openTicket(res.secondRequirementId,target);
      toast.success(`示例执行返回记录：技能 ${res.skillName} v${res.skillVersion}，复用 ${res.reuseCount} 次`);
    },
    onError: (err) => toast.error(soloDevError(err)),
  });

  const intake = useMutation({
    mutationFn: (args:{project:string;text:string;from:string}) => soloDevApi.intake({source:'im',from:args.from,text:args.text},args.project),
    onSuccess: (req,args) => {
      cacheRequirement(args.project, req);
      if(currentTicket.current.project===args.project){setImError('');setImText('');openTicket(req.id,args.project);}
      refreshAll();
      toast.success(`IM 工单已接入：${req.title}`);
    },
    onError: (err) => setImError(soloDevError(err)),
  });

  const keyForExecution = (projectKey: string, id: string) => JSON.stringify([projectKey, id]);
  type ExecutionArgs = { project: string; id: string; kind: 'step' | 'run' };
  const execute = useMutation({
    mutationFn: (args: ExecutionArgs) => args.kind === 'step'
      ? soloDevApi.step(args.id, args.project) : soloDevApi.run(args.id, args.project),
    retry: false, networkMode: 'always',
    onSuccess: (req, args) => {
      cacheRequirement(args.project, req);
      refreshAll();
      if (args.kind === 'run') toast.success(req.status === 'needs_human' ? '自修已达上限，需要人工介入' : `工单已推进至「${statusLabels[req.status] ?? req.status}」`);
    },
    onError: (err) => {
      toast.error(soloDevError(err));
      // A transport failure is not proof that the Controller did not mutate.
      // Re-read the server's state rather than automatically replaying a write.
      refreshAll();
    },
    onSettled: (_result, _err, args) => {
      const key = keyForExecution(args.project, args.id);
      executionLocks.current.delete(key);
      setPendingExecutions(prev => { const next = new Set(prev); next.delete(key); return next; });
    },
  });
  const startExecution = (id: string, kind: ExecutionArgs['kind']) => {
    const key = keyForExecution(project, id);
    if (executionLocks.current.has(key)) return;
    executionLocks.current.add(key);
    setPendingExecutions(prev => new Set(prev).add(key));
    execute.mutate({ project, id, kind });
  };
  const executionBusy = (id: string) => pendingExecutions.has(keyForExecution(project, id));
  const feedback = useMutation({
    mutationFn: (args:{id:string;project:string;rating:number;comment:string}) => soloDevApi.feedback(args.id,{rating:args.rating,comment:args.comment},args.project),
    onSuccess: (entry,args) => {
      if(currentTicket.current.project===args.project&&currentTicket.current.id===args.id)setComment('');
      refreshAll();
      toast.success(entry.appliedToSkill ? '服务端记录反馈并标识已应用到技能' : '反馈已记录');
    },
    onError: (err) => toast.error(soloDevError(err)),
  });

  const list = useMemo(() => requirements.data ?? [], [requirements.data]);
  const selectedList = selectedId ? list.find((r) => r.id === selectedId) : undefined;
  const pilotSelected=!!selectedList&&collaborationPilot(selectedList);
  const needsScoped=!!project&&!!selectedId;
  const scoped=useScopedWorkbenchRequirement(project,selectedId,needsScoped);
  const selected=needsScoped?scoped.data:selectedList;
  const effectivePilot=selected?collaborationPilot(selected):pilotSelected;
  const fullWorkbench=!!project&&!!selectedId&&presentation!=='drawer'&&(effectivePilot||presentation==='workspace')&&(!selected||collaborationPilot(selected));
  const switchPresentation=(next:'workspace'|'drawer')=>{setPresentation(next);writeSoloDevLocation(project,selectedId,next);};
  const projectList = useMemo(() => projects.data?.projects ?? [], [projects.data]);
  const currentTeam = project
    ? projectList.find((p) => p.name === project)?.team ?? project
    : projects.data?.defaultTeam;
  const currentSystemLabel = project || '默认系统';
  const skillList = skills.data ?? [];
  const learnList = learning.data ?? [];
  const stats = overview.data?.stats;
  const execution = binding.data?.execution ?? undefined;
  const loading = projects.isFetching || overview.isFetching || requirements.isFetching || skills.isFetching || learning.isFetching;

  const stageCounts = useMemo(() => countStages(list), [list]);

  const searchedTickets = useMemo(() => {
    const keyword = ticketSearch.trim().toLowerCase();
    const matched = list.filter((item) => {
      if (!keyword) return true;
      const haystack = [item.title, item.id, item.body, item.skillName ?? '', ...(item.tags ?? []),
        ...(item.matchedSkills ?? [])].join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
    const sorted = [...matched];
    sorted.sort((a, b) => {
      if (sortBy === 'priority') {
        const diff = (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
        if (diff !== 0) return diff;
        return timeValue(b.updatedAt) - timeValue(a.updatedAt);
      }
      if (sortBy === 'created') return timeValue(b.createdAt) - timeValue(a.createdAt);
      return timeValue(b.updatedAt) - timeValue(a.updatedAt);
    });
    return sorted;
  }, [list, ticketSearch, sortBy]);

  const filteredTickets = useMemo(
    () => searchedTickets.filter((item) => matchStage(item.status, stageFilter)),
    [searchedTickets, stageFilter],
  );

  const pagination = useListPagination(
    filteredTickets,
    pageSize,
    `${project}|${stageFilter}|${ticketSearch}|${sortBy}|${pageSize}`,
  );

  const boardColumns = useMemo(() => {
    const visible = stageFilter === 'all' ? BOARD_STAGES : BOARD_STAGES.filter((f) => f.id === stageFilter);
    return visible.map((stage) => ({
      ...stage,
      items: searchedTickets.filter((item) => stageOf(item.status) === stage.id),
    }));
  }, [searchedTickets, stageFilter]);

  const saveSystem = async () => {
    const name = newSystemName.trim();
    if (!name) throw new Error('请填写系统名称');
    if (!soloProjectNamePattern.test(name)) throw new Error('系统名不合法：3-64 位小写字母、数字、连字符，字母开头');
    if (!sysTitle.trim()) throw new Error('请填写首条工单标题');
    try {
      const req = await soloDevApi.create(
        { title: sysTitle.trim(), body: sysBody.trim(), priority: sysPriority, tags: parseTags('', sysTitle.trim()) },
        name,
      );
      cacheRequirement(name, req);
      setProject(name);
      openTicket(req.id, name);
      setActiveTab('tickets');
      setSystemDialogOpen(false);
      refreshAll();
      toast.success(`系统「${name}」已创建，首条工单已接入`);
    } catch (err) {
      throw new Error(soloDevError(err));
    }
  };

  const saveTicket = async () => {
    if (!createTitle.trim()) throw new Error('请填写工单标题');
    try {
      const req = await soloDevApi.create(
        { title: createTitle.trim(), body: createBody.trim(), priority: createPriority, tags: parseTags(createTags, createTitle.trim()) },
        project,
      );
      cacheRequirement(project, req);
      setCreateOpen(false);
      openTicket(req.id);
      refreshAll();
      toast.success('工单已接入并自动拆解为 4 个角色步骤');
    } catch (err) {
      throw new Error(soloDevError(err));
    }
  };

  const submitIntake = (e: FormEvent) => {
    e.preventDefault();
    if (!imText.trim()) {
      setImError('请填写 IM 消息内容');
      return;
    }
    setImError('');
    intake.mutate({project,text:imText.trim(),from:imFrom.trim()||'@user'});
  };
  const submitFeedback = (e: FormEvent) => {
    e.preventDefault();
    if (selected) feedback.mutate({id:selected.id,project,rating:Number(rating),comment:comment.trim()});
  };

  const navCounts: Partial<Record<WorkspaceView, number>> = {
    tickets: list.length,
    skills: skillList.length,
    learning: learnList.length,
  };

  const quickAction = (item: SoloRequirement, compact: boolean) => {
    if (item.status === 'done' || item.status === 'needs_human') return null;
    const pending = executionBusy(item.id);
    return (
      <Button
        size="sm"
        variant="ghost"
        className={compact ? 'size-6 p-0 text-muted-foreground hover:text-foreground' : 'h-7 px-2 text-xs text-muted-foreground hover:text-foreground'}
        aria-label={`查看执行状态 ${item.title}`}
        title="查看工单执行状态"
        disabled={pending}
        onClick={(e) => {
          e.stopPropagation();
          openTicket(item.id);
        }}
      >
        {pending ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
        {compact ? <span className="sr-only">查看执行状态</span> : <span>查看执行状态</span>}
      </Button>
    );
  };

  if(fullWorkbench){
    if(!selected||!scoped.confirmed)return <section className="space-y-3" aria-label="一人团队独立工作台"><Button variant="ghost" size="sm" onClick={closeTicket}><ArrowLeft className="size-4"/>返回工单清单</Button>{scoped.query.isError?<ErrorAlert message={scoped.denied?'工单访问失效，未展示之前记录。':'当前工单读回失败，暂停操作。'} onRetry={()=>void scoped.query.refetch()}/>:<p role="status" className="text-muted-foreground">正在读取当前工单的权威状态…</p>}</section>;
    return <AgentLoopWorkspace key={JSON.stringify([project,selected.id])} req={selected} project={project} onBack={closeTicket} onDrawer={()=>switchPresentation('drawer')} onRefresh={refreshAll} refreshing={scoped.query.isFetching}/>;
  }

  return (
    <div className="space-y-4 pb-6 text-sm">
      <SectionHeader
        title={`一人团队 · ${currentSystemLabel}`}
        onRefresh={refreshAll}
        isRefreshing={loading}
        meta={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium">{currentSystemLabel}</span>
            {execution ? (
              <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
                <GitBranch className="size-3" /> Git 仓库已绑定
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
                <Cloud className="size-3" /> 云盘工作区
              </Badge>
            )}
            <span className={`hidden items-center gap-1.5 sm:flex ${meta}`}>
              <span>团队 <span className="font-mono text-foreground">{currentTeam ?? '—'}</span></span>
              <span aria-hidden="true">·</span>
              <span>{stats?.reuses ?? 0} 次技能复用</span>
            </span>
          </div>
        }
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => demo.mutate(project)} disabled={demo.isPending}>
              {demo.isPending ? <LoaderCircle className="animate-spin" /> : <Play />} 演示闭环
            </Button>
            <Button size="sm" variant="outline" onClick={openSystemDialog}>
              <Plus /> 新建系统
            </Button>
            <Button size="sm" onClick={openCreateTicket}>
              <Plus /> 提交工单
            </Button>
          </>
        }
      />

      {needsScoped&&!selected&&<div>{scoped.query.isError?<ErrorAlert message={scoped.denied?'工单访问失效，未展示之前记录。':'当前工单读回失败，暂停操作。'} onRetry={()=>void scoped.query.refetch()}/>:<p role="status" className="text-muted-foreground">正在读取当前工单的权威状态…</p>}</div>}
      {projects.error && (
        <ErrorAlert message={soloDevError(projects.error)} onRetry={() => projects.refetch()} />
      )}

      <div className="grid gap-4 lg:grid-cols-[232px_minmax(0,1fr)]">
        {/* 左侧工作区导航：系统切换 + 当前系统功能 + 全局配置（GitLab / Linear 项目侧栏结构） */}
        <aside className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto">
          <div className={`${panel} overflow-hidden`}>
            <nav aria-label="系统列表" className="py-2">
              <div className="px-3 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">系统</div>
              <button
                type="button"
                aria-label="系统 默认系统"
                aria-pressed={!project}
                onClick={() => selectSystem('')}
                className={navItemClass(!project && viewMode !== 'config')}
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
                  <Cloud className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">默认系统</span>
                  <span className="block truncate text-xs font-normal text-muted-foreground">{projects.data?.defaultTeam ?? 'default'}</span>
                </span>
              </button>
              {projectList.map((p) => {
                const active = project === p.name && viewMode !== 'config';
                return (
                  <button
                    key={p.name}
                    type="button"
                    aria-label={`系统 ${p.name}`}
                    aria-pressed={active}
                    onClick={() => selectSystem(p.name)}
                    className={navItemClass(active)}
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
                      <Boxes className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{p.name}</span>
                      <span className="block truncate text-xs font-normal text-muted-foreground">{p.team}</span>
                    </span>
                  </button>
                );
              })}
            </nav>

            <nav aria-label="系统功能" className="border-t py-2">
              <div className="px-3 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">{currentSystemLabel}</div>
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = viewMode !== 'config' && activeTab === item.id;
                const count = navCounts[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => { setViewMode('systems'); setActiveTab(item.id); }}
                    className={navItemClass(active)}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {count !== undefined && (
                      <span className="text-xs font-normal tabular-nums text-muted-foreground">{count}</span>
                    )}
                  </button>
                );
              })}
            </nav>

            <nav aria-label="全局配置" className="border-t py-2">
              <button
                type="button"
                aria-pressed={viewMode === 'config'}
                onClick={() => setViewMode(viewMode === 'config' ? 'systems' : 'config')}
                className={navItemClass(viewMode === 'config')}
              >
                <SlidersHorizontal className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">运行配置（全局）</span>
              </button>
            </nav>
          </div>
        </aside>

        <div className="min-w-0 space-y-4">
          {viewMode === 'config' ? (
            <div className="space-y-4">
              <section className={`${panel} space-y-1 p-4`} aria-label="运行配置说明">
                <h2 className="flex items-center gap-2 text-base font-semibold">
                  <SlidersHorizontal className="size-4 text-muted-foreground" /> 运行配置（全局）
                </h2>
                <p className={muted}>
                  部署级执行层与技能精炼配置，对所有系统生效；优先级为「后台已配置 &gt; 环境变量 &gt; 默认」，保存后热生效。
                </p>
              </section>
              <RuntimeConfigPanel />
            </div>
          ) : activeTab === 'tickets' ? (
            <div className="space-y-4">
              {/* 工单阶段流水线：点击阶段即筛选，替代占屏的阶段大卡（GitLab Pipeline / Argo CD 阶段条） */}
              <section className={`${panel} overflow-hidden`} aria-label="工单阶段">
                <div role="group" aria-label="阶段筛选" className="flex divide-x overflow-x-auto">
                  {STAGE_FILTERS.map((f) => {
                    const stageMeta = STAGE_META[f.id];
                    const Icon = stageMeta.icon;
                    const active = stageFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        aria-pressed={active}
                        aria-label={`${f.label} ${stageCounts[f.id]}`}
                        title={stageMeta.hint}
                        onClick={() => setStageFilter(f.id)}
                        className={`relative flex min-w-[136px] flex-1 items-center gap-2.5 px-4 py-3 text-left transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 ${
                          active
                            ? 'bg-accent/60 after:bg-primary'
                            : 'after:bg-transparent hover:bg-accent/35'
                        }`}
                      >
                        <span className={`flex size-8 shrink-0 items-center justify-center rounded-md ${stageMeta.accent}`}>
                          <Icon className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <span className={`size-1.5 shrink-0 rounded-full ${stageMeta.dot}`} />
                            <span className="truncate">{f.label}</span>
                          </span>
                          <span className="block text-lg leading-tight font-semibold tabular-nums">{stageCounts[f.id]}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 工单清单：列表 / 看板双视图，行内可直接推进下一步 */}
              <section className={panel} aria-label="工单清单">
                <div className={`${panelHead} gap-y-2`}>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-medium">工单清单 ({list.length})</h3>
                    {filteredTickets.length !== list.length && (
                      <Badge variant="secondary" className="font-normal">筛选出 {filteredTickets.length} 条</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div role="group" aria-label="视图切换" className="flex gap-0.5 rounded-md border border-border/60 p-0.5">
                      <Button
                        size="sm"
                        variant={ticketView === 'list' ? 'secondary' : 'ghost'}
                        className="h-7 px-2 text-xs"
                        aria-pressed={ticketView === 'list'}
                        onClick={() => setTicketView('list')}
                      >
                        <LayoutList className="size-3.5" /> 列表
                      </Button>
                      <Button
                        size="sm"
                        variant={ticketView === 'board' ? 'secondary' : 'ghost'}
                        className="h-7 px-2 text-xs"
                        aria-pressed={ticketView === 'board'}
                        onClick={() => setTicketView('board')}
                      >
                        <SquareKanban className="size-3.5" /> 看板
                      </Button>
                    </div>
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={ticketSearch}
                        onChange={(e) => setTicketSearch(e.target.value)}
                        placeholder="搜索标题、标签、编号或技能"
                        aria-label="搜索工单"
                        className="h-9 w-56 rounded-md pl-8 text-sm"
                      />
                    </div>
                    <NativeSelect
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortBy)}
                      aria-label="排序方式"
                      className={`${selectClass} w-32`}
                    >
                      <option value="updated">按更新时间</option>
                      <option value="created">按创建时间</option>
                      <option value="priority">按优先级</option>
                    </NativeSelect>
                    {ticketView === 'list' && (
                      <NativeSelect
                        value={String(pageSize)}
                        onChange={(e) => setPageSize(Number(e.target.value))}
                        aria-label="每页条数"
                        className={`${selectClass} w-28`}
                      >
                        <option value="10">10 条/页</option>
                        <option value="20">20 条/页</option>
                        <option value="50">50 条/页</option>
                      </NativeSelect>
                    )}
                  </div>
                </div>

                {requirements.error ? (
                  <div className="p-4">
                    <ErrorAlert message={soloDevError(requirements.error)} onRetry={() => requirements.refetch()} />
                  </div>
                ) : requirements.isFetching && !requirements.data ? (
                  <div className="space-y-2 p-4">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                ) : list.length === 0 ? (
                  <SectionEmptyState
                    icon={ListChecks}
                    title="这个系统还没有工单"
                    description="提交第一条工单，系统记录分析、执行和检查证据；发布和安装不由工单阶段证明。"
                    action={{ label: '提交第一条工单', onClick: openCreateTicket }}
                  />
                ) : filteredTickets.length === 0 ? (
                  <SectionEmptyState
                    icon={Search}
                    title="没有符合当前搜索或筛选条件的工单"
                    description="调整搜索关键字，或切换到其他阶段再看看。"
                    action={{ label: '清除筛选', onClick: () => { setTicketSearch(''); setStageFilter('all'); } }}
                  />
                ) : ticketView === 'board' ? (
                  <div role="region" aria-label="工单看板" className="flex items-start gap-3 overflow-x-auto p-3">
                    {boardColumns.map((column) => {
                      const stageMeta = STAGE_META[column.id];
                      const Icon = stageMeta.icon;
                      return (
                        <div key={column.id} className="flex min-w-[210px] flex-1 flex-col rounded-lg border bg-muted/20">
                          <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
                            <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                              <span className="truncate">{column.label}</span>
                            </span>
                            <span className="text-xs tabular-nums text-muted-foreground">{column.items.length}</span>
                          </div>
                          <div className="flex flex-col gap-2 p-2">
                            {column.items.length === 0 ? (
                              <p className="rounded-md border border-dashed px-3 py-5 text-center text-xs text-muted-foreground">暂无工单</p>
                            ) : column.items.map((item) => (
                              <article key={item.id} className="space-y-2 rounded-lg border bg-card p-3 shadow-xs transition-colors hover:border-foreground/20">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-mono text-xs text-muted-foreground">{item.id}</span>
                                  <span className={`font-mono text-xs font-semibold ${priorityTone(item.priority)}`}>{item.priority}</span>
                                </div>
                                <button
                                  type="button"
                                  aria-label={`工单 ${item.title}`}
                                  onClick={() => openTicket(item.id)}
                                  className="block w-full text-left text-sm leading-snug font-medium hover:text-primary hover:underline"
                                >
                                  {item.title}
                                </button>
                                {((item.tags ?? []).length > 0 || (item.matchedSkills ?? []).length > 0) && (
                                  <div className="flex flex-wrap gap-1">
                                    {(item.tags ?? []).slice(0, 3).map((t) => (
                                      <span key={t} className={chip}>{t}</span>
                                    ))}
                                    {(item.matchedSkills ?? []).slice(0, 1).map((name) => (
                                      <span key={name} className="inline-flex items-center gap-1 rounded-full bg-status-done/10 px-1.5 py-0.5 text-xs text-status-done">
                                        <Sparkles className="size-3" /> {name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                <div className="flex items-center justify-between gap-2 pt-0.5 text-xs text-muted-foreground">
                                  <span className="tabular-nums">{formatTime(item.updatedAt)}</span>
                                  {quickAction(item, true)}
                                </div>
                              </article>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="h-10 pl-4">工单</TableHead>
                          <TableHead className="h-10">状态</TableHead>
                          <TableHead className="h-10">优先级</TableHead>
                          <TableHead className="h-10">来源</TableHead>
                          <TableHead className="h-10">更新时间</TableHead>
                          <TableHead className="h-10 pr-4 text-right">下一步</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {pagination.items.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="max-w-md py-3 pl-4 whitespace-normal">
                              <button
                                type="button"
                                aria-label={`工单 ${item.title}`}
                                onClick={() => openTicket(item.id)}
                                className="block max-w-full truncate text-left font-medium hover:text-primary hover:underline"
                              >
                                {item.title}
                              </button>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                <span className="font-mono">{item.id}</span>
                                {(item.tags ?? []).slice(0, 3).map((t) => (
                                  <span key={t} className={chip}>{t}</span>
                                ))}
                                {(item.matchedSkills ?? []).slice(0, 2).map((name) => (
                                  <span key={name} className="inline-flex items-center gap-1 rounded-full bg-status-done/10 px-1.5 py-0.5 text-xs text-status-done">
                                    <Sparkles className="size-3" /> {name}
                                  </span>
                                ))}
                                {item.refineRole && (
                                  <span className={chip}>探针 · {item.refineRole}</span>
                                )}
                              </div>
                            </TableCell>
                            <TableCell className="py-3">
                              <StatusPill status={item.status} label={statusLabels[item.status]} />
                            </TableCell>
                            <TableCell className="py-3">
                              <span className={`font-mono text-xs font-semibold ${priorityTone(item.priority)}`}>{item.priority}</span>
                            </TableCell>
                            <TableCell className="py-3 text-xs text-muted-foreground">
                              {sourceLabels[item.source] ?? item.source}
                            </TableCell>
                            <TableCell className="py-3 text-xs tabular-nums whitespace-nowrap text-muted-foreground">
                              {formatTime(item.updatedAt)}
                            </TableCell>
                            <TableCell className="py-3 pr-4 text-right">
                              {quickAction(item, false) ?? <span className="text-xs text-muted-foreground">—</span>}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    <div className="border-t px-4">
                      <ListPagination
                        page={pagination.page}
                        totalPages={pagination.totalPages}
                        totalItems={filteredTickets.length}
                        label="工单"
                        onChange={pagination.onChange}
                      />
                    </div>
                  </>
                )}
              </section>
            </div>
          ) : activeTab === 'environment' ? (
            <SystemEnvironmentPanel
              project={project}
              systemLabel={currentSystemLabel}
              requirements={list}
              onOpenGlobalConfig={() => setViewMode('config')}
              onStageSelect={(stage) => {
                setStageFilter(stage);
                setActiveTab('tickets');
              }}
            />
          ) : activeTab === 'skills' ? (
            <section className={panel} aria-label="技能库">
              <div className={panelHead}>
                <div className="flex items-center gap-2">
                  <BookOpen className="size-4 text-muted-foreground" />
                  <h3 className="text-sm font-medium">技能库</h3>
                  <Badge variant="secondary" className="font-normal">{skillList.length}</Badge>
                </div>
                <span className={meta}>
                  沉淀到团队 <span className="font-mono text-foreground">{currentTeam ?? '—'}</span>
                </span>
              </div>
              {skills.error ? (
                <div className="p-4">
                  <ErrorAlert message={soloDevError(skills.error)} onRetry={() => skills.refetch()} />
                </div>
              ) : skills.isFetching && !skills.data ? (
                <div className="space-y-3 p-4">
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-20 w-full" />
                </div>
              ) : skillList.length === 0 ? (
                <SectionEmptyState
                  icon={BookOpen}
                  title="还没有沉淀的技能"
                  description={`项目可以保留经验和技能草稿，目标团队 ${currentTeam ?? '—'}。`}
                />
              ) : (
                <ul className="divide-y">
                  {skillList.map((sk) => (
                    <li key={sk.name} className="flex flex-col gap-3 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-status-info/10 text-status-info">
                            <BookOpen className="size-4" />
                          </span>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-medium">{sk.name}</span>
                              <Badge variant="outline" className="font-mono text-xs">v{sk.version}</Badge>
                              {(sk.tags ?? []).map((t) => (
                                <span key={t} className={chip}>{t}</span>
                              ))}
                            </div>
                            <p className="text-xs leading-relaxed text-muted-foreground">{sk.description}</p>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                          复用 {sk.reuseCount}
                        </span>
                      </div>
                      <div className="grid gap-2 pl-12 text-xs sm:grid-cols-2">
                        {sk.cue && (
                          <div className="rounded-lg bg-muted/50 px-3 py-2">
                            <span className="text-muted-foreground">适用线索：</span>{sk.cue}
                          </div>
                        )}
                        <div className="break-all rounded-lg bg-muted/50 px-3 py-2 text-muted-foreground">
                          存储路径：{sk.path}
                        </div>
                      </div>
                      {sk.lessons.length > 0 && (
                        <div className="ml-12 rounded-lg bg-status-waiting/10 px-3 py-2 text-xs text-status-waiting">
                          <div className="font-medium">自我学习回写</div>
                          <ul className="mt-1 space-y-0.5">
                            {(sk.lessons ?? []).map((lesson, i) => <li key={i}>· {lesson}</li>)}
                          </ul>
                        </div>
                      )}
                      {(sk.steps ?? []).length > 0 && (
                        <details className="ml-12 text-xs">
                          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">执行步骤（{sk.steps.length}）</summary>
                          <ol className="mt-1.5 list-decimal space-y-0.5 pl-4 text-muted-foreground">
                            {(sk.steps ?? []).map((s, i) => <li key={i}>{s}</li>)}
                          </ol>
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : activeTab === 'refine' ? (
            <RefinePanel project={project} requirements={list} />
          ) : activeTab === 'learning' ? (
            <section className={panel} aria-label="自我学习记录">
              <div className={panelHead}>
                <div className="flex items-center gap-2">
                  <Sparkles className="size-4 text-muted-foreground" />
                  <h3 className="text-sm font-medium">自我学习</h3>
                  <Badge variant="secondary" className="font-normal">{learnList.length}</Badge>
                </div>
                <span className={meta}>反馈、自修与复用经验自动回写 SKILL.md</span>
              </div>
              {learning.error ? (
                <div className="p-4">
                  <ErrorAlert message={soloDevError(learning.error)} onRetry={() => learning.refetch()} />
                </div>
              ) : learning.isFetching && !learning.data ? (
                <div className="space-y-2 p-4"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
              ) : learnList.length === 0 ? (
                <SectionEmptyState
                  icon={Sparkles}
                  title="暂无经验条目"
                  description="提交验收反馈、完成自修或复用技能后，经验会沉淀在这里并用于优化 SKILL.md。"
                />
              ) : (
                <div className="divide-y">
                  {learnList.map((entry) => {
                    const tone = entry.kind === 'feedback'
                      ? 'bg-status-info/10 text-status-info'
                      : entry.kind === 'self-heal'
                        ? 'bg-status-waiting/10 text-status-waiting'
                        : 'bg-status-done/10 text-status-done';
                    return (
                      <div key={entry.id} className="flex items-start gap-3 px-4 py-3.5">
                        <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${tone}`}>
                          {entry.kind === 'feedback' ? <MessageSquareText className="size-4" />
                            : entry.kind === 'self-heal' ? <Wrench className="size-4" />
                              : <Sparkles className="size-4" />}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{entry.skillName}</span>
                            <Badge variant="outline" className="font-normal text-xs">
                              {entry.kind === 'feedback' ? `用户反馈 ${entry.rating}/5` : entry.kind === 'self-heal' ? '自查自修' : '技能复用'}
                            </Badge>
                            {entry.appliedToSkill && <StatusPill status="done" label="已回写 SKILL.md" />}
                          </div>
                          <div className="text-xs leading-relaxed text-muted-foreground">{entry.summary}</div>
                        </div>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatTime(entry.at)}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <section className={`${panel} flex flex-col`} aria-label="系统信息">
                <div className={`${panelHead} font-medium`}>系统信息</div>
                <dl className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2">
                  <div><dt className="text-xs text-muted-foreground">系统名称</dt><dd className="mt-1 font-medium">{currentSystemLabel}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">系统标识</dt><dd className="mt-1 font-mono">{project || 'default'}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">默认环境</dt><dd className="mt-1">云盘工作区{execution ? ' + Git 仓库' : '（可选接 Git）'}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">技能沉淀团队</dt><dd className="mt-1 font-mono">{currentTeam ?? '—'}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">工单 / 技能</dt><dd className="mt-1 tabular-nums">{stats?.requirements ?? list.length} / {skillList.length}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">执行层</dt><dd className="mt-1 font-mono">{execution?.layer || '云盘工作区'}</dd></div>
                </dl>
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
                  <span>运行环境、Git 仓库绑定与流程记录在「环境与发布」管理。</span>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('environment')}>
                    <Server /> 前往环境与发布
                  </Button>
                </div>
              </section>

              <section className={panel} aria-label="IM 接入">
                <div className={panelHead}>
                  <span className="flex items-center gap-1.5 font-medium">
                    <Send className="size-4 text-muted-foreground" /> IM 接入
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">模拟消息接单</span>
                </div>
                <div className="space-y-3 p-4">
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    企业微信等 IM 或配置化多源同步可调用同一入口，为当前系统自动提取标题、标签并拆解角色任务。
                  </p>
                  <form onSubmit={submitIntake} className="space-y-2.5">
                    <Input value={imFrom} onChange={(e) => setImFrom(e.target.value)} aria-label="IM 发送者" placeholder="@发送者" className="h-9 text-sm" />
                    <Textarea value={imText} onChange={(e) => setImText(e.target.value)} rows={3}
                      aria-label="IM 消息内容" placeholder="第一行作为标题，后续作为需求说明" className="text-sm" />
                    {imError && <p role="alert" className="text-xs text-status-failed">{imError}</p>}
                    <Button type="submit" size="sm" disabled={intake.isPending}>
                      {intake.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 从 IM 文本生成需求
                    </Button>
                  </form>
                  <div className="break-all rounded-lg bg-muted/50 px-3 py-2 font-mono text-xs text-muted-foreground">
                    POST /api/agentteams/enterprise/solo-dev/intake<br />
                    {`{"source":"im","from":"@user","text":"请为表单增加必填项校验"}`}
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>

      {/* 工单详情侧滑抽屉：保留列表/看板上下文（Linear issue panel / GitHub Projects side panel） */}
      <Sheet open={!!selected} onOpenChange={(next) => { if (!next) closeTicket(); }}>
        <SheetContent
          side="right"
          showCloseButton={false}
          className="w-full gap-0 overflow-y-auto p-0 sm:max-w-5xl"
        >
          <SheetDescription className="sr-only">工单详情、环境进度与交互记录</SheetDescription>
          {selected && (
            <>
              <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/95 px-3 py-2 backdrop-blur">
                <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={closeTicket}>
                  <ArrowLeft className="size-3.5" /> 返回工单清单
                </Button>
                <span className="truncate font-mono text-xs text-muted-foreground">{selected.id}</span>{collaborationPilot(selected)&&<Button variant="outline" size="sm" onClick={()=>switchPresentation('workspace')}>展开工作台</Button>}
                <Button
                  size="icon"
                  variant="ghost"
                  className="ml-auto size-8"
                  aria-label="关闭详情"
                  onClick={closeTicket}
                >
                  <X className="size-4" />
                </Button>
              </div>
              <div className="p-4">
                <TicketDetail
                  key={JSON.stringify([project, selected.id])}
                  req={selected}
                  project={project}
                  externalEnvironment={!!selected.session || (!!execution?.layer && execution.layer !== 'embedded') || ['git-sandbox', 'harness'].includes(runtimeConfig.data?.effective?.execLayer ?? '')}
                  environmentKnown={binding.isSuccess && !binding.isFetching && runtimeConfig.isSuccess && !runtimeConfig.isFetching && ['embedded', 'git-sandbox', 'harness'].includes(runtimeConfig.data?.effective?.execLayer ?? '')}
                  externalBound={!!selected.session || (!!execution?.layer && execution.layer !== 'embedded')}
                  busy={executionBusy(selectedId)}
                  onStep={() => startExecution(selectedId, 'step')}
                  onRun={() => startExecution(selectedId, 'run')}
                  rating={rating} setRating={setRating} comment={comment} setComment={setComment}
                  onFeedback={submitFeedback} feedbackBusy={feedback.isPending}
                />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* 新建系统对话框（提交首条工单自动建档） */}
      {systemDialogOpen && (
        <Form
          title="新建系统"
          close={() => setSystemDialogOpen(false)}
          submit="创建系统并接入工单"
          save={saveSystem}
        >
          <p className={muted}>
            每个系统默认使用云盘工作区（无需 Git），拥有独立工单池、云盘文件与技能沉淀；需要代码开发时可在「环境」页绑定 Git 仓库。
          </p>
          <label className="block">
            系统名称（3-64 位小写字母、数字、连字符，字母开头）
            <Input
              value={newSystemName}
              onChange={(e) => setNewSystemName(e.target.value)}
              placeholder="如 web-shop"
              aria-label="系统名称"
              className="font-mono"
            />
          </label>
          <label className="block">
            首条工单标题
            <Input value={sysTitle} onChange={(e) => setSysTitle(e.target.value)}
              placeholder={overview.data?.intakeExample ?? '例如：为表单增加必填项校验'}
              aria-label="工单标题" />
          </label>
          <label className="block">
            工单说明（选填）
            <Textarea value={sysBody} onChange={(e) => setSysBody(e.target.value)}
              placeholder="补充说明、验收要求" aria-label="工单说明" rows={2} />
          </label>
          <label className="block">
            优先级
            <NativeSelect value={sysPriority} onChange={(e) => setSysPriority(e.target.value)} aria-label="优先级" className="w-full">
              <option value="P0">P0</option>
              <option value="P1">P1</option>
              <option value="P2">P2</option>
            </NativeSelect>
          </label>
        </Form>
      )}

      {/* 提交工单对话框 */}
      {createOpen && (
        <Form
          title={`向「${currentSystemLabel}」提交工单`}
          close={() => setCreateOpen(false)}
          submit="接单拆解"
          save={saveTicket}
        >
          <p className={muted}>提交后自动拆解为「分析 → 开发 → 回归 → 交付复盘」四个角色步骤并匹配可复用技能。</p>
          <label className="block">
            工单标题（必填）
            <Input
              value={createTitle}
              onChange={(e) => setCreateTitle(e.target.value)}
              placeholder={overview.data?.intakeExample ?? '例如：为表单增加必填项校验'}
              aria-label="工单标题"
            />
          </label>
          <label className="block">
            工单说明（选填）
            <Textarea
              value={createBody}
              onChange={(e) => setCreateBody(e.target.value)}
              placeholder="补充说明、验收要求"
              aria-label="工单说明"
              rows={3}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              优先级
              <NativeSelect value={createPriority} onChange={(e) => setCreatePriority(e.target.value)} aria-label="优先级" className="w-full">
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
              </NativeSelect>
            </label>
            <label className="block">
              标签（逗号或空格分隔，选填）
              <Input
                value={createTags}
                onChange={(e) => setCreateTags(e.target.value)}
                placeholder="如 表单, 校验"
                aria-label="工单标签"
              />
            </label>
          </div>
        </Form>
      )}
    </div>
  );
}
