'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import {
  createRepository,
  deleteRepository,
  formatBytes,
  listRepositories,
  parseListInput,
  repositoryLocation,
  sourceKindLabel,
  updateRepository,
  validateRepositoryInput,
  type RepositoryInput,
  type RepositoryRecord,
  type RepositorySourceKind,
} from '@/lib/git-api';
import { date, errorText, Form, Grid, muted, Page, panel, row, useRefresh } from './shared';

type RepoDraft = {
  mode: 'create' | 'edit';
  name: string;
  sourceKind: RepositorySourceKind;
  url: string;
  path: string;
  bundle: string;
  defaultBranch: string;
  authKind: string;
  authName: string;
  allowedTeams: string;
  protectedBranches: string;
  worktreeMode: boolean;
  mirror: boolean;
  lfs: boolean;
  maxMirrorMiB: string;
  maxRepoMiB: string;
  revision?: string;
};

function emptyDraft(): RepoDraft {
  return {
    mode: 'create',
    name: '',
    sourceKind: 'remote',
    url: '',
    path: '',
    bundle: '',
    defaultBranch: 'main',
    authKind: 'credential',
    authName: '',
    allowedTeams: '',
    protectedBranches: 'main, release/*',
    worktreeMode: true,
    mirror: true,
    lfs: false,
    maxMirrorMiB: '',
    maxRepoMiB: '',
    revision: undefined,
  };
}

function draftFromRepository(repo: RepositoryRecord): RepoDraft {
  return {
    mode: 'edit',
    name: repo.name,
    sourceKind: repo.source.kind,
    url: repo.source.url ?? '',
    path: repo.source.path ?? '',
    bundle: repo.source.bundle ?? '',
    defaultBranch: repo.defaultBranch,
    authKind: repo.authRef?.kind ?? 'credential',
    authName: repo.authRef?.name ?? '',
    allowedTeams: repo.allowedTeams.join(', '),
    protectedBranches: repo.protectedBranches.join(', '),
    worktreeMode: repo.worktreeMode,
    mirror: repo.sync?.mirror ?? true,
    lfs: repo.sync?.lfs ?? false,
    maxMirrorMiB: repo.limits?.maxMirrorBytes !== undefined ? String(Math.round(repo.limits.maxMirrorBytes / (1024 * 1024))) : '',
    maxRepoMiB: repo.limits?.maxRepoBytes !== undefined ? String(Math.round(repo.limits.maxRepoBytes / (1024 * 1024))) : '',
    revision: repo.revision,
  };
}

function toInput(draft: RepoDraft): RepositoryInput {
  const mib = (value: string) => {
    if (!value.trim()) return undefined;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) throw new Error('大小上限必须是非负数字');
    return Math.round(n * 1024 * 1024);
  };
  const source =
    draft.sourceKind === 'remote'
      ? { kind: draft.sourceKind, url: draft.url.trim() }
      : draft.sourceKind === 'local-import'
        ? { kind: draft.sourceKind, path: draft.bundle.trim() || draft.path.trim() }
        : { kind: draft.sourceKind, path: draft.path.trim() };
  const maxMirrorBytes = mib(draft.maxMirrorMiB);
  const maxRepoBytes = mib(draft.maxRepoMiB);
  const authName = draft.authName.trim();
  const input: RepositoryInput = {
    name: draft.name.trim(),
    source,
    defaultBranch: draft.defaultBranch.trim(),
    ...(authName ? { authRef: { kind: draft.authKind || 'credential', name: authName } } : {}),
    allowedTeams: parseListInput(draft.allowedTeams),
    protectedBranches: parseListInput(draft.protectedBranches),
    worktreeMode: true,
    sync: { mirror: draft.mirror, lfs: false },
    ...(maxMirrorBytes !== undefined || maxRepoBytes !== undefined
      ? { limits: { maxMirrorBytes, maxRepoBytes } }
      : {}),
  };
  const problem = validateRepositoryInput(input);
  if (problem) throw new Error(problem);
  return input;
}

function Reachability({ repo }: { repo: RepositoryRecord }) {
  const status = repo.status;
  if (status?.reachable === undefined) {
    return (
      <Badge variant="outline" title={status?.message}>
        未探测
      </Badge>
    );
  }
  return (
    <span title={status.message}>
      <Badge variant={status.reachable ? 'default' : 'destructive'}>
        {status.reachable ? '可达' : '不可达'}
      </Badge>
      {status.defaultBranchHead && (
        <code className={muted + ' block text-xs'}>{status.defaultBranchHead.slice(0, 10)}</code>
      )}
    </span>
  );
}

export default function Repositories() {
  const userLevel = useAgentTeamsStore((s) => s.userLevel);
  const admin = userLevel >= 3;
  const refresh = useRefresh();
  const list = useQuery({
    queryKey: ['agentteams-enterprise', 'repositories'],
    queryFn: ({ signal }) => listRepositories(signal),
    retry: false,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
  const [draft, setDraft] = useState<RepoDraft>();
  const [remove, setRemove] = useState<RepositoryRecord>();
  const repositories = list.data?.repositories ?? [];

  const save = async () => {
    if (!draft) return;
    const input = toInput(draft);
    try {
      if (draft.mode === 'edit') {
        await updateRepository(draft.name, input);
        toast.success('仓库已更新，变更已写入操作审计');
      } else {
        await createRepository(input);
        toast.success('仓库已注册，变更已写入操作审计');
      }
      setDraft(undefined);
      await refresh();
    } catch (error) {
      throw new Error(errorText(error));
    }
  };

  const updateDraft = (patch: Partial<RepoDraft>) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev));

  return (
    <Page
      queries={[list]}
      actions={
        admin &&
        !list.data?.unsupported && (
          <Button onClick={() => setDraft(emptyDraft())}>
            <Plus />
            新增仓库
          </Button>
        )
      }
    >
      <div className={panel + ' space-y-2 p-4'}>
        <p className={muted}>
          注册供任务使用的 Git 仓库（远程 / 本机路径 / 本地导入）。每个 execution 使用独立分支与 worktree；合并、发布与回滚由控制面校验。
        </p>
        <p className={muted}>
          凭据只保存引用名（authRef），不在此页面输入密钥；注册、编辑、删除仓库都会写入操作审计。
        </p>
        {!admin && <Badge variant="outline">只读视图 · 仅管理员可注册或修改仓库</Badge>}
        {!admin && (
          <p className={muted}>
            仅显示允许你所在团队访问的仓库（按 Repository allowedTeams 收敛，Controller 过滤越权仓库）。
          </p>
        )}
        {list.data?.unsupported && (
          <p role="status" className={muted}>
            Controller 尚未提供仓库注册接口（GET /api/v1/repositories），本页暂不可用。
          </p>
        )}
      </div>

      <div className={panel}>
        <Grid
          headers={['仓库', '来源', '默认分支', '可达性', '使用团队', '镜像 / 同步', '操作']}
          empty={
            list.data?.unsupported
              ? '控制面 Git 服务尚未接入'
              : admin
                ? '尚未注册仓库'
                : '没有你可访问的仓库'
          }
          rows={repositories.map((repo) => [
            <span key="name">
              <span className="font-medium">{repo.name}</span>
              {repo.authRef && (
                <span className={muted + ' block'}>
                  凭据引用：{repo.authRef.kind}/{repo.authRef.name}
                </span>
              )}
            </span>,
            <span key="source">
              {sourceKindLabel(repo.source.kind)}
              <code className={muted + ' block break-all text-xs'}>{repositoryLocation(repo)}</code>
            </span>,
            <span key="branch">
              <code>{repo.defaultBranch}</code>
              {repo.protectedBranches.length > 0 && (
                <span className={muted + ' block text-xs'}>保护：{repo.protectedBranches.join(', ')}</span>
              )}
            </span>,
            <Reachability key="reach" repo={repo} />,
            repo.allowedTeams.length ? repo.allowedTeams.join('、') : '全部团队（管理员）',
            <span key="sync">
              镜像 {repo.sync?.mirror === false ? '关闭' : '开启'}
              {repo.limits?.maxMirrorBytes !== undefined ? ` · 上限 ${formatBytes(repo.limits.maxMirrorBytes)}` : ''}
              {repo.status?.mirrorBytes !== undefined && (
                <span className={muted + ' block'}>已用 {formatBytes(repo.status.mirrorBytes)}</span>
              )}
              <span className={muted + ' block'}>最后同步：{date(repo.status?.lastFetchAt)}</span>
            </span>,
            <div key="actions" className={row}>
              {admin ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => setDraft(draftFromRepository(repo))}>
                    <Pencil />
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => setRemove(repo)}
                  >
                    <Trash2 />
                    删除
                  </Button>
                </>
              ) : (
                <span className={muted}>只读</span>
              )}
            </div>,
          ])}
        />
      </div>

      {draft && (
        <Form
          key={draft.mode + ':' + draft.name}
          wide
          title={draft.mode === 'create' ? '新增仓库' : '编辑仓库 · ' + draft.name}
          close={() => setDraft(undefined)}
          submit="保存"
          save={save}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              仓库名称 *
              <Input
                aria-label="仓库名称"
                required
                value={draft.name}
                disabled={draft.mode === 'edit'}
                placeholder="例如 acme-web"
                onChange={(e) => updateDraft({ name: e.target.value })}
              />
            </label>
            <label className="block">
              来源类型 *
              <NativeSelect
                aria-label="来源类型"
                className="mt-1 w-full rounded-md border bg-background p-2"
                value={draft.sourceKind}
                onChange={(e) => updateDraft({ sourceKind: e.target.value })}
              >
                <option value="remote">remote（远程仓库）</option>
                <option value="local-path">local-path（本机路径）</option>
                <option value="local-import">local-import（本地导入 bundle 绝对路径）</option>
              </NativeSelect>
            </label>
            {draft.sourceKind === 'remote' && (
              <label className="block sm:col-span-2">
                远端地址 *
                <Input
                  aria-label="远端地址"
                  required
                  value={draft.url}
                  placeholder="https://git.example.com/acme/web.git"
                  onChange={(e) => updateDraft({ url: e.target.value })}
                />
              </label>
            )}
            {draft.sourceKind === 'local-path' && (
              <label className="block sm:col-span-2">
                本机仓库路径 *
                <Input
                  aria-label="本机路径"
                  required
                  value={draft.path}
                  placeholder="例如 E:/work/acme-web（禁止 .. 越界）"
                  onChange={(e) => updateDraft({ path: e.target.value })}
                />
              </label>
            )}
            {draft.sourceKind === 'local-import' && (
              <label className="block sm:col-span-2">
                导入路径（bundle 文件绝对路径）*
                <Input
                  aria-label="导入包路径"
                  required
                  value={draft.bundle}
                  placeholder="/abs/path/to/repo.bundle"
                  onChange={(e) => updateDraft({ bundle: e.target.value })}
                />
              </label>
            )}
            <label className="block">
              默认分支 *
              <Input
                aria-label="默认分支"
                required
                value={draft.defaultBranch}
                onChange={(e) => updateDraft({ defaultBranch: e.target.value })}
              />
            </label>
            <label className="block">
              凭据引用类型
              <NativeSelect
                aria-label="凭据引用类型"
                className="mt-1 w-full rounded-md border bg-background p-2"
                value={draft.authKind}
                onChange={(e) => updateDraft({ authKind: e.target.value })}
              >
                <option value="credential">credential</option>
                <option value="secret">secret</option>
              </NativeSelect>
            </label>
            <label className="block">
              凭据引用名（authRef.name，仅引用不输入密钥）
              <Input
                aria-label="凭据引用名"
                value={draft.authName}
                placeholder="例如 git-acme-web"
                onChange={(e) => updateDraft({ authName: e.target.value })}
              />
            </label>
            <label className="block">
              允许使用的团队（逗号分隔，留空=管理员）
              <Input
                aria-label="允许团队"
                value={draft.allowedTeams}
                placeholder="alpha, beta"
                onChange={(e) => updateDraft({ allowedTeams: e.target.value })}
              />
            </label>
            <label className="block">
              保护分支（逗号分隔）
              <Input
                aria-label="保护分支"
                value={draft.protectedBranches}
                placeholder="main, release/*"
                onChange={(e) => updateDraft({ protectedBranches: e.target.value })}
              />
            </label>
            <label className="block">
              镜像大小上限（MiB，留空不限）
              <Input
                aria-label="镜像大小上限"
                type="number"
                min={0}
                value={draft.maxMirrorMiB}
                onChange={(e) => updateDraft({ maxMirrorMiB: e.target.value })}
              />
            </label>
            <label className="block">
              仓库大小上限（MiB，留空不限）
              <Input
                aria-label="仓库大小上限"
                type="number"
                min={0}
                value={draft.maxRepoMiB}
                onChange={(e) => updateDraft({ maxRepoMiB: e.target.value })}
              />
            </label>
            <label className={row} title="P0 仅支持 worktreeMode=true">
              <input
                type="checkbox"
                aria-label="每执行独立 worktree"
                checked
                disabled
                onChange={() => {}}
              />
              每执行独立 worktree（P0 固定开启）
            </label>
            <label className={row}>
              <input
                type="checkbox"
                aria-label="维护 bare 镜像"
                checked={draft.mirror}
                onChange={(e) => updateDraft({ mirror: e.target.checked })}
              />
              维护 bare 镜像（减少重复克隆）
            </label>
            <label className={row} title="P0 不支持 Git LFS">
              <input
                type="checkbox"
                aria-label="启用 Git LFS"
                checked={false}
                disabled
                onChange={() => {}}
              />
              启用 Git LFS（P0 不支持）
            </label>
          </div>
          {draft.revision && (
            <p className={muted}>
              当前 revision：<code>{draft.revision}</code>（随保存提交，用于并发校验）
            </p>
          )}
          <p className={muted}>保存后由控制面探测仓库可达性并写入审计日志。</p>
        </Form>
      )}

      {remove && (
        <Form
          title="确认删除仓库"
          danger
          submit="确认删除"
          close={() => setRemove(undefined)}
          save={async () => {
            try {
              await deleteRepository(remove.name);
              setRemove(undefined);
              toast.success('仓库已删除，操作已写入审计');
              await refresh();
            } catch (error) {
              throw new Error(errorText(error));
            }
          }}
        >
          <p>
            将删除仓库 <b>{remove.name}</b> 的注册信息（不删除远端代码）。该操作会写入操作审计，且不可恢复。
          </p>
        </Form>
      )}
    </Page>
  );
}
