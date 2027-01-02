'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, GitBranch, LoaderCircle, RefreshCw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  'local-import': '本地导入（Git bundle 绝对路径）',
  'internal-bare': '内置裸仓库（绝对路径）',
};

function repoLocation(source?: SoloRepoRef): string {
  if (!source) return '—';
  return source.url || source.path || '—';
}

function isAbsolutePath(value: string): boolean {
  return /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(value.trim());
}

/** 系统级运行环境：每个系统可绑定自己的独立 Git 仓库、基线与执行层（§12.4）。 */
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

  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState('remote');
  const [location, setLocation] = useState('');
  const [baseBranch, setBaseBranch] = useState('main');
  const [formError, setFormError] = useState('');

  const execution = binding.data?.execution ?? undefined;
  const effectiveLayer = config.data?.effective?.execLayer;
  const gitSandboxReady = effectiveLayer === 'git-sandbox';

  const resetForm = (current?: SoloExecutionConfig) => {
    setKind(current?.source?.kind || 'remote');
    setLocation(current ? repoLocation(current.source) : '');
    setBaseBranch(current?.baseBranch || 'main');
    setFormError('');
  };

  useEffect(() => {
    setEditing(false);
    setFormError('');
    resetForm(undefined);
  }, [project]);

  const bind = useMutation({
    mutationFn: () => soloDevApi.bind(
      {
        repo: kind === 'remote' ? { kind, url: location.trim() } : { kind, path: location.trim() },
        baseBranch: baseBranch.trim() || 'main',
      },
      project,
    ),
    onSuccess: (view) => {
      setEditing(false);
      setFormError('');
      client.setQueryData(['solo-dev', 'binding', project], view);
      toast.success(`系统「${systemLabel}」的独立仓库已绑定`);
    },
    onError: (err) => {
      const message = soloDevError(err);
      setFormError(message);
      toast.error(message);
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

  const startEditing = () => {
    resetForm(execution);
    setEditing(true);
  };

  const sourceLabel = execution?.source?.kind
    ? repoKindLabels[execution.source.kind] ?? execution.source.kind
    : '';
  const isRemote = kind === 'remote';

  return (
    <section className={`${panel} space-y-3 p-4`} aria-label="运行环境与 Git 仓库">
      <div className={sectionHead}>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <GitBranch className="size-4 text-primary" /> 运行环境与 Git 仓库（{systemLabel}）
            {execution ? (
              <Badge variant="outline" className="text-emerald-700 dark:text-emerald-300">已绑定独立仓库</Badge>
            ) : (
              <Badge variant="outline">未绑定独立仓库</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            每个系统有自己独立的执行环境与 Git 仓库；工单执行时自动开分支
            <code className="mx-1 rounded bg-muted px-1 py-0.5">agentteams/solodev/{project || 'default'}/&lt;工单ID&gt;</code>
            并在沙箱中开发验证，交付后合回基线分支；合并冲突转人工，不会强推覆盖。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {execution && !editing && (
            <Button size="sm" variant="outline" disabled={!gitSandboxReady} onClick={startEditing}>
              修改仓库绑定
            </Button>
          )}
          {!editing && !gitSandboxReady && (
            <Button size="sm" variant="outline" onClick={onOpenGlobalConfig}>
              前往运行配置（全局）
            </Button>
          )}
        </div>
      </div>

      {!gitSandboxReady && config.data && (
        <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
          <div>独立仓库绑定需要 git-sandbox 执行层：请在「运行配置（全局）」中把执行层设为 git-sandbox 并填写根目录。</div>
          <div>当前全局执行层：<code className="rounded bg-black/5 px-1 font-mono">{effectiveLayer || '未设置'}</code></div>
        </div>
      )}

      {binding.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
          <span>{soloDevError(binding.error)}</span>
          <Button size="sm" variant="outline" onClick={() => binding.refetch()} disabled={binding.isFetching}>
            <RefreshCw className={binding.isFetching ? 'animate-spin' : ''} /> 重试
          </Button>
        </div>
      )}

      {binding.isFetching && !binding.data && (
        <div className="space-y-2 rounded-lg border p-3">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-4 w-72" />
        </div>
      )}

      {!editing && binding.data && (
        execution ? (
          <div className="divide-y rounded-lg border">
            <div className="grid gap-1 p-3 text-xs sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
              <span className="text-muted-foreground">执行层</span>
              <span className="font-mono">{execution.layer || '—'}</span>
            </div>
            <div className="grid gap-1 p-3 text-xs sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
              <span className="text-muted-foreground">仓库来源</span>
              <span className="min-w-0 space-y-0.5">
                <span className="block text-muted-foreground">{sourceLabel || '—'}</span>
                <span className="block break-all font-mono">{repoLocation(execution.source)}</span>
              </span>
            </div>
            <div className="grid gap-1 p-3 text-xs sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
              <span className="text-muted-foreground">基线分支</span>
              <span className="font-mono">{execution.baseBranch || 'main'}</span>
            </div>
            <div className="grid gap-1 p-3 text-xs sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center">
              <span className="text-muted-foreground">工单执行分支</span>
              <span className="break-all font-mono">agentteams/solodev/{project || 'default'}/&lt;工单ID&gt;</span>
            </div>
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border border-dashed p-4 text-xs text-muted-foreground">
            <p>当前系统还没有绑定独立的 Git 仓库，工单在文档内示例工作区（embedded）中运行。</p>
            {gitSandboxReady ? (
              <div>
                <Button size="sm" onClick={startEditing}>
                  <GitBranch /> 绑定独立仓库
                </Button>
              </div>
            ) : (
              <p>启用 git-sandbox 执行层后即可在这里为「{systemLabel}」绑定自己的仓库与基线分支。</p>
            )}
          </div>
        )
      )}

      {editing && (
        <form onSubmit={submit} className="space-y-3 rounded-lg border p-3" aria-label="绑定独立仓库">
          <div className="text-sm font-medium">
            {execution ? '修改仓库绑定' : '绑定独立仓库'}（{systemLabel}）
          </div>
          {formError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
              {formError}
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
              <span className="text-xs text-muted-foreground">{isRemote ? '仓库地址（URL）' : '仓库绝对路径'}</span>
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
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
            凭据通过仓库来源引用，不要在 URL 中内嵌账号密码；保存时会校验仓库可达性。保存绑定后该系统的后续工单都使用此仓库。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={bind.isPending || !gitSandboxReady}>
              {bind.isPending ? <LoaderCircle className="animate-spin" /> : <Save />} 保存绑定
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={bind.isPending}
              onClick={() => { setEditing(false); setFormError(''); }}>
              取消
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
