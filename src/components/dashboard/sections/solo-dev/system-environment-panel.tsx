'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, CheckCircle2, CircleAlert, Cloud, GitBranch, LoaderCircle,
  RefreshCw, Rocket, Save, Server, TestTube2,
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
  countStages, formatTime, hasValidTime, panel, sectionHead,
  type StageID,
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
    <section className={`${panel} space-y-4 p-4`} aria-label="环境与发布">
      <div className={sectionHead}>
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 font-medium">
            <Server className="size-4 text-primary" /> 环境与发布
          </div>
          <p className="text-xs text-muted-foreground">
            「{systemLabel}」默认存放在云盘工作区（无需 Git），需要修复/开发时按工单把环境获取到沙箱开发测试，
            通过后发布到 UAT 测试环境，验收通过再沉淀回基线。
          </p>
        </div>
      </div>

      {/* 工单环境流水线 */}
      <div className="space-y-3 rounded-lg border p-4" aria-label="工单环境流水线">
        <div className={sectionHead}>
          <div>
            <div className="font-medium">工单环境流水线</div>
            <p className="text-xs text-muted-foreground">点击阶段可筛选出当前停留在这个阶段的工单。</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => onStageSelect('all')}>
            查看全部工单 <ArrowRight />
          </Button>
        </div>
        <div className="grid gap-2 md:grid-cols-4">
          <div className="rounded-lg border bg-muted/40 p-3">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Cloud className="size-3.5" /> 基线环境
            </div>
            <div className="mt-1 font-medium">{execution ? 'Git 仓库' : '云盘工作区'}</div>
            <div className="mt-1 text-xs text-muted-foreground">
              {execution ? execution.source?.url || execution.source?.path || '已连接' : '默认存储，无需 Git'}
            </div>
          </div>
          {stageCards.map((card) => (
            <button
              key={card.id}
              type="button"
              aria-label={`筛选 ${card.label} 工单`}
              onClick={() => onStageSelect(card.id)}
              className="rounded-lg border p-3 text-left transition-colors hover:bg-accent"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5"><card.icon className="size-3.5" /> {card.label}</span>
                <span className="text-base font-semibold tabular-nums text-foreground">{stages[card.id]}</span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{card.hint}</div>
            </button>
          ))}
        </div>
        {stages.blocked > 0 && (
          <button
            type="button"
            onClick={() => onStageSelect('blocked')}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-left text-xs text-red-700 dark:text-red-300"
          >
            <span>有 {stages.blocked} 张工单自修达到上限，等待人工介入（点击查看）</span>
            <ArrowRight className="size-3.5 shrink-0" />
          </button>
        )}
        <p className="text-xs text-muted-foreground">
          当前全局执行层：
          <code className="mx-1 rounded bg-muted px-1 font-mono">{effectiveLayer || 'embedded'}</code>
          {gitSandboxReady
            ? '（每张工单可获取环境到独立 Git 沙箱分支开发与测试）'
            : '（沙箱阶段在云盘工作区内的受控工作区执行；启用 git-sandbox 后可拉取独立分支沙箱）'}
        </p>
      </div>

      {binding.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
          <span>{soloDevError(binding.error)}</span>
          <Button size="sm" variant="outline" onClick={() => binding.refetch()} disabled={binding.isFetching}>
            <RefreshCw className={binding.isFetching ? 'animate-spin' : ''} /> 重试
          </Button>
        </div>
      )}

      {/* 云盘工作区（默认） */}
      <div className="rounded-lg border" aria-label="云盘工作区">
        <div className="flex flex-wrap items-start justify-between gap-3 p-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Cloud className="size-4" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">云盘工作区</span>
                <Badge variant="outline" className="text-emerald-700 dark:text-emerald-300">默认环境</Badge>
                <Badge variant="outline">无需 Git</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                系统文件、工单与技能默认保存在企业云盘（对象存储）。运维、配置调整等直接作用于系统的需求无需 Git 仓库，
                在云盘环境内即可完成修复、测试与 UAT 验收。
              </p>
            </div>
          </div>
        </div>
        <div className="grid gap-3 border-t p-4 text-xs sm:grid-cols-3">
          <div className="min-w-0 space-y-1">
            <div className="text-muted-foreground">存储位置（对象存储）</div>
            <div className="break-all font-mono">{stateKey}</div>
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground">云盘工作区文件</div>
            <div className="tabular-nums">
              {workspace.isFetching && !workspace.data
                ? '加载中…'
                : `${fileList.length} 个 · 最近更新 ${formatTime(latestWorkspaceAt)}`}
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-muted-foreground">当前执行层</div>
            <div className="font-mono">{effectiveLayer || 'embedded'}</div>
          </div>
        </div>
        {workspace.error && (
          <p role="alert" className="mx-4 mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
            {soloDevError(workspace.error)}
          </p>
        )}
        {fileList.length > 0 && (
          <details className="mx-4 mb-4 rounded-lg border p-3 text-xs">
            <summary className="cursor-pointer font-medium">查看云盘工作区文件（{fileList.length}）</summary>
            <div className="mt-2 max-h-64 space-y-2 overflow-auto">
              {fileList.map((f) => (
                <details key={f.path} className="rounded border p-2">
                  <summary className="cursor-pointer font-mono">{f.path.replace('solodev/workspace/', '')}</summary>
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{f.content}</pre>
                </details>
              ))}
            </div>
          </details>
        )}
      </div>

      {/* Git 仓库（可选） */}
      <div className="rounded-lg border" aria-label="Git 仓库（可选）">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <GitBranch className="size-4" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Git 仓库（可选）</span>
                {execution ? (
                  <Badge variant="outline" className="text-emerald-700 dark:text-emerald-300">已连接</Badge>
                ) : (
                  <Badge variant="outline">未连接 · 使用云盘工作区</Badge>
                )}
              </div>
              {execution ? (
                <div className="break-all font-mono text-xs font-medium">{repoLocation(execution.source)}</div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  仅代码开发类系统需要绑定：绑定后每张工单会从基线拉取独立分支到沙箱，开发测试通过后合回基线。
                  不绑定也能用云盘工作区完成工单闭环。
                </p>
              )}
            </div>
          </div>
          {binding.isFetching && !binding.data ? (
            <Skeleton className="h-8 w-24" />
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
          <div className="grid gap-3 p-4 text-xs sm:grid-cols-3">
            <div className="space-y-1">
              <div className="text-muted-foreground">仓库类型</div>
              <div>{sourceLabel || '—'}</div>
            </div>
            <div className="space-y-1">
              <div className="text-muted-foreground">基线分支</div>
              <div className="font-mono">{execution.baseBranch || 'main'}</div>
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-muted-foreground">工单沙箱分支约定</div>
              <div className="break-all font-mono">solodev/{project || 'default'}/&lt;工单ID&gt;</div>
            </div>
          </div>
        )}
      </div>

      {!gitSandboxReady && config.data && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
          <div className="space-y-1">
            <div>Git 沙箱未启用：当前全局执行层为 <code className="rounded bg-black/5 px-1 font-mono">{effectiveLayer || '未设置'}</code>。连接 Git 仓库前需先在运行配置中启用 git-sandbox 并设置根目录；未启用时继续使用云盘工作区。</div>
          </div>
          <Button size="sm" variant="outline" onClick={onOpenGlobalConfig}>
            前往运行配置（全局）
          </Button>
        </div>
      )}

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
              <p role="alert" className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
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
