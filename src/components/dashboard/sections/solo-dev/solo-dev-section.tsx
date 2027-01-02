'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen, CheckCircle2, ChevronRight, CircleAlert, LoaderCircle, Play,
  Plus, RefreshCw, RotateCcw, Save, Send, SlidersHorizontal, Sparkles, Terminal, Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  soloDevApi, soloDevError, soloProjectNamePattern, sourceLabels, statusLabels,
  type SoloConfigInput, type SoloConfigView, type SoloRequirement,
} from '@/lib/solo-dev-api';

const panel = 'min-w-0 rounded-xl border bg-card text-card-foreground';
const muted = 'text-sm text-muted-foreground';

function time(value?: string) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
}

function statusTone(status: string) {
  if (status === 'done') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  if (status === 'needs_human' || status === 'failed') return 'bg-red-500/15 text-red-700 dark:text-red-300';
  if (status === 'verifying' || status === 'healed') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  return 'bg-primary/10 text-primary';
}

const emptyConfigForm: SoloConfigInput = {
  execLayer: '', execRoot: '', execRuntime: '', execAdapter: '', refineAdapter: '',
};
const configSourceLabels: Record<string, string> = {
  stored: '后台已配置', env: '环境变量', default: '默认',
};
const configFields: { key: keyof SoloConfigInput; label: string }[] = [
  { key: 'execLayer', label: '执行层' },
  { key: 'execRoot', label: 'git-sandbox 根目录' },
  { key: 'execRuntime', label: '运行时' },
  { key: 'execAdapter', label: 'harness 适配器' },
  { key: 'refineAdapter', label: '技能精炼提案器' },
];

function configFormFrom(view?: SoloConfigView): SoloConfigInput {
  const cfg = view?.config ?? {};
  return {
    execLayer: cfg.execLayer ?? '',
    execRoot: cfg.execRoot ?? '',
    execRuntime: cfg.execRuntime ?? '',
    execAdapter: cfg.execAdapter ?? '',
    refineAdapter: cfg.refineAdapter ?? '',
  };
}

function configSourceTone(source?: string) {
  if (source === 'stored') return 'bg-primary/10 text-primary';
  if (source === 'env') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  return 'bg-muted text-muted-foreground';
}

function RuntimeConfigPanel() {
  const client = useQueryClient();
  const config = useQuery({
    queryKey: ['solo-dev', 'config'],
    queryFn: soloDevApi.config,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [form, setForm] = useState<SoloConfigInput>(emptyConfigForm);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    if (config.data) setForm(configFormFrom(config.data));
  }, [config.data]);

  const save = useMutation({
    mutationFn: (input: SoloConfigInput) => soloDevApi.saveConfig(input),
    onSuccess: (view) => {
      setSaveError('');
      client.setQueryData(['solo-dev', 'config'], view);
      setForm(configFormFrom(view));
      toast.success('运行配置已保存并热生效');
    },
    onError: (err) => {
      const message = soloDevError(err);
      setSaveError(message);
      toast.error(message);
    },
  });

  const view = config.data;
  const stored = view?.config ?? {};
  const effective = view?.effective;
  const sources = effective?.sources ?? {};
  const warnings = effective?.warnings ?? [];
  const envNames = view?.envNames ?? {};
  const adapters = view?.registered?.execAdapters ?? [];
  const proposers = view?.registered?.refineProposers ?? [];
  const adapterChoices = form.execAdapter && !adapters.includes(form.execAdapter)
    ? [...adapters, form.execAdapter] : adapters;
  const proposerChoices = form.refineAdapter && !proposers.includes(form.refineAdapter)
    ? [...proposers, form.refineAdapter] : proposers;
  const layerForHint = form.execLayer || (sources.execLayer === 'env' ? effective?.execLayer ?? '' : '');
  const harnessRisk = form.execRuntime === 'harness' &&
    (layerForHint !== 'git-sandbox' || !form.execAdapter.trim() || !adapters.includes(form.execAdapter));
  const setField = <K extends keyof SoloConfigInput>(key: K, value: SoloConfigInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(form);
  };

  return (
    <div className="space-y-3">
      {warnings.length > 0 && (
        <div role="alert" className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-800 dark:text-amber-200">
          <div className="flex items-center gap-1.5 font-medium">
            <CircleAlert className="size-4" /> 生效告警（已按安全默认回退）
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-xs">
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </div>
      )}
      {saveError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">{saveError}</p>
      )}
      {config.error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
          {soloDevError(config.error)}
        </p>
      )}
      {!view && config.isFetching && <p className={muted}>正在读取运行配置…</p>}
      {view && (
        <>
          <section className={`${panel} space-y-2 p-4`} aria-label="当前生效配置">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium">当前生效值（全局，对所有系统生效）</div>
                <p className={muted}>优先级：后台已配置 &gt; 环境变量 &gt; 默认值；字段留空即清除覆盖。</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => config.refetch()} disabled={config.isFetching}>
                <RefreshCw className={config.isFetching ? 'animate-spin' : ''} /> 刷新
              </Button>
            </div>
            <div className="divide-y rounded-lg border">
              {configFields.map((field) => (
                <div key={field.key} className="grid gap-1 p-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-center">
                  <span className="text-muted-foreground">{field.label}</span>
                  <span className="break-all font-mono text-xs">{effective?.[field.key] || '未设置'}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className={`rounded-md px-1.5 py-0.5 ${configSourceTone(sources[field.key])}`}>
                      {configSourceLabels[sources[field.key]] ?? sources[field.key] ?? '—'}
                    </span>
                    {envNames[field.key] && (
                      <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{envNames[field.key]}</code>
                    )}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>已注册 harness 适配器：{adapters.length ? adapters.join('、') : '无'}</span>
              <span>已注册精炼提案器：{proposers.length ? proposers.join('、') : '无'}</span>
            </div>
          </section>

          <form onSubmit={submit} className={`${panel} space-y-3 p-4`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 font-medium"><SlidersHorizontal className="size-4" /> 后台维护配置</div>
                <p className={muted}>保存后立即热生效（重建执行层与提案器），无需重启 Controller；留空即回落环境变量 / 默认。</p>
              </div>
              {stored.updatedAt && (
                <span className="text-xs text-muted-foreground">
                  最近保存：{time(stored.updatedAt)}{stored.updatedBy ? ` · ${stored.updatedBy}` : ''}
                </span>
              )}
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">执行层（execLayer）</span>
                <NativeSelect value={form.execLayer} onChange={(e) => setField('execLayer', e.target.value)}
                  aria-label="执行层" className="w-full">
                  <option value="">跟随环境变量 / 默认</option>
                  <option value="embedded">embedded（内置工作区）</option>
                  <option value="git-sandbox">git-sandbox（独立仓库 + 沙箱）</option>
                  <option value="off">off（禁用执行层）</option>
                </NativeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">运行时（execRuntime）</span>
                <NativeSelect value={form.execRuntime} onChange={(e) => setField('execRuntime', e.target.value)}
                  aria-label="运行时" className="w-full">
                  <option value="">跟随环境变量 / 默认（builtin）</option>
                  <option value="builtin">builtin（内置确定性执行器）</option>
                  <option value="harness">harness（外部适配器）</option>
                </NativeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">git-sandbox 根目录（execRoot）</span>
                <Input value={form.execRoot} onChange={(e) => setField('execRoot', e.target.value)}
                  aria-label="git-sandbox 根目录" placeholder="如 C:/solodev-rt" className="font-mono" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">harness 适配器（execAdapter）</span>
                <NativeSelect value={form.execAdapter} onChange={(e) => setField('execAdapter', e.target.value)}
                  aria-label="harness 适配器" className="w-full">
                  <option value="">未指定（回落 builtin）</option>
                  {adapterChoices.map((name) => (
                    <option key={name} value={name}>{name}{adapters.includes(name) ? '' : '（未注册）'}</option>
                  ))}
                </NativeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">技能精炼提案器（refineAdapter）</span>
                <NativeSelect value={form.refineAdapter} onChange={(e) => setField('refineAdapter', e.target.value)}
                  aria-label="技能精炼提案器" className="w-full">
                  <option value="">未指定（人工提案）</option>
                  {proposerChoices.map((name) => (
                    <option key={name} value={name}>{name}{proposers.includes(name) ? '' : '（未注册）'}</option>
                  ))}
                </NativeSelect>
              </label>
            </div>
            {form.execLayer === 'git-sandbox' && !form.execRoot.trim() && (
              <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">
                git-sandbox 需要根目录：填写 execRoot，或由环境变量 {envNames.execRoot ?? 'AGENTTEAMS_SOLODEV_EXEC_ROOT'} 提供；两者都没有时保存会被拒绝（400）。
              </p>
            )}
            {harnessRisk && (
              <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-800 dark:text-amber-200">
                {adapters.length === 0 ? '当前没有已注册的 harness 适配器；' : ''}
                harness 仅在 git-sandbox 执行层且选择已注册适配器时生效，不满足的组合保存后会回落 builtin 并在生效告警中说明。
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={save.isPending}>
                {save.isPending ? <LoaderCircle className="animate-spin" /> : <Save />} 保存并热生效
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={save.isPending}
                onClick={() => setForm(emptyConfigForm)}>
                <RotateCcw /> 清空覆盖（回落环境 / 默认）
              </Button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}

export function SoloDevSection() {
  const client = useQueryClient();
  // 页面两级：先选系统（系统列表），系统内再切换工单清单 / 技能沉淀 / 自我学习 / IM 接入
  const [viewMode, setViewMode] = useState('systems');
  const [tab, setTab] = useState('tickets');
  // 当前项目：'' = 默认项目（走旧路径），命名项目走 /projects/<name>/…（§11.3）
  const [project, setProject] = useState('');
  const [creatingSystem, setCreatingSystem] = useState(false);
  const [newSystemName, setNewSystemName] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('P1');
  const [imText, setImText] = useState('');
  const [imFrom, setImFrom] = useState('@lazy-zyx');
  const [rating, setRating] = useState('5');
  const [comment, setComment] = useState('');

  const projects = useQuery({ queryKey: ['solo-dev', 'projects'], queryFn: soloDevApi.projects, retry: false });
  const overview = useQuery({ queryKey: ['solo-dev', 'overview', project], queryFn: () => soloDevApi.overview(project), retry: false });
  const requirements = useQuery({ queryKey: ['solo-dev', 'requirements', project], queryFn: () => soloDevApi.requirements(project), retry: false });
  const skills = useQuery({ queryKey: ['solo-dev', 'skills', project], queryFn: () => soloDevApi.skills(project), retry: false });
  const learning = useQuery({ queryKey: ['solo-dev', 'learning', project], queryFn: () => soloDevApi.learning(project), retry: false });
  const workspace = useQuery({ queryKey: ['solo-dev', 'workspace', project], queryFn: () => soloDevApi.workspace(project), retry: false });

  const refreshAll = () => client.invalidateQueries({ queryKey: ['solo-dev'] });

  const selectSystem = (next: string) => {
    setViewMode('systems');
    setCreatingSystem(false);
    setProject(next);
    setSelectedId('');
  };
  const startCreatingSystem = () => {
    setViewMode('systems');
    setCreatingSystem(true);
    setNewSystemName('');
    setTitle('');
    setBody('');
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
  // 向当前系统提交工单
  const create = useAction(
    () => soloDevApi.create(
      { title, body, priority, tags: title.split(/[\s,，]+/).filter(Boolean).slice(0, 6) },
      project,
    ),
    (req) => {
      setSelectedId(req.id);
      setTitle('');
      setBody('');
      toast.success('工单已接入并自动拆解为 4 个角色步骤');
    },
  );
  // 新建系统：向后端 /projects/<name>/requirements 提交首条工单，自动建立系统文档（§11.3.3）
  const createSystem = useAction(
    () => soloDevApi.create(
      { title, body, priority, tags: title.split(/[\s,，]+/).filter(Boolean).slice(0, 6) },
      newSystemName.trim(),
    ),
    (req) => {
      const name = newSystemName.trim();
      setProject(name);
      setSelectedId(req.id);
      setCreatingSystem(false);
      setNewSystemName('');
      setTitle('');
      setBody('');
      toast.success(`系统「${name}」已创建，首条工单已接入`);
    },
  );
  const intake = useAction(() => soloDevApi.intake({ source: 'im', from: imFrom, text: imText }, project), (req) => {
    setSelectedId(req.id);
    setImText('');
    toast.success(`IM 工单已接入：${req.title}`);
  });
  const step = useAction(() => soloDevApi.step(selectedId, project), () => {});
  const run = useAction(() => soloDevApi.run(selectedId, project), (req) => {
    toast.success(req.status === 'needs_human' ? '自修已达上限，需要人工介入' : `工单已推进至「${statusLabels[req.status]}」`);
  });
  const feedback = useAction(
    () => soloDevApi.feedback(selectedId, { rating: Number(rating), comment }, project),
    (entry) => {
      setComment('');
      toast.success(entry.appliedToSkill ? '反馈已提炼为经验并回写到技能' : '反馈已记录');
    },
  );

  const list = requirements.data ?? [];
  const selected = list.find((r) => r.id === selectedId) ?? list[0];
  const projectList = projects.data?.projects ?? [];
  const currentTeam = project
    ? projectList.find((p) => p.name === project)?.team ?? project
    : projects.data?.defaultTeam;
  const currentSystemLabel = project || '默认系统';
  const skillList = skills.data ?? [];
  const learnList = learning.data ?? [];
  const fileList = workspace.data ?? [];
  const stats = overview.data?.stats;
  const loading =
    projects.isFetching || overview.isFetching || requirements.isFetching || skills.isFetching || learning.isFetching;
  const error = [projects.error, overview.error, requirements.error, skills.error, learning.error].find(Boolean);

  const submitCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    create.mutate();
  };
  const submitCreateSystem = (e: FormEvent) => {
    e.preventDefault();
    const name = newSystemName.trim();
    if (!title.trim()) return;
    if (!soloProjectNamePattern.test(name)) {
      toast.error('系统名不合法：3-64 位小写字母、数字、连字符，字母开头');
      return;
    }
    createSystem.mutate();
  };
  const submitIntake = (e: FormEvent) => {
    e.preventDefault();
    if (imText.trim()) intake.mutate();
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
          <p className={muted}>一个人当主管：按系统分开管理工单，接收工单 → 智能体维护系统 → 沉淀技能 → 反馈学习 → 下次复用</p>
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
              {projectList.length === 0 && (
                <p className="text-xs text-muted-foreground">还没有命名系统；点击「新建系统」提交首条工单即可建档。</p>
              )}
            </aside>

            <div className="min-w-0 space-y-3">
              {creatingSystem ? (
                <form onSubmit={submitCreateSystem} className={`${panel} space-y-3 p-4`} aria-label="新建系统">
                  <div>
                    <div className="font-medium">新建系统</div>
                    <p className={muted}>
                      输入系统名并提交首条工单，后端自动建立系统并接入这条工单；系统名规则：3-64 位小写字母、数字、连字符，字母开头。
                    </p>
                  </div>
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
                    <Input value={title} onChange={(e) => setTitle(e.target.value)}
                      placeholder={overview.data?.intakeExample ?? '例如：为表单增加必填项校验'}
                      aria-label="工单标题" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-muted-foreground">工单说明（选填）</span>
                    <Textarea value={body} onChange={(e) => setBody(e.target.value)}
                      placeholder="补充说明、验收要求（选填）" aria-label="工单说明" rows={2} />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <NativeSelect value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="优先级">
                      <option value="P0">P0</option>
                      <option value="P1">P1</option>
                      <option value="P2">P2</option>
                    </NativeSelect>
                    <Button type="submit" size="sm" disabled={createSystem.isPending || !title.trim()}>
                      {createSystem.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 创建系统并接入工单
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setCreatingSystem(false)}>
                      取消
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <div className={`${panel} flex flex-wrap items-center justify-between gap-2 p-3`}>
                    <div>
                      <div className="text-base font-semibold">{currentSystemLabel}</div>
                      <div className="text-xs text-muted-foreground">
                        技能沉淀目标团队：<span className="font-mono">{currentTeam ?? '—'}</span>
                      </div>
                    </div>
                  </div>

                  {error ? (
                    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
                      {soloDevError(error)}
                    </p>
                  ) : (
                    <>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                        {[
                          { label: '工单总数', value: stats?.requirements ?? 0 },
                          { label: '已交付沉淀', value: stats?.done ?? 0 },
                          { label: '沉淀技能', value: stats?.skills ?? 0 },
                          { label: '技能复用 / 自修', value: `${stats?.reuses ?? 0} / ${stats?.heals ?? 0}` },
                        ].map((card) => (
                          <div key={card.label} className={`${panel} p-3`}>
                            <div className={muted}>{card.label}</div>
                            <div className="mt-1 text-xl font-semibold tabular-nums">{card.value}</div>
                          </div>
                        ))}
                      </div>

                      <div className={`${panel} p-3`} aria-label="闭环阶段">
                        <div className="flex flex-wrap items-center gap-2">
                          {(overview.data?.stages ?? []).map((stage, index) => (
                            <div key={stage.id} className="flex items-center gap-2">
                              <span className="rounded-lg border px-2.5 py-1 text-xs">
                                {stage.label} <strong className="tabular-nums">{stage.count}</strong>
                              </span>
                              {index < (overview.data?.stages.length ?? 0) - 1 && <ChevronRight className="size-3 text-muted-foreground" />}
                            </div>
                          ))}
                        </div>
                      </div>

                      <Tabs value={tab} onValueChange={setTab}>
                        <TabsList>
                          <TabsTrigger value="tickets">工单清单 ({list.length})</TabsTrigger>
                          <TabsTrigger value="skills">技能沉淀 ({skillList.length})</TabsTrigger>
                          <TabsTrigger value="learning">自我学习 ({learnList.length})</TabsTrigger>
                          <TabsTrigger value="intake">IM 接入与示例系统</TabsTrigger>
                        </TabsList>

                        <TabsContent value="tickets" className="space-y-4">
                          <div className="grid gap-4 xl:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
                            <div className="space-y-3">
                              <form onSubmit={submitCreate} className={`${panel} space-y-2 p-3`}>
                                <div className="font-medium">向「{currentSystemLabel}」提交工单</div>
                                <Input value={title} onChange={(e) => setTitle(e.target.value)}
                                  placeholder={overview.data?.intakeExample ?? '例如：为表单增加必填项校验'}
                                  aria-label="工单标题" />
                                <Textarea value={body} onChange={(e) => setBody(e.target.value)}
                                  placeholder="补充说明、验收要求（选填）" aria-label="工单说明" rows={2} />
                                <div className="flex items-center gap-2">
                                  <NativeSelect value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="优先级">
                                    <option value="P0">P0</option>
                                    <option value="P1">P1</option>
                                    <option value="P2">P2</option>
                                  </NativeSelect>
                                  <Button type="submit" size="sm" disabled={create.isPending || !title.trim()}>
                                    {create.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 接单拆解
                                  </Button>
                                </div>
                              </form>

                              <div className={`${panel} divide-y`} aria-label="工单清单">
                                {list.length === 0 ? (
                                  <p className="p-6 text-center text-muted-foreground">这个系统还没有工单，提交一条或点击「一键运行演示闭环」试一遍</p>
                                ) : list.map((item) => (
                                  <button key={item.id} type="button" onClick={() => setSelectedId(item.id)}
                                    className={`w-full space-y-1 p-3 text-left transition-colors hover:bg-accent ${selected?.id === item.id ? 'bg-accent' : ''}`}>
                                    <div className="flex items-start justify-between gap-2">
                                      <span className="line-clamp-2 font-medium">{item.title}</span>
                                      <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-xs ${statusTone(item.status)}`}>
                                        {statusLabels[item.status]}
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                      <span>{sourceLabels[item.source] ?? item.source}</span>
                                      <span>·</span>
                                      <span>{item.priority}</span>
                                      {(item.matchedSkills ?? []).map((name) => (
                                        <Badge key={name} variant="secondary" className="text-xs">复用 {name}</Badge>
                                      ))}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className={`${panel} p-4`}>
                              {!selected ? (
                                <p className="py-12 text-center text-muted-foreground">选择一条工单查看角色计划、检查记录与技能沉淀</p>
                              ) : (
                                <RequirementDetail
                                  req={selected}
                                  busy={step.isPending || run.isPending}
                                  onStep={() => step.mutate()}
                                  onRun={() => run.mutate()}
                                  rating={rating} setRating={setRating} comment={comment} setComment={setComment}
                                  onFeedback={submitFeedback} feedbackBusy={feedback.isPending}
                                />
                              )}
                            </div>
                          </div>
                        </TabsContent>

                        <TabsContent value="skills" className="space-y-3">
                          <p className={muted}>
                            技能沉淀目标团队：<span className="font-medium">{currentTeam ?? '—'}</span>
                            ，项目技能随 Team CR 落在 teams/&lt;team&gt;/skills/（无 CR 时落共享层）；可用
                            <code className="mx-1 rounded bg-muted px-1 py-0.5 text-xs">GET /api/v1/skills?team={currentTeam}</code>
                            查询团队技能包。
                          </p>
                          <div className="grid gap-3 md:grid-cols-2">
                            {skillList.length === 0 ? (
                              <p className={`${panel} p-6 text-center text-muted-foreground`}>交付工单后会自动沉淀团队技能包（SKILL.md）</p>
                            ) : skillList.map((sk) => (
                              <div key={sk.name} className={`${panel} space-y-2 p-4`}>
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <div className="font-medium flex items-center gap-1.5"><BookOpen className="size-4 text-primary" />{sk.name}</div>
                                    <div className={muted}>{sk.description}</div>
                                  </div>
                                  <Badge variant="outline">v{sk.version}</Badge>
                                </div>
                                <div className="flex flex-wrap gap-1.5 text-xs">
                                  <Badge variant="secondary">复用 {sk.reuseCount} 次</Badge>
                                  {(sk.tags ?? []).map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
                                </div>
                                <div className="text-xs text-muted-foreground break-all">存储路径：{sk.path}</div>
                                {sk.lessons.length > 0 && (
                                  <div className="rounded-lg bg-amber-500/10 p-2 text-xs">
                                    <div className="font-medium">自我学习回写</div>
                                    {(sk.lessons ?? []).map((lesson) => <div key={lesson}>· {lesson}</div>)}
                                  </div>
                                )}
                                <details className="text-xs">
                                  <summary className="cursor-pointer text-primary">查看执行步骤</summary>
                                  <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                                    {(sk.steps ?? []).map((s) => <li key={s}>{s}</li>)}
                                  </ol>
                                </details>
                              </div>
                            ))}
                          </div>
                        </TabsContent>

                        <TabsContent value="learning">
                          <div className={`${panel} divide-y`}>
                            {learnList.length === 0 ? (
                              <p className="p-6 text-center text-muted-foreground">用户反馈、自查自修和技能复用都会沉淀为经验条目</p>
                            ) : learnList.map((entry) => (
                              <div key={entry.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Badge variant="secondary">
                                      {entry.kind === 'feedback' ? `用户反馈 ${entry.rating}/5` : entry.kind === 'self-heal' ? '自查自修' : '技能复用'}
                                    </Badge>
                                    <span className="font-medium">{entry.skillName}</span>
                                    {entry.appliedToSkill && <Badge variant="outline" className="text-emerald-700">已回写 SKILL.md</Badge>}
                                  </div>
                                  <div>{entry.summary}</div>
                                </div>
                                <span className="text-xs text-muted-foreground">{time(entry.at)}</span>
                              </div>
                            ))}
                          </div>
                        </TabsContent>

                        <TabsContent value="intake" className="space-y-4">
                          <div className="grid gap-4 lg:grid-cols-2">
                            <form onSubmit={submitIntake} className={`${panel} space-y-2 p-4`}>
                              <div className="font-medium flex items-center gap-1.5"><Send className="size-4" /> 模拟 IM 消息接单</div>
                              <p className={muted}>企业微信等 IM 或配置化多源同步可调用同一入口，自动提取标题、标签并拆解角色任务。</p>
                              <Input value={imFrom} onChange={(e) => setImFrom(e.target.value)} aria-label="IM 发送者" placeholder="@发送者" />
                              <Textarea value={imText} onChange={(e) => setImText(e.target.value)} rows={3}
                                aria-label="IM 消息内容" placeholder="第一行作为标题，后续作为需求说明" />
                              <Button type="submit" size="sm" disabled={intake.isPending || !imText.trim()}>
                                <Plus /> 从 IM 文本生成需求
                              </Button>
                              <div className="rounded-lg bg-muted/60 p-2 font-mono text-xs break-all">
                                POST /api/agentteams/enterprise/solo-dev/intake<br />
                                {`{"source":"im","from":"@user","text":"请为表单增加必填项校验"}`}
                              </div>
                            </form>

                            <div className={`${panel} space-y-2 p-4`}>
                              <div className="font-medium flex items-center gap-1.5"><Terminal className="size-4" /> 维护中的示例系统</div>
                              <p className={muted}>当前系统「{currentSystemLabel}」的工作区文件（对象存储 solodev/workspace/），检查与自修都作用在它上面。</p>
                              <div className="max-h-72 space-y-2 overflow-auto">
                                {fileList.map((f) => (
                                  <details key={f.path} className="rounded-lg border p-2 text-xs">
                                    <summary className="cursor-pointer font-mono">{f.path.replace('solodev/workspace/', '')}</summary>
                                    <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{f.content}</pre>
                                  </details>
                                ))}
                                {fileList.length === 0 && <p className={muted}>提交第一条工单后初始化示例工程。</p>}
                              </div>
                            </div>
                          </div>
                        </TabsContent>
                      </Tabs>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="config" className="mt-3">
          <RuntimeConfigPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function RequirementDetail({
  req, busy, onStep, onRun, rating, setRating, comment, setComment, onFeedback, feedbackBusy,
}: {
  req: SoloRequirement;
  busy: boolean;
  onStep: () => void;
  onRun: () => void;
  rating: string;
  setRating: (_v: string) => void;
  comment: string;
  setComment: (_v: string) => void;
  onFeedback: (_e: FormEvent) => void;
  feedbackBusy: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{req.title}</h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className={`rounded-md px-1.5 py-0.5 ${statusTone(req.status)}`}>{statusLabels[req.status]}</span>
            <span>{sourceLabels[req.source] ?? req.source}</span>
            {req.from && <span>· {req.from}</span>}
            <span>· {time(req.createdAt)}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {req.status !== 'done' && req.status !== 'needs_human' && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={onStep}>推进一步</Button>
              <Button size="sm" disabled={busy} onClick={onRun}>
                {busy ? <LoaderCircle className="animate-spin" /> : <Play />} 一键跑完
              </Button>
            </>
          )}
        </div>
      </div>

      {req.body && <p className="rounded-lg bg-muted/50 p-2">{req.body}</p>}
      {req.blockReason && (
        <p role="alert" className="flex items-center gap-1.5 rounded-lg bg-red-500/10 p-2 text-red-700">
          <CircleAlert className="size-4" /> {req.blockReason}
        </p>
      )}
      {req.matchedSkills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">命中可复用技能：</span>
          {(req.matchedSkills ?? []).map((name) => <Badge key={name} className="gap-1"><Sparkles className="size-3" />{name}</Badge>)}
        </div>
      )}

      <div>
        <div className="mb-2 font-medium">角色任务拆解</div>
        <ol className="space-y-2">
          {(req.plan ?? []).map((step) => (
            <li key={step.step} className="rounded-lg border p-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">#{step.step}</Badge>
                <span className="font-medium">{step.role}</span>
                <span>· {step.title}</span>
                {step.skillName && <Badge variant="secondary">{step.skillName}</Badge>}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {(step.acceptance ?? []).map((a) => <li key={a}>{a}</li>)}
              </ul>
            </li>
          ))}
        </ol>
      </div>

      {req.runs.length > 0 && (
        <div>
          <div className="mb-2 font-medium">执行 / 回归 / 自修记录</div>
          <div className="space-y-2">
            {(req.runs ?? []).map((run, i) => (
              <div key={i} className="rounded-lg border p-2.5 text-xs">
                <div className="flex items-center gap-2">
                  {run.status === 'healed' ? <Wrench className="size-3.5 text-amber-600" />
                    : run.status === 'ok' ? <CheckCircle2 className="size-3.5 text-emerald-600" />
                      : <CircleAlert className="size-3.5 text-red-600" />}
                  <span className="font-medium">{run.stage}</span>
                  <Badge variant="outline">{run.status}</Badge>
                  <span className="ml-auto text-muted-foreground">{time(run.at)}</span>
                </div>
                {run.fix && <div className="mt-1 text-amber-700 dark:text-amber-300">自修：{run.fix}</div>}
                <ul className="mt-1 space-y-0.5 pl-1">
                  {(run.checks ?? []).map((c) => (
                    <li key={c.name} className={c.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                      {c.ok ? '✓' : '✗'} {c.name}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {req.status === 'done' && (
        <form onSubmit={onFeedback} className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <div className="font-medium">验收反馈 → 自我学习</div>
          <p className="text-xs text-muted-foreground">
            评分 ≤ 3 或填写纠正意见时，会把教训回写到「{req.skillName}」的 SKILL.md 并递增版本。
          </p>
          <div className="flex items-center gap-2">
            <NativeSelect value={rating} onChange={(e) => setRating(e.target.value)} aria-label="满意度评分">
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={String(n)}>{n} 分</option>)}
            </NativeSelect>
            <Input value={comment} onChange={(e) => setComment(e.target.value)}
              aria-label="纠正或评价" placeholder="例如：错误提示应定位到具体字段" />
            <Button type="submit" size="sm" disabled={feedbackBusy}>提交反馈</Button>
          </div>
        </form>
      )}
    </div>
  );
}
