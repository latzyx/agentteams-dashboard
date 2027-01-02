'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, ChevronRight, CircleAlert, LoaderCircle, Play, Plus,
  RefreshCw, Search, Send, Sparkles, Terminal,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  soloDevApi, soloDevError, soloProjectNamePattern, sourceLabels, statusLabels,
  type SoloRequirement, type RequirementStatus,
} from '@/lib/solo-dev-api';
import { RefinePanel } from './refine-panel';
import { RuntimeConfigPanel } from './runtime-config-panel';
import { SystemEnvironmentPanel } from './system-environment-panel';
import { TicketDetail } from './ticket-detail';
import { formatTime, muted, panel, sectionHead, statusTone } from './solo-dev-ui';

type StatusFilter = 'all' | 'active' | 'done' | 'needs_human';

const ACTIVE_STATUSES: RequirementStatus[] = ['intake', 'planned', 'working', 'verifying', 'delivered'];

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '进行中' },
  { id: 'done', label: '已沉淀' },
  { id: 'needs_human', label: '待人工' },
];

function matchStatus(status: RequirementStatus, filter: StatusFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'active') return ACTIVE_STATUSES.includes(status);
  return status === filter;
}

function parseTags(raw: string, fallbackTitle: string): string[] {
  const fromInput = raw.split(/[\s,，]+/).map((t) => t.trim()).filter(Boolean);
  const source = fromInput.length > 0 ? fromInput : fallbackTitle.split(/[\s,，]+/).filter(Boolean);
  return Array.from(new Set(source)).slice(0, 6);
}

export function SoloDevSection() {
  const client = useQueryClient();
  // 页面层级：系统列表 →（系统详情：运行环境 / 工单清单 / 技能与学习 / 精炼实验 / 工作区与 IM）→ 工单详情（交互记录）
  const [viewMode, setViewMode] = useState('systems');
  const [project, setProject] = useState('');
  const [creatingSystem, setCreatingSystem] = useState(false);
  const [newSystemName, setNewSystemName] = useState('');
  const [sysTitle, setSysTitle] = useState('');
  const [sysBody, setSysBody] = useState('');
  const [sysPriority, setSysPriority] = useState('P1');
  const [sysError, setSysError] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');

  const [ticketSearch, setTicketSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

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
  const workspace = useQuery({ queryKey: ['solo-dev', 'workspace', project], queryFn: () => soloDevApi.workspace(project), retry: false });

  const refreshAll = () => client.invalidateQueries({ queryKey: ['solo-dev'] });

  const selectSystem = (next: string) => {
    setViewMode('systems');
    setCreatingSystem(false);
    setSysError('');
    setCreateOpen(false);
    setCreateError('');
    setProject(next);
    setSelectedId('');
    setTicketSearch('');
    setStatusFilter('all');
  };
  const startCreatingSystem = () => {
    setViewMode('systems');
    setCreatingSystem(true);
    setSelectedId('');
    setNewSystemName('');
    setSysTitle('');
    setSysBody('');
    setSysError('');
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
    setSelectedId(res.secondRequirementId);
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
      setSelectedId(req.id);
      toast.success('工单已接入并自动拆解为 4 个角色步骤');
      refreshAll();
    },
    onError: (err) => {
      const message = soloDevError(err);
      setCreateError(message);
      toast.error(message);
    },
  });

  // 新建系统：向后端 /projects/<name>/requirements 提交首条工单，自动建立系统文档（§11.3.3）
  const createSystem = useMutation({
    mutationFn: (name: string) => soloDevApi.create(
      { title: sysTitle.trim(), body: sysBody.trim(), priority: sysPriority, tags: parseTags('', sysTitle.trim()) },
      name,
    ),
    onSuccess: (req, name) => {
      setProject(name);
      setSelectedId(req.id);
      setCreatingSystem(false);
      setNewSystemName('');
      setSysTitle('');
      setSysBody('');
      setSysError('');
      toast.success(`系统「${name}」已创建，首条工单已接入`);
      refreshAll();
    },
    onError: (err) => {
      const message = soloDevError(err);
      setSysError(message);
      toast.error(message);
    },
  });

  const intake = useMutation({
    mutationFn: () => soloDevApi.intake({ source: 'im', from: imFrom.trim() || '@user', text: imText.trim() }, project),
    onSuccess: (req) => {
      setImError('');
      setImText('');
      setSelectedId(req.id);
      toast.success(`IM 工单已接入：${req.title}`);
      refreshAll();
    },
    onError: (err) => {
      const message = soloDevError(err);
      setImError(message);
      toast.error(message);
    },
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
  const projectList = projects.data?.projects ?? [];
  const currentTeam = project
    ? projectList.find((p) => p.name === project)?.team ?? project
    : projects.data?.defaultTeam;
  const currentSystemLabel = project || '默认系统';
  const skillList = skills.data ?? [];
  const learnList = learning.data ?? [];
  const fileList = workspace.data ?? [];
  const stats = overview.data?.stats;
  const loading = projects.isFetching || overview.isFetching || requirements.isFetching || skills.isFetching || learning.isFetching;

  const filterCounts = useMemo(() => ({
    all: list.length,
    active: list.filter((r) => matchStatus(r.status, 'active')).length,
    done: list.filter((r) => r.status === 'done').length,
    needs_human: list.filter((r) => r.status === 'needs_human').length,
  }), [list]);

  const filteredTickets = useMemo(() => {
    const keyword = ticketSearch.trim().toLowerCase();
    return list.filter((item) => {
      if (!matchStatus(item.status, statusFilter)) return false;
      if (!keyword) return true;
      const haystack = [item.title, item.id, item.body, ...(item.tags ?? []), ...(item.matchedSkills ?? [])]
        .join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
  }, [list, statusFilter, ticketSearch]);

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
    <div className="space-y-4 pb-6 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <Sparkles className="size-5 text-primary" /> 一人开发团队
          </h1>
          <p className={muted}>按系统分组管理：每个系统有独立运行环境与 Git 仓库，工单按清单流转，点进工单查看交互记录</p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={refreshAll} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} /> 刷新
          </Button>
          <Button size="sm" onClick={() => demo.mutate()} disabled={demo.isPending || creatingSystem}>
            {demo.isPending ? <LoaderCircle className="animate-spin" /> : <Play />} 一键运行演示闭环
          </Button>
        </div>
      </div>

      <Tabs value={viewMode} onValueChange={setViewMode}>
        <TabsList>
          <TabsTrigger value="systems">系统与工单</TabsTrigger>
          <TabsTrigger value="config">运行配置（全局）</TabsTrigger>
        </TabsList>

        <TabsContent value="systems" className="mt-3">
          <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <aside className={`${panel} space-y-2 p-3 self-start`} aria-label="系统列表">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">系统列表</span>
                <Button size="sm" variant={creatingSystem ? 'secondary' : 'outline'} onClick={startCreatingSystem}>
                  <Plus /> 新建系统
                </Button>
              </div>
              <div className="divide-y rounded-lg border">
                <button
                  type="button"
                  aria-label="系统 默认系统"
                  aria-pressed={!creatingSystem && project === ''}
                  onClick={() => selectSystem('')}
                  className={`flex w-full flex-col gap-0.5 p-2.5 text-left transition-colors hover:bg-accent ${!creatingSystem && project === '' ? 'bg-accent' : ''}`}
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    默认系统
                    <Badge variant="outline" className="text-[10px]">默认</Badge>
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {projects.data?.defaultTeam ?? 'solo-dev-team'}
                  </span>
                </button>
                {projectList.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    aria-label={`系统 ${p.name}`}
                    aria-pressed={!creatingSystem && project === p.name}
                    onClick={() => selectSystem(p.name)}
                    className={`flex w-full flex-col gap-0.5 p-2.5 text-left transition-colors hover:bg-accent ${!creatingSystem && project === p.name ? 'bg-accent' : ''}`}
                  >
                    <span className="font-medium break-all">{p.name}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{p.team}</span>
                  </button>
                ))}
              </div>
              {projects.isFetching && !projects.data && (
                <div className="space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              )}
              {projects.data && projectList.length === 0 && (
                <p className="text-xs text-muted-foreground">还没有命名系统；点击「新建系统」提交首条工单即可建档。</p>
              )}
              <div className="border-t pt-2 text-[11px] text-muted-foreground">
                共 {projectList.length + 1} 个系统 · 每个系统独立工单池、技能与 Git 仓库
              </div>
            </aside>

            <div className="min-w-0 space-y-4">
              {creatingSystem ? (
                <form onSubmit={submitCreateSystem} className={`${panel} space-y-3 p-4`} aria-label="新建系统">
                  <div>
                    <div className="font-medium">新建系统</div>
                    <p className={muted}>
                      输入系统名并提交首条工单，后端自动建立系统并接入这条工单；系统名规则：3-64 位小写字母、数字、连字符，字母开头。
                    </p>
                  </div>
                  {sysError && (
                    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
                      {sysError}
                    </p>
                  )}
                  <label className="block space-y-1">
                    <span className="text-xs text-muted-foreground">系统名称</span>
                    <Input
                      value={newSystemName}
                      onChange={(e) => setNewSystemName(e.target.value)}
                      placeholder="如 web-shop"
                      aria-label="系统名称"
                      className="font-mono"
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
                      placeholder="补充说明、验收要求（选填）" aria-label="工单说明" rows={2} />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <NativeSelect value={sysPriority} onChange={(e) => setSysPriority(e.target.value)} aria-label="优先级">
                      <option value="P0">P0</option>
                      <option value="P1">P1</option>
                      <option value="P2">P2</option>
                    </NativeSelect>
                    <Button type="submit" size="sm" disabled={createSystem.isPending}>
                      {createSystem.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 创建系统并接入工单
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setCreatingSystem(false)}>
                      取消
                    </Button>
                  </div>
                </form>
              ) : selected ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => setSelectedId('')}>
                      <ArrowLeft /> 返回工单清单
                    </Button>
                    <span className="text-xs text-muted-foreground">
                      系统：{currentSystemLabel} / 工单详情
                    </span>
                  </div>
                  <div className={`${panel} p-4`}>
                    <TicketDetail
                      req={selected}
                      busy={step.isPending || run.isPending}
                      onStep={() => step.mutate()}
                      onRun={() => run.mutate()}
                      rating={rating} setRating={setRating} comment={comment} setComment={setComment}
                      onFeedback={submitFeedback} feedbackBusy={feedback.isPending}
                    />
                  </div>
                </div>
              ) : (
                <>
                  <section className={`${panel} space-y-3 p-4`} aria-label="系统概览">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="text-base font-semibold">{currentSystemLabel}</div>
                        <div className="text-xs text-muted-foreground">
                          技能沉淀目标团队：<span className="font-mono">{currentTeam ?? '—'}</span>
                        </div>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => overview.refetch()} disabled={overview.isFetching}>
                        <RefreshCw className={overview.isFetching ? 'animate-spin' : ''} /> 刷新概览
                      </Button>
                    </div>
                    {overview.error && (
                      <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
                        {soloDevError(overview.error)}
                      </p>
                    )}
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {[
                        { label: '工单总数', value: stats?.requirements ?? 0 },
                        { label: '已交付沉淀', value: stats?.done ?? 0 },
                        { label: '沉淀技能', value: stats?.skills ?? 0 },
                        { label: '复用 / 自修', value: `${stats?.reuses ?? 0} / ${stats?.heals ?? 0}` },
                      ].map((card) => (
                        <div key={card.label} className="rounded-lg border p-3">
                          <div className="text-xs text-muted-foreground">{card.label}</div>
                          <div className="mt-1 text-xl font-semibold tabular-nums">{card.value}</div>
                        </div>
                      ))}
                    </div>
                    {(overview.data?.stages ?? []).length > 0 && (
                      <div className="flex flex-wrap items-center gap-2" aria-label="闭环阶段">
                        {(overview.data?.stages ?? []).map((stage, index) => (
                          <div key={stage.id} className="flex items-center gap-2">
                            <span className="rounded-lg border px-2.5 py-1 text-xs">
                              {stage.label} <strong className="tabular-nums">{stage.count}</strong>
                            </span>
                            {index < (overview.data?.stages.length ?? 0) - 1 && <ChevronRight className="size-3 text-muted-foreground" />}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <SystemEnvironmentPanel
                    project={project}
                    systemLabel={currentSystemLabel}
                    onOpenGlobalConfig={() => setViewMode('config')}
                  />

                  <section className={`${panel} space-y-3 p-4`} aria-label="工单清单">
                    <div className={sectionHead}>
                      <div>
                        <div className="font-medium">工单清单 ({list.length})</div>
                        <p className="text-xs text-muted-foreground">点击任意工单进入详情，查看角色计划、交互记录与回归自修过程。</p>
                      </div>
                      <Button size="sm" onClick={() => { setCreateError(''); setCreateOpen(true); }}>
                        <Plus /> 提交工单
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-48 flex-1">
                        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          value={ticketSearch}
                          onChange={(e) => setTicketSearch(e.target.value)}
                          placeholder="搜索工单标题、标签或编号"
                          aria-label="搜索工单"
                          className="pl-8"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="状态筛选">
                        {STATUS_FILTERS.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            aria-pressed={statusFilter === f.id}
                            onClick={() => setStatusFilter(f.id)}
                            className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                              statusFilter === f.id ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'
                            }`}
                          >
                            {f.label} {filterCounts[f.id]}
                          </button>
                        ))}
                      </div>
                    </div>

                    {requirements.error && (
                      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
                        <span>{soloDevError(requirements.error)}</span>
                        <Button size="sm" variant="outline" onClick={() => requirements.refetch()} disabled={requirements.isFetching}>重试</Button>
                      </div>
                    )}

                    <div className="overflow-hidden rounded-lg border divide-y">
                      {requirements.isFetching && !requirements.data ? (
                        <div className="space-y-2 p-3">
                          <Skeleton className="h-12 w-full" />
                          <Skeleton className="h-12 w-full" />
                        </div>
                      ) : list.length === 0 ? (
                        <div className="space-y-2 p-6 text-center">
                          <p className="text-muted-foreground">这个系统还没有工单。</p>
                          <p className="text-xs text-muted-foreground">点击「提交工单」新建第一条，或点击右上角「一键运行演示闭环」试一遍。</p>
                        </div>
                      ) : filteredTickets.length === 0 ? (
                        <div className="space-y-2 p-6 text-center text-muted-foreground">
                          <p>没有符合当前搜索 / 筛选条件的工单。</p>
                          <Button size="sm" variant="outline"
                            onClick={() => { setTicketSearch(''); setStatusFilter('all'); }}>
                            清除筛选
                          </Button>
                        </div>
                      ) : filteredTickets.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={`工单 ${item.title}`}
                          onClick={() => setSelectedId(item.id)}
                          className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3 text-left transition-colors hover:bg-accent"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="truncate font-medium">{item.title}</span>
                              <code className="text-[10px] text-muted-foreground">{item.id}</code>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                              <span className="rounded bg-muted px-1.5 py-0.5">{sourceLabels[item.source] ?? item.source}</span>
                              <span>{item.priority}</span>
                              <span>· 更新 {formatTime(item.updatedAt)}</span>
                              {(item.tags ?? []).slice(0, 4).map((t) => (
                                <Badge key={t} variant="outline" className="text-[10px]">{t}</Badge>
                              ))}
                              {(item.matchedSkills ?? []).map((name) => (
                                <Badge key={name} variant="secondary" className="text-[10px]">复用 {name}</Badge>
                              ))}
                              {item.refineRole && (
                                <Badge variant="outline" className="text-[10px]">探针 · {item.refineRole}</Badge>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-xs ${statusTone(item.status)}`}>
                              {statusLabels[item.status]}
                            </span>
                            <ChevronRight className="size-4 text-muted-foreground" />
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>

                  <div className="grid gap-4 xl:grid-cols-2">
                    <section className={`${panel} space-y-3 p-4`} aria-label="技能沉淀">
                      <div>
                        <div className="font-medium">技能沉淀 ({skillList.length})</div>
                        <p className="text-xs text-muted-foreground">
                          目标团队：<span className="font-mono">{currentTeam ?? '—'}</span>，交付工单后自动生成 SKILL.md；可用
                          <code className="mx-1 rounded bg-muted px-1 py-0.5">GET /api/v1/skills?team={currentTeam}</code>
                          查询。
                        </p>
                      </div>
                      {skills.error && (
                        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
                          {soloDevError(skills.error)}
                        </p>
                      )}
                      {skills.isFetching && !skills.data ? (
                        <div className="space-y-2"><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></div>
                      ) : skillList.length === 0 ? (
                        <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                          还没有沉淀的技能包：工单交付后会自动生成。
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {skillList.map((sk) => (
                            <div key={sk.name} className="space-y-2 rounded-lg border p-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-medium flex items-center gap-1.5 break-all">
                                    <BookOpen className="size-4 shrink-0 text-primary" />{sk.name}
                                  </div>
                                  <div className={muted}>{sk.description}</div>
                                </div>
                                <Badge variant="outline">v{sk.version}</Badge>
                              </div>
                              <div className="flex flex-wrap gap-1.5 text-xs">
                                <Badge variant="secondary">复用 {sk.reuseCount} 次</Badge>
                                {(sk.tags ?? []).map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
                              </div>
                              {sk.cue && (
                                <div className="rounded-lg bg-muted/60 p-2 text-xs">
                                  <span className="text-muted-foreground">适用线索：</span>{sk.cue}
                                </div>
                              )}
                              <div className="text-xs text-muted-foreground break-all">存储路径：{sk.path}</div>
                              {sk.lessons.length > 0 && (
                                <div className="rounded-lg bg-amber-500/10 p-2 text-xs">
                                  <div className="font-medium">自我学习回写</div>
                                  {(sk.lessons ?? []).map((lesson, i) => <div key={i}>· {lesson}</div>)}
                                </div>
                              )}
                              {(sk.steps ?? []).length > 0 && (
                                <details className="text-xs">
                                  <summary className="cursor-pointer text-primary">查看执行步骤（{sk.steps.length}）</summary>
                                  <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                                    {(sk.steps ?? []).map((s, i) => <li key={i}>{s}</li>)}
                                  </ol>
                                </details>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className={`${panel} space-y-3 p-4`} aria-label="自我学习">
                      <div>
                        <div className="font-medium">自我学习 ({learnList.length})</div>
                        <p className="text-xs text-muted-foreground">用户反馈、自查自修和技能复用都会沉淀为本系统的经验条目。</p>
                      </div>
                      {learning.error && (
                        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
                          {soloDevError(learning.error)}
                        </p>
                      )}
                      <div className="divide-y rounded-lg border">
                        {learning.isFetching && !learning.data ? (
                          <div className="space-y-2 p-3"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-full" /></div>
                        ) : learnList.length === 0 ? (
                          <p className="p-4 text-center text-xs text-muted-foreground">暂无经验条目</p>
                        ) : learnList.map((entry) => (
                          <div key={entry.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="secondary">
                                  {entry.kind === 'feedback' ? `用户反馈 ${entry.rating}/5` : entry.kind === 'self-heal' ? '自查自修' : '技能复用'}
                                </Badge>
                                <span className="font-medium">{entry.skillName}</span>
                                {entry.appliedToSkill && <Badge variant="outline" className="text-emerald-700 dark:text-emerald-300">已回写 SKILL.md</Badge>}
                              </div>
                              <div>{entry.summary}</div>
                            </div>
                            <span className="text-xs text-muted-foreground">{formatTime(entry.at)}</span>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>

                  <RefinePanel project={project} requirements={list} />

                  <div className="grid gap-4 xl:grid-cols-2">
                    <section className={`${panel} space-y-2 p-4`} aria-label="示例系统工作区">
                      <div className="font-medium flex items-center gap-1.5"><Terminal className="size-4" /> 示例系统工作区</div>
                      <p className={muted}>当前系统「{currentSystemLabel}」的工作区文件（对象存储 solodev/workspace/），检查与自修都作用在它上面。</p>
                      {workspace.error && (
                        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
                          {soloDevError(workspace.error)}
                        </p>
                      )}
                      <div className="max-h-72 space-y-2 overflow-auto">
                        {fileList.map((f) => (
                          <details key={f.path} className="rounded-lg border p-2 text-xs">
                            <summary className="cursor-pointer font-mono">{f.path.replace('solodev/workspace/', '')}</summary>
                            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{f.content}</pre>
                          </details>
                        ))}
                        {fileList.length === 0 && <p className={muted}>提交第一条工单后初始化示例工程。</p>}
                      </div>
                    </section>

                    <section className={`${panel} space-y-2 p-4`} aria-label="IM 接入">
                      <div className="font-medium flex items-center gap-1.5"><Send className="size-4" /> 模拟 IM 消息接单</div>
                      <p className={muted}>企业微信等 IM 或配置化多源同步可调用同一入口，为当前系统自动提取标题、标签并拆解角色任务。</p>
                      <form onSubmit={submitIntake} className="space-y-2">
                        <Input value={imFrom} onChange={(e) => setImFrom(e.target.value)} aria-label="IM 发送者" placeholder="@发送者" />
                        <Textarea value={imText} onChange={(e) => setImText(e.target.value)} rows={3}
                          aria-label="IM 消息内容" placeholder="第一行作为标题，后续作为需求说明" />
                        {imError && <p role="alert" className="text-xs text-destructive">{imError}</p>}
                        <Button type="submit" size="sm" disabled={intake.isPending}>
                          {intake.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 从 IM 文本生成需求
                        </Button>
                      </form>
                      <div className="rounded-lg bg-muted/60 p-2 font-mono text-xs break-all">
                        POST /api/agentteams/enterprise/solo-dev/intake<br />
                        {`{"source":"im","from":"@user","text":"请为表单增加必填项校验"}`}
                      </div>
                    </section>
                  </div>
                </>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="config" className="mt-3">
          <RuntimeConfigPanel />
        </TabsContent>
      </Tabs>

      <Dialog open={createOpen} onOpenChange={(open) => { setCreateOpen(open); if (!open) setCreateError(''); }}>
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
            {createError && (
              <p role="alert" className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {createError}
              </p>
            )}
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

