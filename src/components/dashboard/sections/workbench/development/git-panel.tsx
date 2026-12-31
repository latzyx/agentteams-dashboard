'use client';

import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, GitCommitHorizontal, GitPullRequest, LoaderCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { useMatrixStore } from '@/lib/matrix-store';
import {
  GitApiError,
  commitGit,
  getGitDiff,
  getGitStatus,
  gitStateLabel,
  parseListInput,
  prepareGit,
  type GitExecution,
  type GitRepositoryStatus,
} from '@/lib/git-api';
import { Form, errorText, muted, panel, row, spread } from '../../enterprise/shared';
import { diffRows } from './unified-diff';

type Props = {
  taskId: string;
  teamId?: string;
  /** Optional task ownership hints used to show commit/prepare actions. */
  assignedTo?: string;
  requester?: string;
  /** Explicit override (tests / embedded usage). */
  canOperate?: boolean;
  onClose?: () => void;
};

function shortSha(sha?: string) {
  return sha ? sha.slice(0, 8) : '未记录';
}

function DiffViewer({ diff, truncated }: { diff: string; truncated?: boolean }) {
  const rows = useMemo(() => diffRows(diff), [diff]);
  if (!diff.trim()) return <p className={muted}>该 execution 暂无 diff。</p>;
  return (
    <div className="space-y-2">
      {truncated && (
        <p role="status" className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="size-3.5" />
          diff 超出大小限制，已截断显示。
        </p>
      )}
      <div
        role="region"
        aria-label="Git 代码差异"
        className="max-h-96 overflow-auto rounded-lg border bg-muted/20 p-2 font-mono text-xs leading-5"
      >
        {rows.map((line, index) => (
          <div
            key={index}
            data-kind={line.kind}
            className={
              line.kind === 'added'
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : line.kind === 'removed'
                  ? 'bg-red-500/10 text-red-700 dark:text-red-300'
                  : line.kind === 'meta'
                    ? 'text-muted-foreground'
                    : ''
            }
          >
            <span className="mr-2 inline-block w-8 select-none text-right text-muted-foreground/60">
              {line.oldLine ?? ''}
            </span>
            <span className="mr-2 inline-block w-8 select-none text-right text-muted-foreground/60">
              {line.newLine ?? ''}
            </span>
            <span className="whitespace-pre">{line.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function CommitDialog({
  taskId,
  teamId,
  target,
  onClose,
  onDone,
}: {
  taskId: string;
  teamId?: string;
  target: { repo: string; execution: GitExecution };
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  const [paths, setPaths] = useState('');
  return (
    <Form
      title={'确认提交 · ' + target.repo}
      close={onClose}
      submit="确认提交"
      save={async () => {
        if (!message.trim()) throw new Error('请填写提交信息');
        await commitGit(
          taskId,
          {
            repo: target.repo,
            executionId: target.execution.executionId,
            message: message.trim(),
            paths: parseListInput(paths),
          },
          teamId,
        );
        await onDone();
      }}
    >
      <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
        <p className="font-medium">提交前请确认</p>
        <p>
          仓库 <code>{target.repo}</code> · 分支 <code>{target.execution.branch || '未记录'}</code> · execution{' '}
          <code>{target.execution.executionId}</code>
        </p>
        <p className={muted}>
          提交由控制面校验路径（禁止 <code>.git/**</code>、符号链接逃逸与越界子模块），禁用 hooks 并写入操作审计；
          权限校验失败或额度暂停时会被拒绝。
        </p>
      </div>
      <label className="block">
        提交信息 *
        <Textarea
          aria-label="提交信息"
          required
          maxLength={2000}
          value={message}
          placeholder="描述本次变更"
          onChange={(e) => setMessage(e.target.value)}
        />
      </label>
      <label className="block">
        限定路径（逗号或换行分隔，留空提交全部已追踪变更）
        <Input
          aria-label="提交路径"
          value={paths}
          placeholder="src/index.ts, README.md"
          onChange={(e) => setPaths(e.target.value)}
        />
      </label>
    </Form>
  );
}

function PrepareDialog({
  taskId,
  teamId,
  repo,
  defaultExecutionId,
  onClose,
  onDone,
}: {
  taskId: string;
  teamId?: string;
  repo?: string;
  defaultExecutionId: string;
  onClose: () => void;
  onDone: () => Promise<void>;
}) {
  const [repoName, setRepoName] = useState(repo ?? '');
  const executionId = defaultExecutionId;
  const [baseRef, setBaseRef] = useState('');
  return (
    <Form
      title="准备执行分支"
      close={onClose}
      submit="确认准备"
      save={async () => {
        if (!repoName.trim()) throw new Error('请填写仓库名称');
        if (!executionId.trim()) throw new Error('请填写 executionId');
        const result = await prepareGit(
          taskId,
          {
            repo: repoName.trim(),
            executionId,
            ...(baseRef.trim() ? { baseRef: baseRef.trim() } : {}),
          },
          teamId,
        );
        const resultRecord = result && typeof result === 'object' ? (result as { worktree?: string; worktreePath?: string; branch?: string }) : undefined;
        const path = resultRecord?.worktree ?? resultRecord?.worktreePath ?? resultRecord?.branch;
        toast.success(path ? `已准备：${path}` : '已准备执行分支');
        await onDone();
      }}
    >
      <p className={muted}>
        控制面会解析 baseSha，并为该 execution 创建隔离分支 <code>agentteams/&lt;team&gt;/&lt;task&gt;/&lt;exec&gt;</code>{' '}
        与 worktree；重复 prepare 幂等。操作会写入审计日志。
      </p>
      <label className="block">
        仓库名称 *
        <Input
          aria-label="准备仓库"
          required
          value={repoName}
          disabled={!!repo}
          placeholder="例如 acme-web"
          onChange={(e) => setRepoName(e.target.value)}
        />
      </label>
      <p className={muted}>
        executionId 固定为当前任务 id（<code>{taskId}</code>）；分支命名遵循{' '}
        <code>agentteams/&lt;team&gt;/&lt;task&gt;/&lt;exec&gt;</code>。
      </p>
      <label className="block">
        基准引用 baseRef（可选，默认使用仓库默认分支）
        <Input
          aria-label="baseRef"
          value={baseRef}
          placeholder="main"
          onChange={(e) => setBaseRef(e.target.value)}
        />
      </label>
    </Form>
  );
}

function ExecutionCard({
  execution,
  canOperate,
  onDiff,
  onCommit,
}: {
  execution: GitExecution;
  canOperate: boolean;
  onDiff: () => void;
  onCommit: () => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className={spread + ' flex-wrap gap-2'}>
        <div className="min-w-0">
          <div className={row + ' gap-2'}>
            <code className="break-all font-medium">{execution.branch || '未记录分支'}</code>
            <Badge variant={execution.state === 'conflict' ? 'destructive' : 'outline'}>
              {gitStateLabel(execution.state)}
            </Badge>
            {execution.dirty && (
              <Badge variant="outline" className="border-amber-500/40 text-amber-700 dark:text-amber-300">
                含未提交变更
              </Badge>
            )}
          </div>
          <p className={muted}>
            {execution.worker ? `${execution.worker} · ` : ''}
            execution <code>{execution.executionId}</code> · base {shortSha(execution.baseSha)} → head{' '}
            {shortSha(execution.headSha)}
            {execution.worktreePath ? ` · worktree ${execution.worktreePath}` : ''}
          </p>
        </div>
        <div className={row + ' gap-2'}>
          <Button size="sm" variant="outline" onClick={onDiff}>
            查看 diff
          </Button>
          {canOperate && (
            <Button size="sm" variant="outline" onClick={onCommit}>
              <GitCommitHorizontal />
              提交
            </Button>
          )}
        </div>
      </div>
      {execution.commits.length > 0 ? (
        <ul className="space-y-1 text-xs" aria-label="提交记录">
          {execution.commits.map((commit) => (
            <li key={commit.sha} className={row + ' gap-2'}>
              <code className="shrink-0">{shortSha(commit.sha)}</code>
              <span className="min-w-0 break-words">{commit.message || '（无提交信息）'}</span>
              {commit.author && <span className="text-muted-foreground">· {commit.author}</span>}
              {commit.at && <span className="text-muted-foreground">· {commit.at}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className={muted}>尚无提交记录。</p>
      )}
      {execution.liveError && (
        <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
          worktree 观测失败：{execution.liveError}
        </p>
      )}
      {execution.updatedAt && <p className="text-xs text-muted-foreground">最近更新：{execution.updatedAt}</p>}
    </div>
  );
}

function RepoCard({
  repo,
  canOperate,
  onDiff,
  onCommit,
  onPrepare,
}: {
  repo: GitRepositoryStatus;
  canOperate: boolean;
  onDiff: (_execution: GitExecution) => void;
  onCommit: (_execution: GitExecution) => void;
  onPrepare: () => void;
}) {
  return (
    <section className={panel + ' space-y-3 p-4'} aria-label={`仓库 ${repo.repo} 的 Git 状态`}>
      <div className={spread + ' flex-wrap gap-2'}>
        <div>
          <h3 className="font-semibold">
            <code>{repo.repo}</code>
          </h3>
          <p className={muted}>
            基准 {repo.base?.ref ?? '—'}
            {repo.base?.sha ? ` @${shortSha(repo.base.sha)}` : ''}
            {repo.source ? ` · 来源 ${repo.source}` : ''}
          </p>
        </div>
        <div className={row + ' gap-2'}>
          {repo.publications.length > 0 ? (
            repo.publications.map((publication, index) => {
              const label = publication.pr
                ? `#${publication.pr}`
                : publication.title || '发布记录';
              const status = publication.status || (publication.draft ? 'draft' : 'open');
              return publication.url ? (
                <a
                  key={index}
                  href={publication.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary underline"
                >
                  <GitPullRequest className="size-3.5" />
                  {label}
                  {publication.provider ? ` · ${publication.provider}` : ''}
                  {` · ${status}`}
                </a>
              ) : (
                <Badge key={index} variant="outline">
                  PR {label} · {status}
                </Badge>
              );
            })
          ) : (
            <Badge variant="outline">暂无 PR / 发布记录</Badge>
          )}
          {canOperate && (
            <Button size="sm" variant="outline" onClick={onPrepare}>
              准备分支
            </Button>
          )}
        </div>
      </div>
      {repo.executions.length ? (
        <div className="space-y-3">
          {repo.executions.map((execution) => (
            <ExecutionCard
              key={execution.executionId}
              execution={execution}
              canOperate={canOperate}
              onDiff={() => onDiff(execution)}
              onCommit={() => onCommit(execution)}
            />
          ))}
        </div>
      ) : (
        <p className={muted}>该仓库尚未为执行准备分支。</p>
      )}
    </section>
  );
}

export function GitPanel({ taskId, teamId, assignedTo, requester, canOperate, onClose }: Props) {
  const queryClient = useQueryClient();
  const level = useAgentTeamsStore((s) => s.userLevel);
  const sessionUser = useAgentTeamsStore((s) => s.sessionUser);
  const matrixUser = useMatrixStore((s) => s.userId);
  const admin = level >= 3;
  const owners = [assignedTo, requester].filter(Boolean) as string[];
  const owner = owners.some(
    (name) =>
      (!!sessionUser && (name === sessionUser || name.includes(sessionUser))) ||
      (!!matrixUser &&
        (name === matrixUser ||
          name.split(':')[0].replace(/^@/, '') === matrixUser.split(':')[0].replace(/^@/, ''))),
  );
  const allowed = canOperate ?? (admin || owner);
  const queryKey = ['agentteams-enterprise', 'git-status', taskId, teamId ?? ''];
  const status = useQuery({
    queryKey,
    queryFn: ({ signal }) => getGitStatus(taskId, teamId, signal),
    retry: false,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
  const [selected, setSelected] = useState<{ repo: string; executionId: string }>();
  const [commitTarget, setCommitTarget] = useState<{ repo: string; execution: GitExecution }>();
  const [prepareTarget, setPrepareTarget] = useState<{ repo?: string }>();
  const diff = useQuery({
    queryKey: ['agentteams-enterprise', 'git-diff', taskId, teamId ?? '', selected?.repo, selected?.executionId],
    queryFn: ({ signal }) =>
      getGitDiff(taskId, { repo: selected?.repo, executionId: selected?.executionId }, teamId, signal),
    enabled: !!selected,
    retry: false,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
  const repositories = status.data?.repositories ?? [];

  const reload = async () => {
    await queryClient.invalidateQueries({
      predicate: (query) =>
        Array.isArray(query.queryKey) &&
        query.queryKey[0] === 'agentteams-enterprise' &&
        typeof query.queryKey[1] === 'string' &&
        query.queryKey[1].startsWith('git-'),
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-auto bg-card text-sm" aria-label="Git 面板">
      <div className={spread + ' border-b border-border px-4 py-2.5'}>
        <div className={row + ' gap-2'}>
          <h2 className="font-semibold">Git 面板</h2>
          <Badge variant="outline">{allowed ? '可提交' : '只读'}</Badge>
          {!admin && !allowed && <span className={muted}>仅管理员或任务归属人可提交</span>}
          <span className={muted}>操作由控制面鉴权并写入审计</span>
        </div>
        <div className={row + ' gap-2'}>
          {allowed && (
            <Button size="sm" variant="outline" onClick={() => setPrepareTarget({})}>
              准备分支
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
          >
            <RefreshCw className={status.isFetching ? 'animate-spin' : ''} />
            刷新
          </Button>
          {onClose && (
            <Button size="sm" variant="ghost" onClick={onClose}>
              关闭
            </Button>
          )}
        </div>
      </div>

      <div className="space-y-4 p-4">
        {status.isLoading && (
          <p role="status" className={row + ' text-muted-foreground'}>
            <LoaderCircle className="size-4 animate-spin" />
            正在加载 Git 状态…
          </p>
        )}
        {status.error && (
          <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-destructive">
            {status.error instanceof GitApiError && status.error.refusal
              ? `${status.error.message}（${status.error.refusal.dimension ?? '额度'}）`
              : errorText(status.error)}
          </p>
        )}
        {!status.isLoading && !status.error && repositories.length === 0 && (
          <div className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">
            <Check className="mx-auto mb-2 size-5" />
            <p>尚未通过控制面准备分支（权威 development 记录为空）。</p>
            <p className="mt-1 text-xs">旧版分支快照仍可在「文件变更」中查看；prepare 后这里会显示每个 execution 的分支、提交与 PR。</p>
          </div>
        )}
        {repositories.map((repo) => (
          <RepoCard
            key={repo.repo}
            repo={repo}
            canOperate={allowed}
            onDiff={(execution) => setSelected({ repo: repo.repo, executionId: execution.executionId })}
            onCommit={(execution) => setCommitTarget({ repo: repo.repo, execution })}
            onPrepare={() => setPrepareTarget({ repo: repo.repo })}
          />
        ))}

        {selected && (
          <section className={panel + ' space-y-3 p-4'} aria-label="Execution diff">
            <div className={spread}>
              <h3 className="font-semibold">
                Diff · <code>{selected.repo}</code> · <code>{selected.executionId}</code>
              </h3>
              <Button size="sm" variant="ghost" onClick={() => setSelected(undefined)}>
                关闭 diff
              </Button>
            </div>
            {diff.isLoading ? (
              <p role="status" className={muted}>正在加载 diff…</p>
            ) : diff.error ? (
              <p role="alert" className="text-destructive">{errorText(diff.error)}</p>
            ) : (
              <>
                {diff.data?.files?.length ? (
                  <p className={muted}>
                    {diff.data.files.length} 个文件：
                    {diff.data.files
                      .slice(0, 8)
                      .map((file) => file.path ?? '未命名')
                      .join('、')}
                  </p>
                ) : null}
                <DiffViewer diff={diff.data?.diff ?? ''} truncated={diff.data?.truncated} />
              </>
            )}
          </section>
        )}
      </div>

      {commitTarget && (
        <CommitDialog
          taskId={taskId}
          teamId={teamId}
          target={commitTarget}
          onClose={() => setCommitTarget(undefined)}
          onDone={async () => {
            setCommitTarget(undefined);
            toast.success('已提交并记录到权威 development 文档');
            await reload();
          }}
        />
      )}
      {prepareTarget && (
        <PrepareDialog
          taskId={taskId}
          teamId={teamId}
          repo={prepareTarget.repo}
          defaultExecutionId={taskId}
          onClose={() => setPrepareTarget(undefined)}
          onDone={async () => {
            setPrepareTarget(undefined);
            await reload();
          }}
        />
      )}
    </div>
  );
}

export default GitPanel;
