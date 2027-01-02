'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, ChevronLeft, ChevronRight, CircleAlert, Cloud, GitBranch,
  ListChecks, LoaderCircle, Play, Plus, RefreshCw, Search, Send, Server, Settings,
  Sparkles, Workflow,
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
import {
  soloDevApi, soloDevError, soloProjectNamePattern, sourceLabels, statusLabels,
  type RequirementStatus, type SoloRequirement,
} from '@/lib/solo-dev-api';
import { RefinePanel } from './refine-panel';
import { RuntimeConfigPanel } from './runtime-config-panel';
import { SystemEnvironmentPanel } from './system-environment-panel';
import { TicketDetail } from './ticket-detail';
import {
  countStages, formatTime, matchStage, muted, panel, sectionHead, STAGE_FILTERS,
  statusTone, type StageID,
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
  const [page, setPage] = useState(1);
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
    setPage(1);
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

  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageStart = filteredTickets.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const pageEnd = Math.min(currentPage * pageSize, filteredTickets.length);
  const pageItems = filteredTickets.slice((currentPage - 1) * pageSize, currentPage * pageSize);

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
      <div className={sectionHead}>
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <Sparkles className="size-5 text-primary" /> 一人开发团队
          </h1>
          <p className={muted}>
            默认云盘工作区（无需 Git），按需接入 Git 沙箱；工单从获取环境到沙箱开发测试，直到发布 UAT 验收沉淀全程可追踪
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={refreshAll} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} /> 刷新
          </Button>
          <Button size="sm" onClick={openSystemDialog}>
            <Plus /> 新建系统
          </Button>
        </div>
      </div>

      <Tabs value={viewMode} onValueChange={setViewMode}>
        <TabsList>
          <TabsTrigger value="systems">系统</TabsTrigger>
          <TabsTrigger value="config">
            <Settings className="size-3.5" /> 运行配置（全局）
          </TabsTrigger>
        </TabsList>

        <TabsContent value="systems" className="mt-3">
          <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <aside className={`${panel} space-y-2 p-3 self-start`} aria-label="系统列表">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-medium text-muted-foreground">系统列表</span>
                <span className="text-[11px] tabular-nums text-muted-foreground">{projectList.length + 1} 个</span>
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={systemSearch}
                  onChange={(e) => setSystemSearch(e.target.value)}
                  placeholder="搜索系统名称"
                  aria-label="搜索系统"
                  className="h-8 pl-8 text-xs"
                />
              </div>
              <div className="space-y-1">
                <button
                  type="button"
                  aria-label="系统 默认系统"
                  aria-pressed={project === ''}
                  onClick={() => selectSystem('')}
                  className={`flex w-full items-start gap-2 rounded-lg border p-2.5 text-left transition-colors ${
                    project === '' ? 'border-primary/40 bg-accent' : 'border-transparent hover:bg-accent'
                  }`}
                >
                  <Cloud className="mt-0.5 size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-medium">
                      默认系统
                      <Badge variant="outline" className="text-[10px]">默认</Badge>
                    </span>
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      {projects.data?.defaultTeam ?? 'solo-dev-team'}
                    </span>
                  </span>
                </button>
                {filteredProjects.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    aria-label={`系统 ${p.name}`}
                    aria-pressed={project === p.name}
                    onClick={() => selectSystem(p.name)}
                    className={`flex w-full items-start gap-2 rounded-lg border p-2.5 text-left transition-colors ${
                      project === p.name ? 'border-primary/40 bg-accent' : 'border-transparent hover:bg-accent'
                    }`}
                  >
                    <Cloud className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium break-all">{p.name}</span>
                      <span className="block font-mono text-[11px] text-muted-foreground">{p.team}</span>
                    </span>
                  </button>
                ))}
              </div>
              {projects.isFetching && !projects.data && (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              )}
              {projects.data && projectList.length === 0 && (
                <p className="px-1 text-xs text-muted-foreground">
                  还没有命名系统，点击右上角「新建系统」。每个系统有独立工单池、技能与云盘工作区，可按需接入 Git 仓库。
                </p>
              )}
              {projectList.length > 0 && filteredProjects.length === 0 && (
                <p className="px-1 text-xs text-muted-foreground">没有匹配「{systemSearch.trim()}」的系统。</p>
              )}
            </aside>

            <div className="min-w-0 space-y-4">
              {selected ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => setSelectedId('')}>
                        <ArrowLeft /> 返回工单清单
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        系统 / {currentSystemLabel} / 工单 / {selected.title}
                      </span>
                    </div>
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
                <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-3">
                  <section className={`${panel} space-y-3 p-4`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-semibold">{currentSystemLabel}</h2>
                          <Badge variant="outline" className="gap-1">
                            <Cloud className="size-3" /> 云盘工作区
                          </Badge>
                          {execution && (
                            <Badge variant="outline" className="gap-1">
                              <GitBranch className="size-3" /> {execution.source?.url || execution.source?.path || 'Git 已连接'}
                            </Badge>
                          )}
                          <Badge variant="outline">团队 {currentTeam ?? '—'}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          独立工单池、技能沉淀（目标团队 {currentTeam ?? '—'}）与独立运行环境
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" variant="outline" onClick={() => demo.mutate()} disabled={demo.isPending}>
                          {demo.isPending ? <LoaderCircle className="animate-spin" /> : <Play />} 一键运行演示闭环
                        </Button>
                        <Button size="sm" onClick={() => { setCreateError(''); setCreateOpen(true); }}>
                          <Plus /> 提交工单
                        </Button>
                      </div>
                    </div>
                    <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
                      <TabsTrigger value="tickets"><ListChecks className="size-3.5" /> 工单 ({list.length})</TabsTrigger>
                      <TabsTrigger value="environment"><Server className="size-3.5" /> 环境</TabsTrigger>
                      <TabsTrigger value="skills"><BookOpen className="size-3.5" /> 技能 ({skillList.length})</TabsTrigger>
                      <TabsTrigger value="refine"><Workflow className="size-3.5" /> 精炼实验</TabsTrigger>
                      <TabsTrigger value="learning"><Sparkles className="size-3.5" /> 学习 ({learnList.length})</TabsTrigger>
                      <TabsTrigger value="settings"><Settings className="size-3.5" /> 设置</TabsTrigger>
                    </TabsList>
                  </section>

                  {/* 工单：默认首个标签页，统计卡 + 筛选 + 排序 + 分页 */}
                  <TabsContent value="tickets" className="space-y-3">
                    <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="阶段统计">
                      {([
                        { id: 'all' as StageID, label: '工单总数', value: stageCounts.all },
                        { id: 'queue' as StageID, label: '待入沙箱', value: stageCounts.queue },
                        { id: 'sandbox' as StageID, label: '沙箱开发 / 测试', value: stageCounts.sandbox },
                        { id: 'uat' as StageID, label: 'UAT 待验收', value: stageCounts.uat },
                        { id: 'done' as StageID, label: '已验收沉淀', value: stageCounts.done },
                      ]).map((card) => (
                        <button
                          key={card.id}
                          type="button"
                          aria-pressed={stageFilter === card.id}
                          onClick={() => { setStageFilter(card.id); setPage(1); }}
                          className={`${panel} p-3 text-left transition-colors hover:bg-accent ${
                            stageFilter === card.id ? 'border-primary/50 bg-accent' : ''
                          }`}
                        >
                          <div className="text-xs text-muted-foreground">{card.label}</div>
                          <div className="mt-1 text-2xl font-semibold tabular-nums">{card.value}</div>
                        </button>
                      ))}
                    </div>

                    <section className={`${panel} space-y-3 p-4`} aria-label="工单清单">
                      <div className={sectionHead}>
                        <div>
                          <div className="font-medium">工单清单 ({list.length})</div>
                          <p className="text-xs text-muted-foreground">
                            工单多时用阶段筛选、关键字搜索与排序定位；点击工单标题进入详情查看交互记录与 UAT 验收。
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-48 flex-1">
                          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            value={ticketSearch}
                            onChange={(e) => { setTicketSearch(e.target.value); setPage(1); }}
                            placeholder="搜索工单标题、标签、编号或技能"
                            aria-label="搜索工单"
                            className="pl-8"
                          />
                        </div>
                        <NativeSelect
                          value={sortBy}
                          onChange={(e) => { setSortBy(e.target.value as SortBy); setPage(1); }}
                          aria-label="排序方式"
                          className="h-8 w-32 text-xs"
                        >
                          <option value="updated">按更新时间</option>
                          <option value="created">按创建时间</option>
                          <option value="priority">按优先级</option>
                        </NativeSelect>
                        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="阶段筛选">
                          {STAGE_FILTERS.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              aria-pressed={stageFilter === f.id}
                              onClick={() => { setStageFilter(f.id); setPage(1); }}
                              className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                                stageFilter === f.id ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-accent'
                              }`}
                            >
                              {f.label} {stageCounts[f.id]}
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

                      <div className="overflow-hidden rounded-lg border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>工单</TableHead>
                              <TableHead>阶段</TableHead>
                              <TableHead>优先级</TableHead>
                              <TableHead>来源</TableHead>
                              <TableHead>技能</TableHead>
                              <TableHead>更新时间</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {requirements.isFetching && !requirements.data ? (
                              <TableRow>
                                <TableCell colSpan={6} className="p-4">
                                  <div className="space-y-2">
                                    <Skeleton className="h-8 w-full" />
                                    <Skeleton className="h-8 w-full" />
                                  </div>
                                </TableCell>
                              </TableRow>
                            ) : list.length === 0 ? (
                              <TableRow>
                                <TableCell colSpan={6} className="py-12 text-center text-muted-foreground">
                                  <div className="space-y-2">
                                    <p>这个系统还没有工单。</p>
                                    <Button size="sm" variant="outline" onClick={() => { setCreateError(''); setCreateOpen(true); }}>
                                      <Plus /> 提交第一条工单
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ) : filteredTickets.length === 0 ? (
                              <TableRow>
                                <TableCell colSpan={6} className="py-12 text-center text-muted-foreground">
                                  <div className="space-y-2">
                                    <p>没有符合当前搜索 / 筛选条件的工单。</p>
                                    <Button size="sm" variant="outline"
                                      onClick={() => { setTicketSearch(''); setStageFilter('all'); setPage(1); }}>
                                      清除筛选
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ) : pageItems.map((item) => (
                              <TableRow key={item.id} className="hover:bg-accent/50">
                                <TableCell className="max-w-md whitespace-normal">
                                  <button
                                    type="button"
                                    aria-label={`工单 ${item.title}`}
                                    onClick={() => openTicket(item.id)}
                                    className="text-left font-medium hover:underline"
                                  >
                                    {item.title}
                                  </button>
                                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                    <code className="text-[10px]">{item.id}</code>
                                    {(item.tags ?? []).slice(0, 4).map((t) => (
                                      <Badge key={t} variant="outline" className="text-[10px]">{t}</Badge>
                                    ))}
                                    {item.refineRole && <Badge variant="outline" className="text-[10px]">探针 · {item.refineRole}</Badge>}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <span className={`rounded-md px-1.5 py-0.5 text-xs ${statusTone(item.status)}`}>
                                    {statusLabels[item.status]}
                                  </span>
                                </TableCell>
                                <TableCell>{item.priority}</TableCell>
                                <TableCell>{sourceLabels[item.source] ?? item.source}</TableCell>
                                <TableCell className="whitespace-normal">
                                  {(item.matchedSkills ?? []).length > 0 ? (
                                    <div className="flex flex-wrap gap-1">
                                      {(item.matchedSkills ?? []).map((name) => (
                                        <Badge key={name} variant="secondary" className="text-[10px]">复用 {name}</Badge>
                                      ))}
                                    </div>
                                  ) : <span className="text-muted-foreground">—</span>}
                                </TableCell>
                                <TableCell className="whitespace-normal text-xs text-muted-foreground">
                                  {formatTime(item.updatedAt)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>

                      {filteredTickets.length > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" aria-label="分页">
                          <span className="tabular-nums">
                            第 {pageStart}-{pageEnd} 条，共 {filteredTickets.length} 条
                            {filteredTickets.length !== list.length ? `（已筛选，全部 ${list.length} 条）` : ''}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <NativeSelect
                              value={String(pageSize)}
                              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                              aria-label="每页条数"
                              className="h-8 w-24 text-xs"
                            >
                              <option value="10">10 条/页</option>
                              <option value="20">20 条/页</option>
                              <option value="50">50 条/页</option>
                            </NativeSelect>
                            <Button size="sm" variant="outline" disabled={currentPage <= 1}
                              onClick={() => setPage((p) => Math.max(1, Math.min(p, totalPages) - 1))}>
                              <ChevronLeft /> 上一页
                            </Button>
                            <span className="tabular-nums">第 {currentPage} / {totalPages} 页</span>
                            <Button size="sm" variant="outline" disabled={currentPage >= totalPages}
                              onClick={() => setPage((p) => Math.min(totalPages, Math.min(p, totalPages) + 1))}>
                              下一页 <ChevronRight />
                            </Button>
                          </div>
                        </div>
                      )}
                    </section>
                  </TabsContent>

                  {/* 环境与发布 */}
                  <TabsContent value="environment">
                    <SystemEnvironmentPanel
                      project={project}
                      systemLabel={currentSystemLabel}
                      requirements={list}
                      onOpenGlobalConfig={() => setViewMode('config')}
                      onStageSelect={(stage) => {
                        setStageFilter(stage);
                        setPage(1);
                        setActiveTab('tickets');
                      }}
                    />
                  </TabsContent>

                  {/* 技能 */}
                  <TabsContent value="skills" className="space-y-3">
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
                        <div className="space-y-2"><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div>
                      ) : skillList.length === 0 ? (
                        <p className="rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
                          还没有沉淀的技能包：工单交付后会自动生成。
                        </p>
                      ) : (
                        <div className="grid gap-3 md:grid-cols-2">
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
                  </TabsContent>

                  {/* 精炼实验 */}
                  <TabsContent value="refine">
                    <RefinePanel project={project} requirements={list} />
                  </TabsContent>

                  {/* 学习 */}
                  <TabsContent value="learning">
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
                          <p className="p-8 text-center text-xs text-muted-foreground">暂无经验条目</p>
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
                  </TabsContent>

                  {/* 设置 */}
                  <TabsContent value="settings" className="space-y-4">
                    <section className={`${panel} p-4`} aria-label="系统信息">
                      <div className="mb-3 font-medium">系统信息</div>
                      <dl className="grid gap-3 text-xs sm:grid-cols-3 lg:grid-cols-5">
                        <div><dt className="text-muted-foreground">系统名称</dt><dd className="mt-1 font-mono">{currentSystemLabel}</dd></div>
                        <div><dt className="text-muted-foreground">系统标识</dt><dd className="mt-1 font-mono">{project || '（默认，走旧路径）'}</dd></div>
                        <div><dt className="text-muted-foreground">默认环境</dt><dd className="mt-1">云盘工作区{execution ? ' + Git 仓库' : '（可选接 Git）'}</dd></div>
                        <div><dt className="text-muted-foreground">技能沉淀团队</dt><dd className="mt-1 font-mono">{currentTeam ?? '—'}</dd></div>
                        <div><dt className="text-muted-foreground">工单 / 技能</dt><dd className="mt-1 tabular-nums">{stats?.requirements ?? list.length} / {skillList.length}</dd></div>
                      </dl>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
                        <span>运行环境、Git 仓库绑定与 UAT 发布进度在「环境」页管理；默认使用云盘工作区，无需 Git。</span>
                        <Button size="sm" variant="outline" onClick={() => setActiveTab('environment')}>
                          <Server /> 前往环境与发布
                        </Button>
                      </div>
                    </section>

                    <section className={`${panel} max-w-3xl space-y-2 p-4`} aria-label="IM 接入">
                      <div className="font-medium flex items-center gap-1.5"><Send className="size-4" /> IM 接入（模拟消息接单）</div>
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
                  </TabsContent>
                </Tabs>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="config" className="mt-3">
          <div className="max-w-5xl">
            <RuntimeConfigPanel />
          </div>
        </TabsContent>
      </Tabs>

      {/* 新建系统对话框（提交首条工单自动建档） */}
      <Dialog open={systemDialogOpen} onOpenChange={(open) => { if (!createSystem.isPending) { setSystemDialogOpen(open); if (!open) setSysError(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建系统</DialogTitle>
            <DialogDescription>
              每个系统默认使用云盘工作区（无需 Git），拥有独立工单池与技能沉淀；需要代码开发时可在「环境」页绑定 Git 仓库。
              填写系统名并提交首条工单，后端会自动建档。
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
            {sysError && (
              <p role="alert" className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {sysError}
              </p>
            )}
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
