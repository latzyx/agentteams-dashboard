'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, GitBranch, LoaderCircle, RefreshCw, Save } from 'lucide-react';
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
  type SoloExecutionConfig, type SoloRepoRef,
} from '@/lib/solo-dev-api';
import { panel, sectionHead } from './solo-dev-ui';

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

/** 系统级 Git 仓库连接（类似常见开发平台的 Git 集成卡片）。 */
export function SystemEnvironmentPanel({
  project, systemLabel, onOpenGlobalConfig,
}: {
  project: string;
  systemLabel: string;
  onOpenGlobalConfig: () => void;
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

  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('remote');
  const [location, setLocation] = useState('');
  const [baseBranch, setBaseBranch] = useState('main');
  const [formError, setFormError] = useState('');

  const execution = binding.data?.execution ?? undefined;
  const effectiveLayer = config.data?.effective?.execLayer;
  const gitSandboxReady = effectiveLayer === 'git-sandbox';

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
    <section className={`${panel} space-y-4 p-4`} aria-label="运行环境与 Git 仓库">
      <div className={sectionHead}>
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 font-medium">
            <GitBranch className="size-4 text-primary" /> Git 仓库与运行环境
          </div>
          <p className="text-xs text-muted-foreground">
            「{systemLabel}」使用独立的 Git 仓库与执行环境：每张工单自动开分支
            <code className="mx-1 rounded bg-muted px-1 py-0.5">agentteams/solodev/{project || 'default'}/&lt;工单ID&gt;</code>
            在沙箱中开发验证，交付后合回基线。
          </p>
        </div>
      </div>

      {binding.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
          <span>{soloDevError(binding.error)}</span>
          <Button size="sm" variant="outline" onClick={() => binding.refetch()} disabled={binding.isFetching}>
            <RefreshCw className={binding.isFetching ? 'animate-spin' : ''} /> 重试
          </Button>
        </div>
      )}

      {binding.isFetching && !binding.data && (
        <div className="space-y-2 rounded-lg border p-4">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-4 w-full" />
        </div>
      )}

      {binding.data && (
        execution ? (
          <div className="rounded-lg border">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4">
              <div className="flex min-w-0 items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <GitBranch className="size-4" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all font-mono text-sm font-medium">{repoLocation(execution.source)}</span>
                    <Badge variant="outline" className="text-emerald-700 dark:text-emerald-300">已连接</Badge>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {sourceLabel || '仓库来源'} · 基线分支 <code className="font-mono">{execution.baseBranch || 'main'}</code>
                  </div>
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={openDialog} disabled={!gitSandboxReady}>
                修改绑定
              </Button>
            </div>
            <div className="grid gap-3 p-4 text-xs sm:grid-cols-3">
              <div className="space-y-1">
                <div className="text-muted-foreground">执行层</div>
                <div className="font-mono">{execution.layer || '—'}</div>
              </div>
              <div className="min-w-0 space-y-1">
                <div className="text-muted-foreground">仓库类型</div>
                <div>{sourceLabel || '—'}</div>
              </div>
              <div className="min-w-0 space-y-1">
                <div className="text-muted-foreground">工单分支约定</div>
                <div className="break-all font-mono">solodev/{project || 'default'}/&lt;工单ID&gt;</div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4">
            <div className="space-y-1">
              <div className="font-medium">尚未连接独立 Git 仓库</div>
              <p className="text-xs text-muted-foreground">
                当前使用内置文档工作区（embedded）。连接后该系统的工单会使用独立仓库的分支与沙箱。
              </p>
            </div>
            {gitSandboxReady ? (
              <Button size="sm" onClick={openDialog}>
                <GitBranch /> 连接 Git 仓库
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={onOpenGlobalConfig}>
                启用 git-sandbox 执行层
              </Button>
            )}
          </div>
        )
      )}

      {!gitSandboxReady && config.data && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
          <div className="space-y-1">
            <div>连接独立 Git 仓库需要先启用 git-sandbox 执行层（全局运行配置中设置执行层与根目录）。</div>
            <div>当前全局执行层：<code className="rounded bg-black/5 px-1 font-mono">{effectiveLayer || '未设置'}</code></div>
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
              保存时会校验仓库可达性；凭据通过仓库来源引用，不要在 URL 中内嵌账号密码。保存后该系统的后续工单使用此仓库。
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
