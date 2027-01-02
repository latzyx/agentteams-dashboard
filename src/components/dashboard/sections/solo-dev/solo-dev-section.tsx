'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft, BookOpen, CheckCircle2, ChevronRight, CircleAlert, GitBranch, LoaderCircle,
  Play, Plus, RefreshCw, RotateCcw, Save, Send, SlidersHorizontal, Sparkles, Terminal, Wrench,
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
const sectionHead = 'flex flex-wrap items-center justify-between gap-2';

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

const repoKindLabels: Record<string, string> = {
  remote: '远程仓库（URL）',
  'local-path': '本地仓库（绝对路径）',
  'local-import': '本地导入（Git bundle 绝对路径）',
  'internal-bare': '内置裸仓库（绝对路径）',
};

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
                    <option key={name} value={name}>{proposers.includes(name) ? '' : '（未注册）'}</option>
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

/** 系统级运行环境：每个系统可绑定自己的独立 Git 仓库、基线与执行层（§12.4）。 */
function SystemEnvironmentPanel({ project, systemLabel }: { project: string; systemLabel: string }) {
  const client = useQueryClient();
  const binding = useQuery({
    queryKey: ['solo-dev', 'binding', project],
    queryFn: () => soloDevApi.binding(project),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState('remote');
  const [location, setLocation] = useState('');
  const [baseBranch, setBaseBranch] = useState('main');
  const [bindError, setBindError] = useState('');

  useEffect(() => {
    setEditing(false);
    setLocation('');
    setBaseBranch('main');
    setBindError('');
  }, [project]);

  const bind = useMutation({
    mutationFn: () => soloDevApi.bind(
      {
        repo: kind === 'remote' ? { kind, url: location.trim() } : { kind, path: location.trim() },
        baseBranch: baseBranch.trim() || 'main',
      },
      project,
    ),
    onSuccess: () => {
      setEditing(false);
      setBindError('');
      setLocation('');
      toast.success(`系统「${systemLabel}」的独立仓库已绑定`);
      client.invalidateQueries({ queryKey: ['solo-dev', 'binding', project] });
    },
    onError: (err) => {
      const message = soloDevError(err);
      setBindError(message);
      toast.error(message);
    },
  });

  const execution = binding.data?.execution ?? undefined;
  const source = execution?.source;
  const sourceText = source
    ? [source.kind, source.url || source.path].filter(Boolean).join(' · ')
    : '';
  const isRemote = kind === 'remote';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!location.trim()) {
      setBindError(isRemote ? '请填写仓库 URL' : '请填写绝对路径');
      return;
    }
    bind.mutate();
  };

  return (
    <section className={`${panel} space-y-3 p-4`} aria-label="运行环境与 Git 仓库">
      <div className={sectionHead}>
        <div>
          <div className="flex items-center gap-1.5 font-medium">
            <GitBranch className="size-4 text-primary" /> 运行环境与 Git 仓库（{systemLabel}）
          </div>
          <p className="text-xs text-muted-foreground">
            每个系统有自己独立的执行环境与 Git 仓库；工单执行时自动开分支
            <code className="mx-1 rounded bg-muted px-1 py-0.5">agentteams/solodev/{project || 'default'}/&lt;工单ID&gt;</code>
            并在沙箱中开发验证，交付后合回基线分支。
          </p>
        </div>
        {!editing && (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            <GitBranch /> {execution ? '修改仓库绑定' : '绑定独立仓库'}
          </Button>
        )}
      </div>

      {binding.error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
          {soloDevError(binding.error)}
        </p>
      )}
      {binding.isFetching && !binding.data && <p className={muted}>正在读取运行环境…</p>}

      {!editing && (
        execution ? (
          <div className="grid gap-1 rounded-lg border p-3 text-xs sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
            <span className="text-muted-foreground">执行层</span>
            <span className="font-mono">{execution.layer || '—'}</span>
            <span className="text-muted-foreground">仓库来源</span>
            <span className="break-all font-mono">{sourceText || '—'}</span>
            <span className="text-muted-foreground">基线分支</span>
            <span className="font-mono">{execution.baseBranch || 'main'}</span>
          </div>
        ) : (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
            尚未绑定独立 Git 仓库：当前系统使用内置文档工作区（embedded）运行。
            在「运行配置（全局）」中启用 git-sandbox 执行层后，可在这里为每个系统绑定各自的仓库与基线分支。
          </p>
        )
      )}

      {editing && (
        <form onSubmit={submit} className="space-y-3 rounded-lg border p-3">
          {bindError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
              {bindError}
            </p>
          )}
          <div className="grid gap-3 lg:grid-cols-3">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">仓库来源类型</span>
              <NativeSelect value={kind} onChange={(e) => setKind(e.target.value)} aria-label="仓库来源类型" className="w-full">
                {Object.entries(repoKindLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 lg:col-span-2">
              <span className="text-xs text-muted-foreground">{isRemote ? '仓库地址（URL）' : '绝对路径'}</span>
              <Input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                aria-label="仓库地址"
                placeholder={isRemote ? 'https://git.example.com/team/repo.git' : '/data/repos/project.git'}
                className="font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">基线分支</span>
              <Input value={baseBranch} onChange={(e) => setBaseBranch(e.target.value)}
                aria-label="基线分支" placeholder="main" className="font-mono" />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            凭据通过仓库来源引用，不要在 URL 中内嵌账号密码。保存绑定后该系统的后续工单都使用此仓库。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={bind.isPending}>
              {bind.isPending ? <LoaderCircle className="animate-spin" /> : <Save />} 保存绑定
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={bind.isPending}
              onClick={() => { setEditing(false); setBindError(''); }}>
              取消
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

export function SoloDevSection() {
  const client = useQueryClient();
  // 页面层级：系统列表 →（系统详情：运行环境 / 工单清单 / 内容分组）→ 工单详情（交互记录）
  const [viewMode, setViewMode] = useState('systems');
  const [project, setProject] = useState('');
  const [creatingSystem, setCreatingSystem] = useState(false);
  const [newSystemName, setNewSystemName] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [showCreateForm, setShowCreateForm] = useState(false);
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
      setShowCreateForm(false);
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
              {projectList.length === 0 && (
                <p className="text-xs text-muted-foreground">还没有命名系统；点击「新建系统」提交首条工单即可建档。</p>
              )}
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
                    <RequirementDetail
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
                  <div className={`${panel} flex flex-wrap items-center justify-between gap-2 p-4`}>
                    <div>
                      <div className="text-base font-semibold">{currentSystemLabel}</div>
                      <div className="text-xs text-muted-foreground">
                        技能沉淀目标团队：<span className="font-mono">{currentTeam ?? '—'}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>工单 <strong className="text-foreground">{stats?.requirements ?? 0}</strong></span>
                      <span>已交付 <strong className="text-foreground">{stats?.done ?? 0}</strong></span>
                      <span>待人工 <strong className="text-foreground">{stats?.needsHuman ?? 0}</strong></span>
                      <span>技能 <strong className="text-foreground">{stats?.skills ?? 0}</strong></span>
                      <span>复用 / 自修 <strong className="text-foreground">{stats?.reuses ?? 0} / {stats?.heals ?? 0}</strong></span>
                    </div>
                  </div>

                  {error ? (
                    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
                      {soloDevError(error)}
                    </p>
                  ) : (
                    <>
                      <SystemEnvironmentPanel project={project} systemLabel={currentSystemLabel} />

                      {(overview.data?.stages ?? []).length > 0 && (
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
                      )}

                      <section className={`${panel} space-y-3 p-4`} aria-label="工单清单">
                        <div className={sectionHead}>
                          <div>
                            <div className="font-medium">工单清单 ({list.length})</div>
                            <p className="text-xs text-muted-foreground">点击任意工单进入详情，查看角色计划、交互记录与回归自修过程。</p>
                          </div>
                          <Button size="sm" variant={showCreateForm ? 'secondary' : 'outline'}
                            onClick={() => setShowCreateForm((v) => !v)}>
                            <Plus /> {showCreateForm ? '收起提交表单' : '提交工单'}
                          </Button>
                        </div>

                        {showCreateForm && (
                          <form onSubmit={submitCreate} className="space-y-2 rounded-lg border p-3">
                            <div className="font-medium text-xs text-muted-foreground">向「{currentSystemLabel}」提交新工单</div>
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
                        )}

                        <div className="overflow-hidden rounded-lg border divide-y">
                          {list.length === 0 ? (
                            <p className="p-6 text-center text-muted-foreground">这个系统还没有工单，点击「提交工单」或「一键运行演示闭环」试一遍</p>
                          ) : list.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              aria-label={`工单 ${item.title}`}
                              onClick={() => setSelectedId(item.id)}
                              className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-3 text-left transition-colors hover:bg-accent"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="truncate font-medium">{item.title}</div>
                                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                  <span className="rounded bg-muted px-1.5 py-0.5">{sourceLabels[item.source] ?? item.source}</span>
                                  <span>{item.priority}</span>
                                  <span>· {time(item.updatedAt)}</span>
                                  {(item.tags ?? []).slice(0, 4).map((t) => (
                                    <Badge key={t} variant="outline" className="text-[10px]">{t}</Badge>
                                  ))}
                                  {(item.matchedSkills ?? []).map((name) => (
                                    <Badge key={name} variant="secondary" className="text-[10px]">复用 {name}</Badge>
                                  ))}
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
                            <div className="font-medium">技能沉淀（{skillList.length}）</div>
                            <p className="text-xs text-muted-foreground">
                              目标团队：<span className="font-mono">{currentTeam ?? '—'}</span>，交付工单后自动生成 SKILL.md；可用
                              <code className="mx-1 rounded bg-muted px-1 py-0.5">GET /api/v1/skills?team={currentTeam}</code>
                              查询。
                            </p>
                          </div>
                          {skillList.length === 0 ? (
                            <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                              还没有沉淀的技能包：工单交付后会自动生成
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {skillList.map((sk) => (
                                <div key={sk.name} className="space-y-2 rounded-lg border p-3">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <div className="font-medium flex items-center gap-1.5 break-all"><BookOpen className="size-4 text-primary" />{sk.name}</div>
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
                          )}
                        </section>

                        <section className={`${panel} space-y-3 p-4`} aria-label="自我学习">
                          <div>
                            <div className="font-medium">自我学习（{learnList.length}）</div>
                            <p className="text-xs text-muted-foreground">用户反馈、自查自修和技能复用都会沉淀为本系统的经验条目。</p>
                          </div>
                          <div className="divide-y rounded-lg border">
                            {learnList.length === 0 ? (
                              <p className="p-4 text-center text-xs text-muted-foreground">暂无经验条目</p>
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
                        </section>
                      </div>

                      <div className="grid gap-4 xl:grid-cols-2">
                        <section className={`${panel} space-y-2 p-4`} aria-label="示例系统工作区">
                          <div className="font-medium flex items-center gap-1.5"><Terminal className="size-4" /> 示例系统工作区</div>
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
                        </section>

                        <section className={`${panel} space-y-2 p-4`} aria-label="IM 接入">
                          <div className="font-medium flex items-center gap-1.5"><Send className="size-4" /> 模拟 IM 消息接单</div>
                          <p className={muted}>企业微信等 IM 或配置化多源同步可调用同一入口，为当前系统自动提取标题、标签并拆解角色任务。</p>
                          <form onSubmit={submitIntake} className="space-y-2">
                            <Input value={imFrom} onChange={(e) => setImFrom(e.target.value)} aria-label="IM 发送者" placeholder="@发送者" />
                            <Textarea value={imText} onChange={(e) => setImText(e.target.value)} rows={3}
                              aria-label="IM 消息内容" placeholder="第一行作为标题，后续作为需求说明" />
                            <Button type="submit" size="sm" disabled={intake.isPending || !imText.trim()}>
                              <Plus /> 从 IM 文本生成需求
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
  const timeline = req.timeline ?? [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{req.title}</h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className={`rounded-md px-1.5 py-0.5 ${statusTone(req.status)}`}>{statusLabels[req.status]}</span>
            <span>{sourceLabels[req.source] ?? req.source}</span>
            {req.from && <span>· {req.from}</span>}
            <span>· {req.priority}</span>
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

      {req.body && <p className="rounded-lg bg-muted/50 p-0.5 px-3 py-2">{req.body}</p>}
      {req.blockReason && (
        <p role="alert" className="flex items-center gap-1.5 rounded-lg bg-red-500/10 p-2 text-red-700">
          <CircleAlert className="size-4" /> {req.blockReason}
        </p>
      )}

      {req.session && (
        <section className="space-y-2" aria-label="运行会话">
          <div className="font-medium flex items-center gap-1.5"><GitBranch className="size-4 text-primary" /> 运行会话（分支与沙箱）</div>
          <div className="grid gap-1 rounded-lg border p-3 text-xs sm:grid-cols-[7rem_minmax(0,1fr)]">
            <span className="text-muted-foreground">分支</span>
            <span className="break-all font-mono">{req.session.branch || '—'}</span>
            <span className="text-muted-foreground">沙箱会话</span>
            <span className="break-all font-mono">{req.session.sandbox || req.session.id || '—'}</span>
            {req.session.head && (
              <>
                <span className="text-muted-foreground">当前提交</span>
                <span className="break-all font-mono">{req.session.head}</span>
              </>
            )}
            {req.session.baseSha && (
              <>
                <span className="text-muted-foreground">基线提交</span>
                <span className="break-all font-mono">{req.session.baseSha}</span>
              </>
            )}
            {req.session.processId && (
              <>
                <span className="text-muted-foreground">进程标识</span>
                <span className="break-all font-mono">{req.session.processId} · 代次 {req.session.generation ?? 0}</span>
              </>
            )}
          </div>
        </section>
      )}

      <section className="space-y-2" aria-label="交互记录">
        <div className="font-medium">交互记录（{timeline.length}）</div>
        {timeline.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">暂无交互记录，接单后会记录每一步动作。</p>
        ) : (
          <ol className="space-y-0 rounded-lg border">
            {timeline.map((event, index) => (
              <li key={`${event.at}-${index}`} className="flex gap-3 border-b p-2.5 text-xs last:border-b-0">
                <span className="w-32 shrink-0 text-muted-foreground">{time(event.at)}</span>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px]">{event.actor || '系统'}</Badge>
                    <span className="font-medium">{event.action}</span>
                  </div>
                  {event.detail && <div className="whitespace-pre-wrap break-words text-muted-foreground">{event.detail}</div>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {req.matchedSkills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">命中可复用技能：</span>
          {(req.matchedSkills ?? []).map((name) => <Badge key={name} className="gap-1"><Sparkles className="size-3" />{name}</Badge>)}
        </div>
      )}

      {(req.plan ?? []).length > 0 && (
        <section className="space-y-2">
          <div className="font-medium">角色任务拆解</div>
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
        </section>
      )}

      {req.runs.length > 0 && (
        <section className="space-y-2">
          <div className="font-medium">执行 / 回归 / 自修记录</div>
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
        </section>
      )}

      {req.status === 'done' && (
        <form onSubmit={onFeedback} className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <div className="font-medium">验收反馈 → 自我学习</div>
          <p className="text-xs text-muted-foreground">
            评分 ≤ 3 或填写纠正意见时，会把教训回写到「{req.skillName}」的 SKILL.md 并递增版本。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect value={rating} onChange={(e) => setRating(e.target.value)} aria-label="满意度评分">
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={String(n)}>{n} 分</option>)}
            </NativeSelect>
            <Input value={comment} onChange={(e) => setComment(e.target.value)}
              aria-label="纠正或评价" placeholder="例如：错误提示应定位到具体字段" className="min-w-40 flex-1" />
            <Button type="submit" size="sm" disabled={feedbackBusy}>提交反馈</Button>
          </div>
        </form>
      )}
    </div>
  );
}
