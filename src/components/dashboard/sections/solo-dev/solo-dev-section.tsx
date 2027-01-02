'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, CircleAlert, Cloud, GitBranch, ListChecks, LoaderCircle, Play,
  Plus, RefreshCw, Search, Send, Server, Settings, SlidersHorizontal, Sparkles, Workflow,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ListPagination, useListPagination } from '@/components/dashboard/list-pagination';
import { SectionEmptyState } from '@/components/dashboard/section-empty-state';
import {
  soloDevApi, soloDevError, soloProjectNamePattern, sourceLabels, statusLabels,
  type RequirementStatus, type SoloRequirement,
} from '@/lib/solo-dev-api';
import { RefinePanel } from './refine-panel';
import { RuntimeConfigPanel } from './runtime-config-panel';
import { StatusPill } from './status-pill';
import { SystemEnvironmentPanel } from './system-environment-panel';
import { TicketDetail } from './ticket-detail';
import {
  countStages, formatTime, matchStage, STAGE_FILTERS, type StageID,
} from './solo-dev-ui';

const ACTIVE_STATUSES: RequirementStatus[] = ['intake', 'planned', 'working', 'verifying', 'delivered'];

type SortBy = 'updated' | 'created' | 'priority';

const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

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

function ErrorAlert({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-failed/30 bg-status-failed/5 px-3 py-2.5 text-xs text-status-failed">
      <span className="flex items-center gap-1.5"><CircleAlert className="size-3.5 shrink-0" /> {message}</span>
      {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>重试</Button>}
    </div>
  );
}

const tabTriggerClass =
  'flex-none h-9 rounded-none border-0 border-b-2 border-transparent bg-transparent px-0.5 pb-2 text-muted-foreground shadow-none hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:text-foreground data-[state=active]:shadow-none';

export function SoloDevSection() {
  const client = useQueryClient();
  const [viewMode, setViewMode] = useState('systems');
  const [project, setProject] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [activeTab, setActiveTab] = useState('tickets');
  const [systemSearch, setSystemSearch] = useState('');

  const [systemDialogOpen, setSystemDialogOpen] = useState(false);
  const [newSystemName, setNewSystemName] = useState('');
  const [sysTitle, setSysTitle] = useState('');
  const [sysBody, setSysBody] = useState('');
  const [sysPriority, setSysPriority] = useState('P1');
  const [sysError, setSysError] = useState('');

  const [ticketSearch, setTicketSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<StageID>('all');
  const [sortBy, setSortBy] = useState<SortBy>('updated');
  const [pageSize, setPageSize] = useState(20);

  const [createOpen, setCreateOpen] = useState(false);
  const [createTitle, setCreateTitle] = useState('');
  const [createBody, setCreateBody] = useState('');
  const [createPriority, setCreatePriority] = useState('P1');
  const [createTags, setCreateTags] = useState('');
  const [createError, setCreateError] = useState('');

  const [imText, setImText] = useState('');
  const [imFrom, setImFrom] = useState('@lazy-zyx');
  const [imError, setImError] = useState('');

  const [rating, setRating] = useState('5');
  const [comment, setComment] = useState('');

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

  const refreshAll = () => client.invalidateQueries({ queryKey: ['solo-dev'] });

  const openTicket = (id: string) => {
    setSelectedId(id);
    setRating('5');
    setComment('');
  };

  const selectSystem = (next: string) => {
    setViewMode('systems');
    setProject(next);
    setSelectedId('');
    setActiveTab('tickets');
    setTicketSearch('');
    setStageFilter('all');
    setSortBy('updated');
    setCreateOpen(false);
    setCreateError('');
  };

  const openSystemDialog = () => {
    setNewSystemName('');
    setSysTitle('');
    setSysBody('');
    setSysPriority('P1');
    setSysError('');
    setSystemDialogOpen(true);
  };

  const useAction = <T,>(fn: () => Promise<T>, onDone?: (_value: T) => void) =>
    useMutation({
      mutationFn: fn,
      onSuccess: (result) => {
        onDone?.(result);
        refreshAll();
      },
      onError: (err) => toast.error(soloDevError(err)),
    });

  const demo = useAction(() => soloDevApi.demo(project), (res) => {
    openTicket(res.secondRequirementId);
    toast.success(`演示闭环完成：沉淀 ${res.skillName} v${res.skillVersion}，复用 ${res.reuseCount} 次`);
  });

  const create = useMutation({
    mutationFn: () => soloDevApi.create(
      { title: createTitle.trim(), body: createBody.trim(), priority: createPriority, tags: parseTags(createTags, createTitle.trim()) },
      project,
    ),
    onSuccess: (req) => {
      setCreateError('');
      setCreateOpen(false);
      setCreateTitle('');
      setCreateBody('');
      setCreateTags('');
      openTicket(req.id);
      toast.success('工单已接入并自动拆解为 4 个角色步骤');
      refreshAll();
    },
    onError: (err) => {
      const message = soloDevError(err);
      setCreateError(message);
    },
  });

  const createSystem = useMutation({
    mutationFn: (name: string) => soloDevApi.create(
      { title: sysTitle.trim(), body: sysBody.trim(), priority: sysPriority, tags: parseTags('', sysTitle.trim()) },
      name,
    ),
    onSuccess: (req, name) => {
      setProject(name);
      openTicket(req.id);
      setActiveTab('tickets');
      setSystemDialogOpen(false);
      setNewSystemName('');
      setSysTitle('');
      setSysBody('');
      setSysError('');
      toast.success(`系统「${name}」已创建，首条工单已接入`);
      refreshAll();
    },
    onError: (err) => setSysError(soloDevError(err)),
  });

  const intake = useMutation({
    mutationFn: () => soloDevApi.intake({ source: 'im', from: imFrom.trim() || '@user', text: imText.trim() }, project),
    onSuccess: (req) => {
      setImError('');
      setImText('');
      openTicket(req.id);
      toast.success(`IM 工单已接入：${req.title}`);
      refreshAll();
    },
    onError: (err) => setImError(soloDevError(err)),
  });

  const step = useAction(() => soloDevApi.step(selectedId, project), () => {});
  const run = useAction(() => soloDevApi.run(selectedId, project), (req) => {
    toast.success(req.status === 'needs_human' ? '自修已达上限，需要人工介入' : `工单已推进至「${statusLabels[req.status]}」`);
  });
  const feedback = useAction(
    () => soloDevApi.feedback(selectedId, { rating: Number(rating), comment: comment.trim() }, project),
    (entry) => {
      setComment('');
      toast.success(entry.appliedToSkill ? '反馈已提炼为经验并回写到技能' : '反馈已记录');
    },
  );

  const list = useMemo(() => requirements.data ?? [], [requirements.data]);
  const selected = selectedId ? list.find((r) => r.id === selectedId) : undefined;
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

  const filteredProjects = useMemo(() => {
    const keyword = systemSearch.trim().toLowerCase();
    if (!keyword) return projectList;
    return projectList.filter((p) =>
      p.name.toLowerCase().includes(keyword) || (p.team ?? '').toLowerCase().includes(keyword));
  }, [projectList, systemSearch]);

  const stageCounts = useMemo(() => countStages(list), [list]);

  const filteredTickets = useMemo(() => {
    const keyword = ticketSearch.trim().toLowerCase();
    const matched = list.filter((item) => {
      if (!matchStage(item.status, stageFilter)) return false;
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
  }, [list, stageFilter, ticketSearch, sortBy]);

  const pagination = useListPagination(
    filteredTickets,
    pageSize,
    `${project}|${stageFilter}|${ticketSearch}|${sortBy}|${pageSize}`,
  );

  const submitCreateTicket = (e: FormEvent) => {
    e.preventDefault();
    if (!createTitle.trim()) {
      setCreateError('请填写工单标题');
      return;
    }
    setCreateError('');
    create.mutate();
  };
  const submitCreateSystem = (e: FormEvent) => {
    e.preventDefault();
    const name = newSystemName.trim();
    if (!name) {
      setSysError('请填写系统名称');
      return;
    }
    if (!soloProjectNamePattern.test(name)) {
      setSysError('系统名不合法：3-64 位小写字母、数字、连字符，字母开头');
      return;
    }
    if (!sysTitle.trim()) {
      setSysError('请填写首条工单标题');
      return;
    }
    setSysError('');
    createSystem.mutate(name);
  };
  const submitIntake = (e: FormEvent) => {
    e.preventDefault();
    if (!imText.trim()) {
      setImError('请填写 IM 消息内容');
      return;
    }
    setImError('');
    intake.mutate();
  };
  const submitFeedback = (e: FormEvent) => {
    e.preventDefault();
    if (selected) feedback.mutate();
  };

  return (
    <div className="flex flex-col gap-4 pb-6 text-sm lg:flex-row lg:items-start">
      {/* 左侧：系统导航（Linear / GitHub 风格侧栏） */}
      <aside className="w-full shrink-0 lg:sticky lg:top-4 lg:w-60">
        <div className="space-y-2 rounded-xl border bg-card p-2">
          <div className="flex items-center justify-between px-1.5 pt-1">
            <h1 className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="size-4 text-primary" /> 一人开发团队
            </h1>
            <Button variant="ghost" size="icon" className="size-7" aria-label="新建系统" title="新建系统" onClick={openSystemDialog}>
              <Plus />
            </Button>
          </div>
          <p className="px-1.5 pb-0.5 text-[11px] leading-4 text-muted-foreground">
            默认云盘工作区（无需 Git），按需接入 Git 沙箱
          </p>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={systemSearch}
              onChange={(e) => setSystemSearch(e.target.value)}
              placeholder="搜索系统"
              aria-label="搜索系统"
              className="h-8 rounded-md pl-8 text-xs"
            />
          </div>
          <div className="space-y-0.5" role="group" aria-label="系统列表">
            <div className="flex items-center justify-between px-1.5 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
              <span>系统</span>
              <span className="tabular-nums">{projectList.length + 1}</span>
            </div>
            <button
              type="button"
              aria-label="系统 默认系统"
              aria-pressed={project === ''}
              onClick={() => selectSystem('')}
              className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors ${
                project === '' ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              }`}
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background">
                <Cloud className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate">默认系统</span>
              <span className="truncate font-mono text-[10px] text-muted-foreground">{projects.data?.defaultTeam ?? 'solo-dev-team'}</span>
            </button>
            {filteredProjects.map((p) => (
              <button
                key={p.name}
                type="button"
                aria-label={`系统 ${p.name}`}
                aria-pressed={project === p.name}
                onClick={() => selectSystem(p.name)}
                className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors ${
                  project === p.name ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                }`}
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background">
                  <Cloud className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="truncate font-mono text-[10px] text-muted-foreground">{p.team}</span>
              </button>
            ))}
            {projects.isFetching && !projects.data && (
              <div className="space-y-2 p-1">
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-7 w-full" />
              </div>
            )}
            {projects.data && projectList.length === 0 && (
              <p className="px-1.5 py-1 text-[11px] leading-4 text-muted-foreground">
                还没有命名系统；每个系统拥有独立工单池、云盘工作区与技能沉淀。
              </p>
            )}
            {projectList.length > 0 && filteredProjects.length === 0 && (
              <p className="px-1.5 py-1 text-[11px] text-muted-foreground">没有匹配「{systemSearch.trim()}」的系统</p>
            )}
          </div>
          <div className="border-t pt-1">
            <button
              type="button"
              onClick={() => setViewMode('config')}
              aria-pressed={viewMode === 'config'}
              className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs transition-colors ${
                viewMode === 'config' ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              }`}
            >
              <SlidersHorizontal className="size-3.5 shrink-0" />
              <span className="flex-1">运行配置（全局）</span>
            </button>
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 space-y-4">
        {viewMode === 'config' ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">运行配置（全局）</h2>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                部署级执行层与技能精炼配置，对所有系统生效；优先级为「后台已配置 &gt; 环境变量 &gt; 默认」，保存后热生效。
              </p>
            </div>
            <RuntimeConfigPanel />
          </div>
        ) : selected ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Button size="sm" variant="ghost" className="-ml-2 h-7 px-2" onClick={() => setSelectedId('')}>
                <ArrowLeft className="size-3.5" /> 返回工单清单
              </Button>
              <span className="text-muted-foreground/60">/</span>
              <button type="button" className="hover:text-foreground" onClick={() => { setSelectedId(''); setActiveTab('tickets'); }}>
                {currentSystemLabel}
              </button>
              <span className="text-muted-foreground/60">/</span>
              <span className="truncate text-foreground">{selected.title}</span>
            </div>
            <TicketDetail
              req={selected}
              busy={step.isPending || run.isPending}
              onStep={() => step.mutate()}
              onRun={() => run.mutate()}
              rating={rating} setRating={setRating} comment={comment} setComment={setComment}
              onFeedback={submitFeedback} feedbackBusy={feedback.isPending}
            />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-xl font-semibold tracking-tight">{currentSystemLabel}</h2>
                  <Badge variant="outline" className="gap-1 rounded-full border-border bg-muted/40 font-normal text-muted-foreground">
                    <Cloud className="size-3" /> 云盘工作区
                  </Badge>
                  {execution && (
                    <Badge variant="outline" className="max-w-64 gap-1 rounded-full border-border bg-muted/40 font-normal text-muted-foreground">
                      <GitBranch className="size-3 shrink-0" />
                      <span className="truncate">{execution.source?.url || execution.source?.path || 'Git 已连接'}</span>
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  团队 <span className="font-mono">{currentTeam ?? '—'}</span>
                  <span className="mx-1.5">·</span>{list.length} 张工单
                  <span className="mx-1.5">·</span>{skillList.length} 项技能
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="icon" aria-label="刷新" title="刷新" disabled={loading} onClick={refreshAll}>
                  <RefreshCw className={loading ? 'animate-spin' : ''} />
                </Button>
                <Button size="sm" variant="outline" onClick={() => demo.mutate()} disabled={demo.isPending}>
                  {demo.isPending ? <LoaderCircle className="animate-spin" /> : <Play />} 演示闭环
                </Button>
                <Button size="sm" onClick={() => { setCreateError(''); setCreateOpen(true); }}>
                  <Plus /> 提交工单
                </Button>
              </div>
            </div>

            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="h-auto w-full flex-wrap justify-start gap-4 rounded-none border-b bg-transparent p-0">
                <TabsTrigger value="tickets" className={tabTriggerClass}>
                  <ListChecks className="size-3.5" /> 工单
                  <span className="ml-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">{list.length}</span>
                </TabsTrigger>
                <TabsTrigger value="environment" className={tabTriggerClass}>
                  <Server className="size-3.5" /> 环境
                </TabsTrigger>
                <TabsTrigger value="skills" className={tabTriggerClass}>
                  <BookOpen className="size-3.5" /> 技能
                  <span className="ml-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">{skillList.length}</span>
                </TabsTrigger>
                <TabsTrigger value="refine" className={tabTriggerClass}>
                  <Workflow className="size-3.5" /> 精炼实验
                </TabsTrigger>
                <TabsTrigger value="learning" className={tabTriggerClass}>
                  <Sparkles className="size-3.5" /> 学习
                  <span className="ml-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">{learnList.length}</span>
                </TabsTrigger>
                <TabsTrigger value="settings" className={tabTriggerClass}>
                  <Settings className="size-3.5" /> 设置
                </TabsTrigger>
              </TabsList>

              {/* 工单：阶段筛选 + 搜索/排序 + 分页 */}
              <TabsContent value="tickets" className="mt-4 space-y-3">
                <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-center gap-1" role="group" aria-label="阶段筛选">
                    {STAGE_FILTERS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        aria-pressed={stageFilter === f.id}
                        aria-label={`${f.label} ${stageCounts[f.id]}`}
                        onClick={() => setStageFilter(f.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs transition-colors ${
                          stageFilter === f.id
                            ? 'bg-accent font-medium text-foreground ring-1 ring-border'
                            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                        }`}
                      >
                        {f.label}
                        <span className="text-[11px] tabular-nums opacity-60">{stageCounts[f.id]}</span>
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-full sm:w-60">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={ticketSearch}
                        onChange={(e) => setTicketSearch(e.target.value)}
                        placeholder="搜索标题、标签、编号或技能"
                        aria-label="搜索工单"
                        className="h-8 pl-8 text-xs"
                      />
                    </div>
                    <NativeSelect
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as SortBy)}
                      aria-label="排序方式"
                      className="h-8 w-28 text-xs"
                    >
                      <option value="updated">按更新时间</option>
                      <option value="created">按创建时间</option>
                      <option value="priority">按优先级</option>
                    </NativeSelect>
                    <NativeSelect
                      value={String(pageSize)}
                      onChange={(e) => setPageSize(Number(e.target.value))}
                      aria-label="每页条数"
                      className="h-8 w-24 text-xs"
                    >
                      <option value="10">10 条/页</option>
                      <option value="20">20 条/页</option>
                      <option value="50">50 条/页</option>
                    </NativeSelect>
                  </div>
                </div>

                <div className="overflow-hidden rounded-xl border bg-card">
                  <div className="flex items-center justify-between border-b px-4 py-2.5">
                    <span className="text-xs font-medium text-muted-foreground">工单清单 ({list.length})</span>
                    {filteredTickets.length !== list.length && (
                      <span className="text-[11px] text-muted-foreground">筛选后 {filteredTickets.length} 条</span>
                    )}
                  </div>
                  {requirements.error ? (
                    <div className="p-3">
                      <ErrorAlert message={soloDevError(requirements.error)} onRetry={() => requirements.refetch()} />
                    </div>
                  ) : requirements.isFetching && !requirements.data ? (
                    <div className="space-y-2 p-4">
                      <Skeleton className="h-8 w-full" />
                      <Skeleton className="h-8 w-full" />
                      <Skeleton className="h-8 w-full" />
                    </div>
                  ) : list.length === 0 ? (
                    <SectionEmptyState
                      icon={ListChecks}
                      title="这个系统还没有工单"
                      description="提交第一条工单，系统会自动拆解、把环境拉取到沙箱开发测试，再发布到 UAT 验收沉淀。"
                      action={{ label: '提交第一条工单', onClick: () => { setCreateError(''); setCreateOpen(true); } }}
                    />
                  ) : filteredTickets.length === 0 ? (
                    <SectionEmptyState
                      icon={Search}
                      title="没有符合当前搜索或筛选条件的工单"
                      description="调整搜索关键字，或切换到其他阶段再看看。"
                      action={{ label: '清除筛选', onClick: () => { setTicketSearch(''); setStageFilter('all'); } }}
                    />
                  ) : (
                    <>
                      <Table>
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="h-8 pl-4 text-[11px] font-medium text-muted-foreground">工单</TableHead>
                            <TableHead className="h-8 text-[11px] font-medium text-muted-foreground">状态</TableHead>
                            <TableHead className="h-8 text-[11px] font-medium text-muted-foreground">优先级</TableHead>
                            <TableHead className="h-8 text-[11px] font-medium text-muted-foreground">来源</TableHead>
                            <TableHead className="h-8 text-[11px] font-medium text-muted-foreground">技能</TableHead>
                            <TableHead className="h-8 pr-4 text-right text-[11px] font-medium text-muted-foreground">更新时间</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {pagination.items.map((item) => (
                            <TableRow key={item.id}>
                              <TableCell className="max-w-md py-2.5 pl-4 whitespace-normal">
                                <button
                                  type="button"
                                  aria-label={`工单 ${item.title}`}
                                  onClick={() => openTicket(item.id)}
                                  className="block max-w-full truncate text-left text-sm font-medium hover:underline"
                                >
                                  {item.title}
                                </button>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span className="font-mono">{item.id}</span>
                                  {(item.tags ?? []).slice(0, 3).map((t) => (
                                    <span key={t} className="rounded bg-muted px-1 py-0.5 text-[10px]">{t}</span>
                                  ))}
                                  {item.refineRole && <span className="rounded bg-muted px-1 py-0.5 text-[10px]">探针 · {item.refineRole}</span>}
                                </div>
                              </TableCell>
                              <TableCell className="py-2.5">
                                <StatusPill status={item.status} label={statusLabels[item.status]} />
                              </TableCell>
                              <TableCell className="py-2.5">
                                <span className={`font-mono text-xs font-medium ${priorityTone(item.priority)}`}>{item.priority}</span>
                              </TableCell>
                              <TableCell className="py-2.5 text-xs text-muted-foreground">
                                {sourceLabels[item.source] ?? item.source}
                              </TableCell>
                              <TableCell className="py-2.5 whitespace-normal">
                                {(item.matchedSkills ?? []).length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {(item.matchedSkills ?? []).map((name) => (
                                      <span key={name} className="rounded-full bg-status-done/10 px-1.5 py-0.5 text-[10px] text-status-done">
                                        复用 {name}
                                      </span>
                                    ))}
                                  </div>
                                ) : <span className="text-xs text-muted-foreground/60">—</span>}
                              </TableCell>
                              <TableCell className="py-2.5 pr-4 text-right text-xs tabular-nums whitespace-nowrap text-muted-foreground">
                                {formatTime(item.updatedAt)}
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
                </div>
              </TabsContent>

              {/* 环境与发布 */}
              <TabsContent value="environment" className="mt-4">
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
              </TabsContent>

              {/* 技能 */}
              <TabsContent value="skills" className="mt-4 space-y-3">
                <div>
                  <div className="text-sm font-medium">技能沉淀</div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    交付工单后自动生成 SKILL.md，团队 <span className="font-mono">{currentTeam ?? '—'}</span>；复用与反馈会持续迭代版本。
                  </p>
                </div>
                {skills.error ? (
                  <ErrorAlert message={soloDevError(skills.error)} onRetry={() => skills.refetch()} />
                ) : skills.isFetching && !skills.data ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    <Skeleton className="h-36 w-full" /><Skeleton className="h-36 w-full" />
                  </div>
                ) : skillList.length === 0 ? (
                  <div className="rounded-xl border bg-card">
                    <SectionEmptyState
                      icon={BookOpen}
                      title="还没有沉淀的技能"
                      description="工单交付后会自动把实现经验沉淀为可复用技能。"
                    />
                  </div>
                ) : (
                  <div className="grid gap-3 md:grid-cols-2">
                    {skillList.map((sk) => (
                      <div key={sk.name} className="space-y-3 rounded-xl border bg-card p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate font-medium">{sk.name}</span>
                              <Badge variant="outline" className="rounded-full font-mono text-[10px]">v{sk.version}</Badge>
                            </div>
                            <p className="text-xs leading-relaxed text-muted-foreground">{sk.description}</p>
                          </div>
                          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
                            复用 {sk.reuseCount}
                          </span>
                        </div>
                        {(sk.tags ?? []).length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {sk.tags.map((t) => (
                              <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{t}</span>
                            ))}
                          </div>
                        )}
                        {sk.cue && (
                          <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs">
                            <span className="text-muted-foreground">适用线索：</span>{sk.cue}
                          </div>
                        )}
                        <div className="break-all text-[11px] text-muted-foreground">存储路径：{sk.path}</div>
                        {sk.lessons.length > 0 && (
                          <div className="rounded-lg bg-status-waiting/10 px-3 py-2 text-xs text-status-waiting">
                            <div className="font-medium">自我学习回写</div>
                            <ul className="mt-1 space-y-0.5">
                              {(sk.lessons ?? []).map((lesson, i) => <li key={i}>· {lesson}</li>)}
                            </ul>
                          </div>
                        )}
                        {(sk.steps ?? []).length > 0 && (
                          <details className="text-xs">
                            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">执行步骤（{sk.steps.length}）</summary>
                            <ol className="mt-1.5 list-decimal space-y-0.5 pl-4 text-muted-foreground">
                              {(sk.steps ?? []).map((s, i) => <li key={i}>{s}</li>)}
                            </ol>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>

              {/* 精炼实验 */}
              <TabsContent value="refine" className="mt-4">
                <RefinePanel project={project} requirements={list} />
              </TabsContent>

              {/* 学习 */}
              <TabsContent value="learning" className="mt-4 space-y-3">
                <div>
                  <div className="text-sm font-medium">自我学习</div>
                  <p className="mt-0.5 text-xs text-muted-foreground">用户反馈、自查自修和技能复用都会沉淀为本系统的经验条目。</p>
                </div>
                {learning.error ? (
                  <ErrorAlert message={soloDevError(learning.error)} onRetry={() => learning.refetch()} />
                ) : learning.isFetching && !learning.data ? (
                  <div className="space-y-2"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
                ) : learnList.length === 0 ? (
                  <div className="rounded-xl border bg-card">
                    <SectionEmptyState icon={Sparkles} title="暂无经验条目" description="提交验收反馈或完成自修后，经验会记录在这里。" />
                  </div>
                ) : (
                  <div className="divide-y overflow-hidden rounded-xl border bg-card">
                    {learnList.map((entry) => (
                      <div key={entry.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className="rounded-full font-normal text-[11px]">
                              {entry.kind === 'feedback' ? `用户反馈 ${entry.rating}/5` : entry.kind === 'self-heal' ? '自查自修' : '技能复用'}
                            </Badge>
                            <span className="font-medium">{entry.skillName}</span>
                            {entry.appliedToSkill && <StatusPill status="done" label="已回写 SKILL.md" />}
                          </div>
                          <div className="text-xs text-muted-foreground">{entry.summary}</div>
                        </div>
                        <span className="text-[11px] tabular-nums text-muted-foreground">{formatTime(entry.at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>

              {/* 设置 */}
              <TabsContent value="settings" className="mt-4 space-y-4">
                <section className="rounded-xl border bg-card" aria-label="系统信息">
                  <div className="border-b px-4 py-3 text-sm font-medium">系统信息</div>
                  <dl className="grid gap-x-6 gap-y-4 px-4 py-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
                    <div><dt className="text-[11px] text-muted-foreground">系统名称</dt><dd className="mt-1 font-medium">{currentSystemLabel}</dd></div>
                    <div><dt className="text-[11px] text-muted-foreground">系统标识</dt><dd className="mt-1 font-mono">{project || 'default'}</dd></div>
                    <div><dt className="text-[11px] text-muted-foreground">默认环境</dt><dd className="mt-1">云盘工作区{execution ? ' + Git 仓库' : '（可选接 Git）'}</dd></div>
                    <div><dt className="text-[11px] text-muted-foreground">技能沉淀团队</dt><dd className="mt-1 font-mono">{currentTeam ?? '—'}</dd></div>
                    <div><dt className="text-[11px] text-muted-foreground">工单 / 技能</dt><dd className="mt-1 tabular-nums">{stats?.requirements ?? list.length} / {skillList.length}</dd></div>
                    <div><dt className="text-[11px] text-muted-foreground">执行层</dt><dd className="mt-1 font-mono">{execution?.layer || '云盘工作区'}</dd></div>
                  </dl>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
                    <span>运行环境、Git 仓库绑定与 UAT 发布进度在「环境」页管理。</span>
                    <Button size="sm" variant="outline" onClick={() => setActiveTab('environment')}>
                      <Server /> 前往环境与发布
                    </Button>
                  </div>
                </section>

                <section className="max-w-2xl rounded-xl border bg-card" aria-label="IM 接入">
                  <div className="flex items-center gap-1.5 border-b px-4 py-3 text-sm font-medium">
                    <Send className="size-4 text-muted-foreground" /> IM 接入
                    <span className="ml-1 text-xs font-normal text-muted-foreground">模拟消息接单</span>
                  </div>
                  <div className="space-y-3 p-4">
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      企业微信等 IM 或配置化多源同步可调用同一入口，为当前系统自动提取标题、标签并拆解角色任务。
                    </p>
                    <form onSubmit={submitIntake} className="space-y-2.5">
                      <Input value={imFrom} onChange={(e) => setImFrom(e.target.value)} aria-label="IM 发送者" placeholder="@发送者" className="h-8 text-xs" />
                      <Textarea value={imText} onChange={(e) => setImText(e.target.value)} rows={3}
                        aria-label="IM 消息内容" placeholder="第一行作为标题，后续作为需求说明" className="text-xs" />
                      {imError && <p role="alert" className="text-xs text-status-failed">{imError}</p>}
                      <Button type="submit" size="sm" disabled={intake.isPending}>
                        {intake.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 从 IM 文本生成需求
                      </Button>
                    </form>
                    <div className="break-all rounded-lg bg-muted/50 px-3 py-2 font-mono text-[11px] text-muted-foreground">
                      POST /api/agentteams/enterprise/solo-dev/intake<br />
                      {`{"source":"im","from":"@user","text":"请为表单增加必填项校验"}`}
                    </div>
                  </div>
                </section>
              </TabsContent>
            </Tabs>
          </>
        )}
      </main>

      {/* 新建系统对话框（提交首条工单自动建档） */}
      <Dialog open={systemDialogOpen} onOpenChange={(open) => { if (!createSystem.isPending) { setSystemDialogOpen(open); if (!open) setSysError(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建系统</DialogTitle>
            <DialogDescription>
              每个系统默认使用云盘工作区（无需 Git），拥有独立工单池、云盘文件与技能沉淀；需要代码开发时可在「环境」页绑定 Git 仓库。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCreateSystem} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">系统名称（3-64 位小写字母、数字、连字符，字母开头）</span>
              <Input
                value={newSystemName}
                onChange={(e) => setNewSystemName(e.target.value)}
                placeholder="如 web-shop"
                aria-label="系统名称"
                className="font-mono"
                autoFocus
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">首条工单标题</span>
              <Input value={sysTitle} onChange={(e) => setSysTitle(e.target.value)}
                placeholder={overview.data?.intakeExample ?? '例如：为表单增加必填项校验'}
                aria-label="工单标题" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">工单说明（选填）</span>
              <Textarea value={sysBody} onChange={(e) => setSysBody(e.target.value)}
                placeholder="补充说明、验收要求" aria-label="工单说明" rows={2} />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">优先级</span>
              <NativeSelect value={sysPriority} onChange={(e) => setSysPriority(e.target.value)} aria-label="优先级" className="w-full">
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
              </NativeSelect>
            </label>
            {sysError && <p role="alert" className="text-xs text-status-failed">{sysError}</p>}
            <DialogFooter>
              <Button type="button" size="sm" variant="outline" onClick={() => setSystemDialogOpen(false)} disabled={createSystem.isPending}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={createSystem.isPending}>
                {createSystem.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 创建系统并接入工单
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* 提交工单对话框 */}
      <Dialog open={createOpen} onOpenChange={(open) => { if (!create.isPending) { setCreateOpen(open); if (!open) setCreateError(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>向「{currentSystemLabel}」提交工单</DialogTitle>
            <DialogDescription>提交后自动拆解为「分析 → 开发 → 回归 → 交付复盘」四个角色步骤并匹配可复用技能。</DialogDescription>
          </DialogHeader>
          <form onSubmit={submitCreateTicket} className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">工单标题（必填）</span>
              <Input
                value={createTitle}
                onChange={(e) => setCreateTitle(e.target.value)}
                placeholder={overview.data?.intakeExample ?? '例如：为表单增加必填项校验'}
                aria-label="工单标题"
                autoFocus
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">工单说明（选填）</span>
              <Textarea
                value={createBody}
                onChange={(e) => setCreateBody(e.target.value)}
                placeholder="补充说明、验收要求"
                aria-label="工单说明"
                rows={3}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">优先级</span>
                <NativeSelect value={createPriority} onChange={(e) => setCreatePriority(e.target.value)} aria-label="优先级" className="w-full">
                  <option value="P0">P0</option>
                  <option value="P1">P1</option>
                  <option value="P2">P2</option>
                </NativeSelect>
              </label>
              <label className="block space-y-1">
                <span className="text-xs text-muted-foreground">标签（逗号或空格分隔，选填）</span>
                <Input
                  value={createTags}
                  onChange={(e) => setCreateTags(e.target.value)}
                  placeholder="如 表单, 校验"
                  aria-label="工单标签"
                />
              </label>
            </div>
            {createError && <p role="alert" className="text-xs text-status-failed">{createError}</p>}
            <DialogFooter>
              <Button type="button" size="sm" variant="outline" onClick={() => setCreateOpen(false)} disabled={create.isPending}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={create.isPending || !createTitle.trim()}>
                {create.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 接单拆解
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
