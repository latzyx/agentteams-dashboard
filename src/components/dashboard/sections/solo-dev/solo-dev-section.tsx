'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, CheckCircle2, CircleAlert, Cloud, GitBranch, Inbox, ListChecks,
  LoaderCircle, MessageSquareText, Play, Plus, Rocket, Search, Send, Server, Settings,
  SlidersHorizontal, Sparkles, TestTube2, Workflow, Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import {
  chip, countStages, formatTime, matchStage, meta, muted, panel, panelHead, STAGE_FILTERS, type StageID,
} from './solo-dev-ui';

const ACTIVE_STATUSES: RequirementStatus[] = ['intake', 'planned', 'working', 'verifying', 'delivered'];

type SortBy = 'updated' | 'created' | 'priority';

const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

const STAGE_META: Record<StageID, { hint: string; icon: typeof ListChecks; accent: string }> = {
  all: { hint: '所有工单', icon: ListChecks, accent: 'bg-muted text-muted-foreground' },
  queue: { hint: '待拆解 / 待获取环境', icon: Inbox, accent: 'bg-status-info/10 text-status-info' },
  sandbox: { hint: '沙箱内开发与测试', icon: TestTube2, accent: 'bg-status-running/10 text-status-running' },
  uat: { hint: '等待人工验收', icon: Rocket, accent: 'bg-status-info/10 text-status-info' },
  done: { hint: '验收通过并沉淀技能', icon: CheckCircle2, accent: 'bg-status-done/10 text-status-done' },
  blocked: { hint: '自修耗尽需人工介入', icon: CircleAlert, accent: 'bg-status-failed/10 text-status-failed' },
};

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

const selectClass = 'h-9 rounded-md border border-input bg-background px-2.5 text-sm';

export function SoloDevSection() {
  const client = useQueryClient();
  const [viewMode, setViewMode] = useState('systems');
  const [project, setProject] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [activeTab, setActiveTab] = useState('tickets');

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

  // 用写接口返回的工单即时回填列表缓存：切换详情/推进状态无需等列表重新拉取，
  // 同时仍 invalidate 全量刷新概览与统计，保证与后端口径一致。
  const cacheRequirement = (projectKey: string, req: SoloRequirement) => {
    client.setQueryData<SoloRequirement[]>(['solo-dev', 'requirements', projectKey], (prev) => {
      if (!prev) return [req];
      return prev.some((r) => r.id === req.id)
        ? prev.map((r) => (r.id === req.id ? req : r))
        : [req, ...prev];
    });
  };

  const openTicket = (id: string) => {
    setViewMode('systems');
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
    mutationFn: () => soloDevApi.demo(project),
    onSuccess: async (res) => {
      await refreshAll();
      openTicket(res.secondRequirementId);
      toast.success(`演示闭环完成：沉淀 ${res.skillName} v${res.skillVersion}，复用 ${res.reuseCount} 次`);
    },
    onError: (err) => toast.error(soloDevError(err)),
  });

  const intake = useMutation({
    mutationFn: () => soloDevApi.intake({ source: 'im', from: imFrom.trim() || '@user', text: imText.trim() }, project),
    onSuccess: (req) => {
      setImError('');
      setImText('');
      cacheRequirement(project, req);
      openTicket(req.id);
      refreshAll();
      toast.success(`IM 工单已接入：${req.title}`);
    },
    onError: (err) => setImError(soloDevError(err)),
  });

  const step = useMutation({
    mutationFn: () => soloDevApi.step(selectedId, project),
    onSuccess: (req) => {
      cacheRequirement(project, req);
      refreshAll();
    },
    onError: (err) => toast.error(soloDevError(err)),
  });
  const run = useMutation({
    mutationFn: () => soloDevApi.run(selectedId, project),
    onSuccess: (req) => {
      cacheRequirement(project, req);
      refreshAll();
      toast.success(req.status === 'needs_human' ? '自修已达上限，需要人工介入' : `工单已推进至「${statusLabels[req.status] ?? req.status}」`);
    },
    onError: (err) => toast.error(soloDevError(err)),
  });
  const feedback = useMutation({
    mutationFn: () => soloDevApi.feedback(selectedId, { rating: Number(rating), comment: comment.trim() }, project),
    onSuccess: (entry) => {
      setComment('');
      refreshAll();
      toast.success(entry.appliedToSkill ? '反馈已提炼为经验并回写到技能' : '反馈已记录');
    },
    onError: (err) => toast.error(soloDevError(err)),
  });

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
      openTicket(req.id);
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
    intake.mutate();
  };
  const submitFeedback = (e: FormEvent) => {
    e.preventDefault();
    if (selected) feedback.mutate();
  };

  return (
    <div className="space-y-4 pb-6 text-sm">
      <SectionHeader
        title={`一人团队 · ${currentSystemLabel}`}
        onRefresh={refreshAll}
        isRefreshing={loading}
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              aria-label="选择系统"
              value={project}
              onChange={(e) => selectSystem(e.target.value)}
              className="h-8 max-w-[220px] rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="">默认系统</option>
              {projectList.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name} · {p.team}
                </option>
              ))}
            </NativeSelect>
            {execution ? (
              <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
                <GitBranch className="size-3" /> Git 仓库已绑定
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1 font-normal text-muted-foreground">
                <Cloud className="size-3" /> 云盘工作区
              </Badge>
            )}
            <Button
              size="sm"
              variant={viewMode === 'config' ? 'secondary' : 'ghost'}
              className="h-8 px-2 text-xs"
              aria-pressed={viewMode === 'config'}
              onClick={() => setViewMode(viewMode === 'config' ? 'systems' : 'config')}
            >
              <SlidersHorizontal /> 运行配置（全局）
            </Button>
          </div>
        }
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => demo.mutate()} disabled={demo.isPending}>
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

      {projects.error && (
        <ErrorAlert message={soloDevError(projects.error)} onRetry={() => projects.refetch()} />
      )}

      {viewMode === 'config' ? (
        <div className="space-y-3">
          <section className={`${panel} space-y-1 p-4`} aria-label="运行配置说明">
            <h2 className="flex items-center gap-2 font-medium">
              <SlidersHorizontal className="size-4 text-muted-foreground" /> 运行配置（全局）
            </h2>
            <p className={muted}>
              部署级执行层与技能精炼配置，对所有系统生效；优先级为「后台已配置 &gt; 环境变量 &gt; 默认」，保存后热生效。
            </p>
          </section>
          <RuntimeConfigPanel />
        </div>
      ) : selected ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Button size="sm" variant="ghost" className="-ml-2 h-7 px-2" onClick={() => setSelectedId('')}>
              <ArrowLeft className="size-3.5" /> 返回工单清单
            </Button>
            <span className="text-muted-foreground/70">/</span>
            <button type="button" className="hover:text-foreground" onClick={() => { setSelectedId(''); setActiveTab('tickets'); }}>
              {currentSystemLabel}
            </button>
            <span className="text-muted-foreground/70">/</span>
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
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList aria-label="一人团队视图" className="max-w-full justify-start overflow-x-auto [&>[role=tab]]:shrink-0">
              <TabsTrigger value="tickets">
                <ListChecks /> 工单
                <span className="ml-0.5 rounded-full bg-background/80 px-1.5 text-xs font-normal tabular-nums text-muted-foreground">
                  {list.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="environment">
                <Server /> 环境
              </TabsTrigger>
              <TabsTrigger value="skills">
                <BookOpen /> 技能
                <span className="ml-0.5 rounded-full bg-background/80 px-1.5 text-xs font-normal tabular-nums text-muted-foreground">
                  {skillList.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="refine">
                <Workflow /> 精炼实验
              </TabsTrigger>
              <TabsTrigger value="learning">
                <Sparkles /> 学习
                <span className="ml-0.5 rounded-full bg-background/80 px-1.5 text-xs font-normal tabular-nums text-muted-foreground">
                  {learnList.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="settings">
                <Settings /> 设置
              </TabsTrigger>
            </TabsList>
            <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 ${meta}`}>
              <span>
                团队 <span className="font-mono text-foreground">{currentTeam ?? '—'}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>{stats?.skills ?? skillList.length} 项技能</span>
              <span aria-hidden="true">·</span>
              <span>{stats?.reuses ?? 0} 次复用</span>
            </div>
          </div>

          {/* 工单 */}
          <TabsContent value="tickets" className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" role="group" aria-label="阶段筛选">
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
                    onClick={() => setStageFilter(f.id)}
                    className={`group min-w-0 text-left transition-all ${panel} p-4 ${
                      active
                        ? 'border-primary/60 bg-primary/[0.03] ring-1 ring-primary/15'
                        : 'hover:border-foreground/20 hover:bg-accent/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-muted-foreground">{f.label}</span>
                      <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${stageMeta.accent}`}>
                        <Icon className="size-4" />
                      </span>
                    </div>
                    <div className="mt-2.5 text-2xl leading-none font-semibold tabular-nums">{stageCounts[f.id]}</div>
                    <div className="mt-2 truncate text-xs text-muted-foreground">{stageMeta.hint}</div>
                  </button>
                );
              })}
            </div>

            <section className={panel} aria-label="工单清单">
              <div className={panelHead}>
                <div className="flex items-center gap-2">
                  <h3 className="font-medium">工单清单 ({list.length})</h3>
                  {filteredTickets.length !== list.length && (
                    <Badge variant="secondary" className="font-normal">筛选出 {filteredTickets.length} 条</Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={ticketSearch}
                      onChange={(e) => setTicketSearch(e.target.value)}
                      placeholder="搜索标题、标签、编号或技能"
                      aria-label="搜索工单"
                      className="h-9 w-60 rounded-md pl-8 text-sm"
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
                  description="提交第一条工单，系统会自动拆解、把环境拉取到沙箱开发测试，再发布到 UAT 验收沉淀。"
                  action={{ label: '提交第一条工单', onClick: openCreateTicket }}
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
                        <TableHead className="h-10 pl-4">工单</TableHead>
                        <TableHead className="h-10">状态</TableHead>
                        <TableHead className="h-10">优先级</TableHead>
                        <TableHead className="h-10">来源</TableHead>
                        <TableHead className="h-10 pr-4 text-right">更新时间</TableHead>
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
                          <TableCell className="py-3 pr-4 text-right text-xs tabular-nums whitespace-nowrap text-muted-foreground">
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
            </section>
          </TabsContent>

          {/* 环境与发布 */}
          <TabsContent value="environment" className="space-y-3">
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
          <TabsContent value="skills" className="space-y-3">
            {skills.error ? (
              <div className={`${panel} p-4`}>
                <ErrorAlert message={soloDevError(skills.error)} onRetry={() => skills.refetch()} />
              </div>
            ) : skills.isFetching && !skills.data ? (
              <div className="grid gap-4 md:grid-cols-2">
                <Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" />
              </div>
            ) : skillList.length === 0 ? (
              <div className={panel}>
                <SectionEmptyState
                  icon={BookOpen}
                  title="还没有沉淀的技能"
                  description={`交付工单后会把实现经验沉淀为可复用技能，沉淀到团队 ${currentTeam ?? '—'}。`}
                />
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {skillList.map((sk) => (
                  <section key={sk.name} className={`${panel} flex flex-col gap-3 p-4`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-status-info/10 text-status-info">
                          <BookOpen className="size-4" />
                        </span>
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-medium">{sk.name}</span>
                            <Badge variant="outline" className="font-mono text-xs">v{sk.version}</Badge>
                          </div>
                          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{sk.description}</p>
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                        复用 {sk.reuseCount}
                      </span>
                    </div>
                    {(sk.tags ?? []).length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {sk.tags.map((t) => (
                          <span key={t} className={chip}>{t}</span>
                        ))}
                      </div>
                    )}
                    {sk.cue && (
                      <div className="rounded-lg bg-muted/50 px-3 py-2 text-xs">
                        <span className="text-muted-foreground">适用线索：</span>{sk.cue}
                      </div>
                    )}
                    <div className="break-all text-xs text-muted-foreground">存储路径：{sk.path}</div>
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
                  </section>
                ))}
              </div>
            )}
          </TabsContent>

          {/* 精炼实验 */}
          <TabsContent value="refine" className="space-y-3">
            <RefinePanel project={project} requirements={list} />
          </TabsContent>

          {/* 学习 */}
          <TabsContent value="learning" className="space-y-3">
            {learning.error ? (
              <div className={`${panel} p-4`}>
                <ErrorAlert message={soloDevError(learning.error)} onRetry={() => learning.refetch()} />
              </div>
            ) : learning.isFetching && !learning.data ? (
              <div className="space-y-2"><Skeleton className="h-14 w-full" /><Skeleton className="h-14 w-full" /></div>
            ) : learnList.length === 0 ? (
              <div className={panel}>
                <SectionEmptyState
                  icon={Sparkles}
                  title="暂无经验条目"
                  description="提交验收反馈、完成自修或复用技能后，经验会沉淀在这里并用于优化 SKILL.md。"
                />
              </div>
            ) : (
              <section className={`${panel} divide-y`} aria-label="自我学习记录">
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
              </section>
            )}
          </TabsContent>

          {/* 设置 */}
          <TabsContent value="settings" className="space-y-3">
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
                  <span>运行环境、Git 仓库绑定与 UAT 发布进度在「环境」页管理。</span>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('environment')}>
                    <Server /> 前往环境与发布
                  </Button>
                </div>
              </section>

              <section className={panel} aria-label="IM 接入">
                <div className={`${panelHead} font-medium`}>
                  <span className="flex items-center gap-1.5">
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
          </TabsContent>
        </Tabs>
      )}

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
