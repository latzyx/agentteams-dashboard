'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, CheckCircle2, CircleAlert, Cloud, GitBranch, LoaderCircle, RefreshCw,
  Rocket, Save, TestTube2,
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
  soloDevApi, soloDevError,
  type SoloExecutionConfig, type SoloRepoRef, type SoloRequirement,
} from '@/lib/solo-dev-api';
import {
  countStages, formatTime, hasValidTime, muted, panel, spread, type StageID,
} from './solo-dev-ui';

const repoKindLabels: Record<string, string> = {
  remote: '远程仓库（URL）',
  'local-path': '本地仓库（绝对路径）',
  'local-import': '本地导入（Git bundle）',
  'internal-bare': '内置裸仓库',
};

function repoLocation(source?: SoloRepoRef): string {
  if (!source) return '—';
  return source.url || source.path || '—';
}

function isAbsolutePath(value: string): boolean {
  return /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(value.trim());
}

const stageCards: { id: StageID; label: string; hint: string; icon: typeof Cloud }[] = [
  { id: 'sandbox', label: '沙箱开发测试', hint: '按工单获取环境到沙箱', icon: TestTube2 },
  { id: 'uat', label: 'UAT 测试环境', hint: '发布并等待人工验收', icon: Rocket },
  { id: 'done', label: '验收沉淀', hint: '回写基线并沉淀技能', icon: CheckCircle2 },
];

/**
 * 系统环境与发布：默认是云盘工作区（无需 Git），可选绑定独立 Git 仓库；
 * 工单按「基线 → 沙箱 → UAT → 验收沉淀」流转。
 */
export function SystemEnvironmentPanel({
  project, systemLabel, requirements, onOpenGlobalConfig, onStageSelect,
}: {
  project: string;
  systemLabel: string;
  requirements: SoloRequirement[];
  onOpenGlobalConfig: () => void;
  onStageSelect: (_stage: StageID) => void;
}) {
  const client = useQueryClient();
  const binding = useQuery({
    queryKey: ['solo-dev', 'binding', project],
    queryFn: () => soloDevApi.binding(project),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const config = useQuery({
    queryKey: ['solo-dev', 'config'],
    queryFn: soloDevApi.config,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const workspace = useQuery({
    queryKey: ['solo-dev', 'workspace', project],
    queryFn: () => soloDevApi.workspace(project),
    retry: false,
  });

  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('remote');
  const [location, setLocation] = useState('');
  const [baseBranch, setBaseBranch] = useState('main');
  const [formError, setFormError] = useState('');

  const execution = binding.data?.execution ?? undefined;
  const effectiveLayer = config.data?.effective?.execLayer;
  const gitSandboxReady = effectiveLayer === 'git-sandbox';
  const fileList = useMemo(() => workspace.data ?? [], [workspace.data]);
  const latestWorkspaceAt = useMemo(() => {
    const times = fileList.map((f) => f.updatedAt).filter(hasValidTime).sort();
    return times.length > 0 ? times[times.length - 1] : undefined;
  }, [fileList]);
  const stages = useMemo(() => countStages(requirements), [requirements]);
  const stateKey = project ? `enterprise/solo-dev/${project}.json` : 'enterprise/solo-dev.json';

  useEffect(() => {
    setOpen(false);
    setFormError('');
  }, [project]);

  const openDialog = () => {
    const current: SoloExecutionConfig | undefined = execution;
    setKind(current?.source?.kind || 'remote');
    setLocation(current ? repoLocation(current.source) : '');
    setBaseBranch(current?.baseBranch || 'main');
    setFormError('');
    setOpen(true);
  };

  const bind = useMutation({
    mutationFn: () => soloDevApi.bind(
      {
        repo: kind === 'remote' ? { kind, url: location.trim() } : { kind, path: location.trim() },
        baseBranch: baseBranch.trim() || 'main',
      },
      project,
    ),
    onSuccess: (view) => {
      setOpen(false);
      setFormError('');
      client.setQueryData(['solo-dev', 'binding', project], view);
      toast.success(`系统「${systemLabel}」的 Git 仓库已绑定`);
    },
    onError: (err) => {
      const message = soloDevError(err);
      setFormError(message);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = location.trim();
    if (!value) {
      setFormError(kind === 'remote' ? '请填写仓库 URL' : '请填写仓库的绝对路径');
      return;
    }
    if (kind === 'remote' && !/^(https?:\/\/|ssh:\/\/|git@|file:\/\/)/.test(value)) {
      setFormError('远程仓库地址需以 https://、http://、ssh:// 或 git@ 开头');
      return;
    }
    if (kind !== 'remote' && !isAbsolutePath(value)) {
      setFormError('本地仓库需要绝对路径（以 / 或盘符开头）');
      return;
    }
    if (/\s/.test(baseBranch.trim())) {
      setFormError('基线分支名不能包含空白字符');
      return;
    }
    setFormError('');
    bind.mutate();
  };

  const sourceLabel = execution?.source?.kind
    ? repoKindLabels[execution.source.kind] ?? execution.source.kind
    : '';
  const isRemote = kind === 'remote';

  return (
    <section className="space-y-4" aria-label="环境与发布">
      <section className={`${panel} space-y-1 p-4`} aria-label="环境与发布说明">
        <h2 className="font-medium">环境与发布</h2>
        <p className={`${muted} max-w-3xl`}>
          「{systemLabel}」默认存放在云盘工作区（无需 Git）；需要修复或开发时按工单把环境获取到沙箱开发测试，通过后发布到 UAT 测试环境，验收通过再沉淀回基线。
        </p>
      </section>

      {binding.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-failed/30 bg-status-failed/5 px-3 py-2.5 text-xs text-status-failed">
          <span className="flex items-center gap-1.5"><CircleAlert className="size-3.5 shrink-0" /> {soloDevError(binding.error)}</span>
          <Button size="sm" variant="outline" onClick={() => binding.refetch()} disabled={binding.isFetching}>
            <RefreshCw className={binding.isFetching ? 'animate-spin' : ''} /> 重试
          </Button>
        </div>
      )}

      {/* 工单环境流水线 */}
      <section className={panel} aria-label="工单环境流水线">
        <div className={`${spread} gap-2 border-b px-4 py-3`}>
          <div>
            <div className="font-medium">工单环境流水线</div>
            <p className={muted}>点击阶段可查看停留在该阶段的工单。</p>
          </div>
          <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => onStageSelect('all')}>
            查看全部工单 <ArrowRight className="size-3.5" />
          </Button>
        </div>
        <div className="space-y-3 p-4">
          <ol className="grid gap-3 md:grid-cols-4">
            <li className="flex items-start gap-2.5 rounded-lg border bg-muted/30 p-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
                {execution ? <GitBranch className="size-4" /> : <Cloud className="size-4" />}
              </span>
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-medium">基线环境</div>
                <div className="truncate text-xs text-muted-foreground">
                  {execution ? repoLocation(execution.source) : '云盘工作区（默认）'}
                </div>
              </div>
            </li>
            {stageCards.map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  aria-label={`筛选 ${card.label} 工单`}
                  onClick={() => onStageSelect(card.id)}
                  className="flex w-full items-start gap-2.5 rounded-lg border p-3 text-left transition-colors hover:bg-accent"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <card.icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium">{card.label}</span>
                      <span className="text-base leading-none font-semibold tabular-nums">{stages[card.id]}</span>
                    </span>
                    <span className="block text-xs text-muted-foreground">{card.hint}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {stages.blocked > 0 && (
            <button
              type="button"
              onClick={() => onStageSelect('blocked')}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-status-failed/25 bg-status-failed/5 px-3 py-2 text-left text-xs text-status-failed transition-colors hover:bg-status-failed/10"
            >
              <span className="flex items-center gap-1.5"><CircleAlert className="size-3.5 shrink-0" /> 有 {stages.blocked} 张工单自修达到上限，等待人工介入</span>
              <ArrowRight className="size-3.5 shrink-0" />
            </button>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            当前全局执行层：
            <code className="mx-1 rounded bg-muted px-1 py-0.5 font-mono">{effectiveLayer || 'embedded'}</code>
            {gitSandboxReady
              ? '每张工单可获取环境到独立 Git 沙箱分支开发测试。'
              : '沙箱阶段在云盘工作区内的受控工作区执行；启用 git-sandbox 后可拉取独立分支沙箱。'}
          </p>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* 云盘工作区（默认） */}
        <section className={panel} aria-label="云盘工作区">
          <div className="space-y-2 border-b p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-status-info/10 text-status-info">
                <Cloud className="size-4" />
              </span>
              <span className="font-medium">云盘工作区</span>
              <Badge variant="outline" className="border-transparent bg-status-done/10 font-normal text-status-done">默认环境</Badge>
              <Badge variant="outline" className="font-normal text-muted-foreground">无需 Git</Badge>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              系统文件、工单与技能默认保存在企业云盘（对象存储）。运维、配置调整等直接作用于系统的需求无需 Git 仓库，在云盘环境内即可完成修复、测试与 UAT 验收。
            </p>
          </div>
          <dl className="divide-y text-xs">
            <div className="flex items-start justify-between gap-3 px-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">存储位置</dt>
              <dd className="break-all text-right font-mono text-[11px]">{stateKey}</dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">工作区文件</dt>
              <dd className="text-right tabular-nums">
                {workspace.isFetching && !workspace.data
                  ? '加载中…'
                  : `${fileList.length} 个 · 最近更新 ${formatTime(latestWorkspaceAt)}`}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">当前执行层</dt>
              <dd className="text-right font-mono text-[11px]">{effectiveLayer || 'embedded'}</dd>
            </div>
          </dl>
          {workspace.error && (
            <div className="p-4 pt-3">
              <p role="alert" className="rounded-lg border border-status-failed/30 bg-status-failed/5 p-2.5 text-xs text-status-failed">
                {soloDevError(workspace.error)}
              </p>
            </div>
          )}
          {fileList.length > 0 && (
            <div className="p-4 pt-3">
              <details className="rounded-lg border text-xs">
                <summary className="cursor-pointer px-3 py-2 font-medium">查看云盘工作区文件（{fileList.length}）</summary>
                <div className="max-h-60 space-y-1.5 overflow-auto border-t p-3">
                  {fileList.map((f) => (
                    <details key={f.path} className="rounded border px-2 py-1.5">
                      <summary className="cursor-pointer font-mono text-[11px]">{f.path.replace('solodev/workspace/', '')}</summary>
                      <pre className="mt-2 max-h-40 overflow-auto whitespace-break-spaces font-mono text-[11px] text-muted-foreground">{f.content}</pre>
                    </details>
                  ))}
                </div>
              </details>
            </div>
          )}
        </section>

        {/* Git 仓库（可选） */}
        <section className={panel} aria-label="Git 仓库（可选）">
          <div className={`${spread} gap-3 border-b p-4`}>
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <GitBranch className="size-4" />
              </span>
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Git 仓库（可选）</span>
                  {execution ? (
                    <Badge variant="outline" className="border-transparent bg-status-done/10 font-normal text-status-done">已连接</Badge>
                  ) : (
                    <Badge variant="outline" className="font-normal text-muted-foreground">未连接 · 使用云盘工作区</Badge>
                  )}
                </div>
                {execution ? (
                  <div className="break-all font-mono text-xs">{repoLocation(execution.source)}</div>
                ) : (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    仅代码开发类系统需要绑定：每张工单从基线拉取独立分支到沙箱，开发测试通过后合回基线。不绑定也能用云盘工作区完成闭环。
                  </p>
                )}
              </div>
            </div>
            {binding.isFetching && !binding.data ? (
              <Skeleton className="h-8 w-20" />
            ) : execution ? (
              <Button size="sm" variant="outline" onClick={openDialog} disabled={!gitSandboxReady}>
                修改绑定
              </Button>
            ) : gitSandboxReady ? (
              <Button size="sm" onClick={openDialog}>
                <GitBranch /> 连接 Git 仓库
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={onOpenGlobalConfig}>
                启用 git-sandbox 执行层
              </Button>
            )}
          </div>
          {execution && (
            <dl className="divide-y text-xs">
              <div className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="shrink-0 text-muted-foreground">仓库类型</dt>
                <dd className="text-right">{sourceLabel || '—'}</dd>
              </div>
              <div className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="shrink-0 text-muted-foreground">基线分支</dt>
                <dd className="text-right font-mono text-[11px]">{execution.baseBranch || 'main'}</dd>
              </div>
              <div className="flex items-start justify-between gap-3 px-4 py-2.5">
                <dt className="shrink-0 text-muted-foreground">沙箱分支约定</dt>
                <dd className="break-all text-right font-mono text-[11px]">solodev/{project || 'default'}/&lt;工单ID&gt;</dd>
              </div>
            </dl>
          )}
          {!gitSandboxReady && config.data && (
            <div className="p-4 pt-3">
              <div className="space-y-2 rounded-lg border border-status-waiting/25 bg-status-waiting/10 p-3 text-xs text-status-waiting">
                <p className="leading-relaxed">
                  Git 沙箱未启用：当前全局执行层为 <code className="rounded bg-black/5 px-1 font-mono">{effectiveLayer || '未设置'}</code>。
                  连接 Git 仓库前需先在运行配置中启用 git-sandbox 并设置根目录；未启用时继续使用云盘工作区。
                </p>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={onOpenGlobalConfig}>
                  前往运行配置（全局）
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>

      <Dialog open={open} onOpenChange={(next) => { if (!bind.isPending) { setOpen(next); if (!next) setFormError(''); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{execution ? '修改 Git 仓库绑定' : '连接独立 Git 仓库'}（{systemLabel}）</DialogTitle>
            <DialogDescription>
              保存时会校验仓库可达性；凭据通过仓库来源引用，不要在 URL 中内嵌账号密码。保存后该系统的工单会从该仓库基线拉取沙箱。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">仓库来源类型</span>
              <NativeSelect value={kind} onChange={(e) => setKind(e.target.value)} aria-label="仓库来源类型" className="w-full">
                {Object.entries(repoKindLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </NativeSelect>
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">{isRemote ? '仓库地址（URL）' : '仓库绝对路径'}</span>
              <Input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                aria-label="仓库地址"
                placeholder={isRemote ? 'https://git.example.com/team/repo.git' : '/data/repos/project.git'}
                className="font-mono"
                autoFocus
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">基线分支</span>
              <Input value={baseBranch} onChange={(e) => setBaseBranch(e.target.value)}
                aria-label="基线分支" placeholder="main" className="font-mono" />
            </label>
            {formError && (
              <p role="alert" className="flex items-start gap-1.5 rounded-lg border border-status-failed/30 bg-status-failed/5 p-2 text-xs text-status-failed">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" /> {formError}
              </p>
            )}
            <DialogFooter>
              <Button type="button" size="sm" variant="outline" disabled={bind.isPending} onClick={() => setOpen(false)}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={bind.isPending || !gitSandboxReady}>
                {bind.isPending ? <LoaderCircle className="animate-spin" /> : <Save />} 保存绑定
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
