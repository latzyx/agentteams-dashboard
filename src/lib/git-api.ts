import { apiUrl } from '@/lib/api-base';
import { parseQuotaRefusal, type QuotaRefusal } from '@/lib/quota-api';

export const GIT_BASE = '/api/agentteams/enterprise/';

export type RepositorySourceKind = 'remote' | 'local-path' | 'local-import' | 'internal-bare' | string;

export interface RepositorySource {
  kind: RepositorySourceKind;
  url?: string;
  path?: string;
  bundle?: string;
}

export interface RepositoryAuthRef {
  kind: string;
  name: string;
}

export interface RepositoryStatus {
  reachable?: boolean;
  defaultBranchHead?: string;
  lastFetchAt?: string;
  mirrorBytes?: number;
  message?: string;
  conditions?: Array<{ type?: string; status?: string; message?: string; reason?: string }>;
}

export interface RepositoryRecord {
  name: string;
  source: RepositorySource;
  defaultBranch: string;
  authRef?: RepositoryAuthRef;
  allowedTeams: string[];
  protectedBranches: string[];
  worktreeMode: boolean;
  sync?: { mirror?: boolean; lfs?: boolean };
  limits?: { maxMirrorBytes?: number; maxRepoBytes?: number; maxDiffBytes?: number };
  status?: RepositoryStatus;
  revision?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RepositoryInput {
  name: string;
  source: RepositorySource;
  defaultBranch: string;
  authRef?: RepositoryAuthRef;
  allowedTeams: string[];
  protectedBranches: string[];
  worktreeMode: boolean;
  sync: { mirror: boolean; lfs: boolean };
  limits?: { maxMirrorBytes?: number; maxRepoBytes?: number; maxDiffBytes?: number };
}

export interface GitCommit {
  sha: string;
  message: string;
  author?: string;
  at?: string;
}

export interface GitExecution {
  executionId: string;
  liveError?: string;
  worker?: string;
  branch: string;
  baseSha?: string;
  headSha?: string;
  state: string;
  commits: GitCommit[];
  dirty: boolean;
  updatedAt?: string;
  worktreePath?: string;
}

export interface GitPublication {
  provider?: string;
  pr?: number;
  url?: string;
  draft?: boolean;
  status?: string;
  title?: string;
  updatedAt?: string;
}

export interface GitRepositoryStatus {
  repo: string;
  source?: string;
  base?: { ref?: string; sha?: string };
  executions: GitExecution[];
  publications: GitPublication[];
}

export interface GitStatusResponse {
  taskId?: string;
  version?: number;
  repositories: GitRepositoryStatus[];
  raw?: unknown;
}

export interface GitDiffResult {
  repo?: string;
  executionId?: string;
  diff: string;
  truncated?: boolean;
  files?: Array<{ path?: string; additions?: number; deletions?: number; status?: string }>;
}

export class GitApiError extends Error {
  readonly status: number;
  readonly refusal?: QuotaRefusal;
  readonly payload?: unknown;

  constructor(message: string, status: number, refusal?: QuotaRefusal, payload?: unknown) {
    super(message);
    this.name = 'GitApiError';
    this.status = status;
    this.refusal = refusal;
    this.payload = payload;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function bool(...values: unknown[]): boolean | undefined {
  for (const value of values) {
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
  }
  return undefined;
}

function numberValue(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return undefined;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && !!item.trim()).map((item) => item.trim());
}

export function normalizeRepository(raw: unknown): RepositoryRecord | null {
  if (!record(raw)) return null;
  const spec = record(raw.spec) ? raw.spec : raw;
  const name = text(spec.name, raw.name, record(raw.metadata) ? raw.metadata.name : undefined);
  if (!name) return null;
  const rawSource = record(spec.source) ? spec.source : {};
  const kind = text(rawSource.kind, rawSource.type, spec.sourceKind, spec.source_kind, spec.kind) ?? 'remote';
  const source: RepositorySource = {
    kind,
    url: text(rawSource.url, spec.url),
    path: text(rawSource.path, spec.path),
    bundle: kind === 'local-import' ? text(rawSource.bundle, rawSource.bundlePath, rawSource.path) : text(rawSource.bundle, rawSource.bundlePath),
  };
  const rawAuth = record(spec.authRef) ? spec.authRef : record(spec.auth_ref) ? spec.auth_ref : undefined;
  const authRef = rawAuth
    ? { kind: text(rawAuth.kind) ?? 'credential', name: text(rawAuth.name) ?? '' }
    : text(spec.authRefName, spec.credentialRef)
      ? { kind: 'credential', name: text(spec.authRefName, spec.credentialRef)! }
      : undefined;
  const rawSync = record(spec.sync) ? spec.sync : {};
  const rawLimits = record(spec.limits) ? spec.limits : {};
  const rawStatus = record(raw.status) ? raw.status : record(spec.status) ? spec.status : {};
  const conditions = Array.isArray(rawStatus.conditions)
    ? rawStatus.conditions.filter(record).map((item) => ({
        type: text(item.type),
        status: text(item.status),
        message: text(item.message),
        reason: text(item.reason),
      }))
    : [];
  return {
    name,
    source,
    defaultBranch: text(spec.defaultBranch, spec.default_branch) ?? 'main',
    authRef: authRef && authRef.name ? authRef : undefined,
    allowedTeams: stringList(spec.allowedTeams ?? spec.allowed_teams),
    protectedBranches: stringList(spec.protectedBranches ?? spec.protected_branches),
    worktreeMode: bool(spec.worktreeMode, spec.worktree_mode) ?? true,
    sync: {
      mirror: bool(rawSync.mirror) ?? true,
      lfs: bool(rawSync.lfs) ?? false,
    },
    limits: {
      maxMirrorBytes: numberValue(rawLimits.maxMirrorBytes, rawLimits.max_mirror_bytes),
      maxRepoBytes: numberValue(rawLimits.maxRepoBytes, rawLimits.max_repo_bytes),
      maxDiffBytes: numberValue(rawLimits.maxDiffBytes, rawLimits.max_diff_bytes),
    },
    status: {
      reachable: bool(rawStatus.reachable),
      defaultBranchHead: text(rawStatus.defaultBranchHead, rawStatus.default_branch_head),
      lastFetchAt: text(rawStatus.lastFetchAt, rawStatus.last_fetch_at),
      mirrorBytes: numberValue(rawStatus.mirrorBytes, rawStatus.mirror_bytes),
      message: text(rawStatus.message),
      conditions,
    },
    revision: text(raw.revision, record(raw.metadata) ? raw.metadata.resourceVersion : undefined, spec.revision),
    createdAt: text(record(raw.metadata) ? raw.metadata.creationTimestamp : undefined, raw.createdAt, raw.created_at),
    updatedAt: text(raw.updatedAt, raw.updated_at),
  };
}

export function normalizeRepositoryList(raw: unknown): RepositoryRecord[] {
  const candidates = Array.isArray(raw)
    ? raw
    : record(raw)
      ? (raw.repositories ?? raw.repos ?? raw.items ?? raw.data ?? raw.records)
      : undefined;
  if (Array.isArray(candidates)) {
    return candidates.map(normalizeRepository).filter((item): item is RepositoryRecord => !!item);
  }
  if (record(raw)) {
    const single = normalizeRepository(raw);
    return single ? [single] : [];
  }
  return [];
}

function normalizeCommit(raw: unknown): GitCommit | null {
  if (!record(raw)) return null;
  const sha = text(raw.sha, raw.hash, raw.commit, raw.id);
  if (!sha) return null;
  return {
    sha,
    message: text(raw.message, raw.subject, raw.title) ?? '',
    author: text(raw.author, raw.authorName, raw.author_name, raw.committer),
    at: text(raw.at, raw.date, raw.timestamp, raw.createdAt, raw.created_at),
  };
}

function normalizeExecution(raw: unknown, fallback?: { branch?: string; worker?: string }): GitExecution | null {
  if (!record(raw)) return null;
  const executionId = text(raw.executionId, raw.execution_id, raw.id, raw.execId, raw.exec_id);
  if (!executionId) return null;
  const commits = Array.isArray(raw.commits)
    ? raw.commits.map(normalizeCommit).filter((item): item is GitCommit => !!item)
    : [];
  return {
    executionId,
    worker: text(raw.worker, raw.agent, raw.assignee, fallback?.worker),
    branch: text(raw.branch, raw.branchName, raw.branch_name, fallback?.branch) ?? '',
    baseSha: text(raw.baseSha, raw.base_sha, raw.base),
    headSha: text(raw.headSha, raw.head_sha, raw.head, raw.commit),
    state: text(raw.state, raw.status) ?? 'working',
    commits,
    dirty: bool(raw.dirty, raw.hasUncommitted) ?? false,
    updatedAt: text(raw.updatedAt, raw.updated_at),
    worktreePath: text(raw.worktreePath, raw.worktree_path, raw.worktree),
  };
}

function normalizePublication(raw: unknown): GitPublication | null {
  if (!record(raw)) return null;
  const pr = numberValue(raw.pr, raw.number, raw.prNumber, raw.pr_number, raw.id);
  return {
    provider: text(raw.provider, raw.kind),
    pr,
    url: text(raw.url, raw.htmlUrl, raw.html_url),
    draft: bool(raw.draft),
    status: text(raw.status, raw.state),
    title: text(raw.title, raw.name),
    updatedAt: text(raw.updatedAt, raw.updated_at),
  };
}

function normalizeGitRepository(raw: unknown): GitRepositoryStatus | null {
  if (!record(raw)) return null;
  const repo = text(raw.repo, raw.name, raw.repository, raw.repoName, raw.repo_name);
  if (!repo) return null;
  const rawBase = record(raw.base) ? raw.base : undefined;
  const executions = (Array.isArray(raw.executions) ? raw.executions : [])
    .map((item) => normalizeExecution(item))
    .filter((item): item is GitExecution => !!item);
  const publications = (Array.isArray(raw.publications) ? raw.publications : Array.isArray(raw.prs) ? raw.prs : [])
    .map(normalizePublication)
    .filter((item): item is GitPublication => !!item);
  return {
    repo,
    source: text(raw.source),
    base: rawBase ? { ref: text(rawBase.ref, rawBase.branch), sha: text(rawBase.sha, rawBase.commit) } : undefined,
    executions,
    publications,
  };
}

/** Normalize the authoritative v2 development document (or a status wrapper). */
export function normalizeGitStatus(raw: unknown): GitStatusResponse {
  if (!record(raw)) return { repositories: [] };
  const container = record(raw.status) ? raw.status : raw;
  const taskId = text(container.taskId, container.task_id, raw.taskId, raw.task_id);
  const version = numberValue(container.version, raw.version);
  const rawRepos = Array.isArray(container.repositories)
    ? container.repositories
    : Array.isArray(container.repos)
      ? container.repos
      : Array.isArray(raw.repositories)
        ? raw.repositories
        : undefined;
  let repositories = (rawRepos ?? [])
    .map(normalizeGitRepository)
    .filter((item): item is GitRepositoryStatus => !!item);
  // Merge live worktree observations (dirty/commits/head) into executions.
  const live = Array.isArray(container.live) ? container.live : [];
  for (const item of live) {
    if (!record(item)) continue;
    const repoName = text(item.repo);
    const executionId = text(item.executionId, item.execution_id);
    if (!repoName || !executionId) continue;
    const repo = repositories.find((entry) => entry.repo === repoName);
    const execution = repo?.executions.find((entry) => entry.executionId === executionId);
    if (!execution) continue;
    const worktree = text(item.worktree, item.worktreePath);
    if (worktree) execution.worktreePath = worktree;
    const error = text(item.error);
    if (error) execution.liveError = error;
    const observation = record(item.observation) ? item.observation : undefined;
    if (!observation) continue;
    const dirty = bool(observation.dirty);
    if (dirty !== undefined) execution.dirty = dirty;
    const head = text(observation.headSha, observation.head_sha, observation.head);
    if (head) execution.headSha = head;
    if (Array.isArray(observation.commits) && observation.commits.length) {
      const commits = observation.commits.map(normalizeCommit).filter((entry): entry is GitCommit => !!entry);
      if (commits.length) execution.commits = commits;
    }
  }
  // Flat executions array (single-response status).
  const flatExecutions = Array.isArray(container.executions) ? container.executions : [];
  if (flatExecutions.length) {
    const repoName = text(container.repo, container.repository) ?? 'repository';
    const existing = repositories.find((item) => item.repo === repoName);
    const executions = flatExecutions
      .map((item) => normalizeExecution(item))
      .filter((item): item is GitExecution => !!item);
    if (existing) existing.executions.push(...executions);
    else {
      repositories = [
        ...repositories,
        {
          repo: repoName,
          executions,
          publications: (Array.isArray(container.publications) ? container.publications : [])
            .map(normalizePublication)
            .filter((item): item is GitPublication => !!item),
        },
      ];
    }
  }
  return { taskId, version, repositories, raw };
}

export function normalizeGitDiff(raw: unknown, fallback: { repo?: string; executionId?: string } = {}): GitDiffResult {
  if (typeof raw === 'string') return { ...fallback, diff: raw };
  if (!record(raw)) return { ...fallback, diff: '' };
  const inner = record(raw.diff) ? raw.diff : raw;
  const diff = text(inner.patch, inner.diff, inner.unifiedDiff, inner.unified_diff) ?? '';
  const files = Array.isArray(raw.files)
    ? raw.files.filter(record).map((item) => ({
        path: text(item.path, item.name),
        additions: numberValue(item.additions, item.added),
        deletions: numberValue(item.deletions, item.deleted),
        status: text(item.status),
      }))
    : undefined;
  return {
    repo: text(raw.repo, raw.repository, fallback.repo),
    executionId: text(raw.executionId, raw.execution_id, fallback.executionId),
    diff,
    truncated: bool(raw.truncated, raw.clipped),
    files,
  };
}

function repoPath(name: string) {
  return 'repositories/' + encodeURIComponent(name);
}

function repositorySpec(input: RepositoryInput) {
  const source =
    input.source.kind === 'remote'
      ? { kind: 'remote', url: (input.source.url ?? '').trim() }
      : input.source.kind === 'local-import'
        ? { kind: 'local-import', path: (input.source.path ?? input.source.bundle ?? '').trim() }
        : { kind: input.source.kind, path: (input.source.path ?? '').trim() };
  const limits: Record<string, number> = {};
  if (input.limits?.maxMirrorBytes !== undefined) limits.maxMirrorBytes = input.limits.maxMirrorBytes;
  if (input.limits?.maxRepoBytes !== undefined) limits.maxRepoBytes = input.limits.maxRepoBytes;
  if (input.limits?.maxDiffBytes !== undefined) limits.maxDiffBytes = input.limits.maxDiffBytes;
  return {
    source,
    defaultBranch: input.defaultBranch.trim(),
    ...(input.authRef?.name ? { authRef: { kind: input.authRef.kind || 'credential', name: input.authRef.name } } : {}),
    allowedTeams: input.allowedTeams,
    protectedBranches: input.protectedBranches,
    worktreeMode: true,
    sync: { mirror: input.sync.mirror, lfs: input.sync.lfs },
    ...(Object.keys(limits).length ? { limits } : {}),
  };
}

function taskGitPath(taskId: string, action: string, team?: string) {
  const query = team ? `?team=${encodeURIComponent(team)}` : '';
  return `tasks/${encodeURIComponent(taskId)}/git/${action}${query}`;
}

async function requestGit<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; rawText?: boolean } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  let response: Response;
  try {
    response = await fetch(apiUrl(GIT_BASE + path), {
      method,
      cache: 'no-store',
      signal: init.signal,
      headers: { 'X-AgentTeams-Dashboard': '1', 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new GitApiError('网络连接失败，请稍后重试', 0);
  }
  if (!response.ok) {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    const refusal = parseQuotaRefusal(payload);
    const body = record(payload) ? payload : undefined;
    const message =
      refusal?.message ??
      text(body?.message, body?.error, body?.detail) ??
      (response.status === 404 ? '任务或仓库尚未接入控制面 Git 服务' : `请求失败（HTTP ${response.status}）`);
    throw new GitApiError(message, response.status, refusal, payload);
  }
  if (response.status === 204) return undefined as T;
  if (init.rawText) return (await response.text()) as T;
  try {
    return (await response.json()) as T;
  } catch {
    return undefined as T;
  }
}

export interface RepositoryListResult {
  repositories: RepositoryRecord[];
  unsupported: boolean;
}

export async function listRepositories(signal?: AbortSignal): Promise<RepositoryListResult> {
  try {
    const payload = await requestGit<unknown>('repositories', { signal });
    return { repositories: normalizeRepositoryList(payload), unsupported: false };
  } catch (error) {
    if (error instanceof GitApiError && (error.status === 404 || error.status === 405)) {
      return { repositories: [], unsupported: true };
    }
    throw error;
  }
}

export async function createRepository(input: RepositoryInput): Promise<RepositoryRecord | null> {
  const payload = await requestGit<unknown>('repositories', { method: 'POST', body: { name: input.name, spec: repositorySpec(input) } });
  return normalizeRepository(payload) ?? { ...input, sync: input.sync };
}

export async function updateRepository(name: string, input: RepositoryInput): Promise<RepositoryRecord | null> {
  const payload = await requestGit<unknown>(repoPath(name), { method: 'PUT', body: { spec: repositorySpec(input) } });
  return normalizeRepository(payload) ?? { ...input, sync: input.sync, name };
}

export async function deleteRepository(name: string): Promise<void> {
  await requestGit<void>(repoPath(name), { method: 'DELETE' });
}

export async function prepareGit(taskId: string, body: { repo: string; executionId: string; baseRef?: string }, team?: string): Promise<unknown> {
  return requestGit<unknown>(taskGitPath(taskId, 'prepare', team), { method: 'POST', body });
}

export async function getGitStatus(taskId: string, team?: string, signal?: AbortSignal): Promise<GitStatusResponse> {
  try {
    const payload = await requestGit<unknown>(taskGitPath(taskId, 'status', team), { signal });
    return normalizeGitStatus(payload);
  } catch (error) {
    if (error instanceof GitApiError && (error.status === 404 || error.status === 405)) {
      return { repositories: [] };
    }
    throw error;
  }
}

export async function getGitDiff(
  taskId: string,
  params: { repo?: string; executionId?: string } = {},
  team?: string,
  signal?: AbortSignal,
): Promise<GitDiffResult> {
  const query = new URLSearchParams();
  if (params.repo) query.set('repo', params.repo);
  if (params.executionId) query.set('executionId', params.executionId);
  if (team) query.set('team', team);
  const suffix = query.size ? '?' + query.toString() : '';
  const path = `tasks/${encodeURIComponent(taskId)}/git/diff${suffix}`;
  const body = await requestGit<string>(path, { signal, rawText: true });
  let payload: unknown = body;
  if (typeof body === 'string' && body.trim().startsWith('{')) {
    try {
      payload = JSON.parse(body);
    } catch {
      payload = body;
    }
  }
  return normalizeGitDiff(payload, params);
}

export async function commitGit(
  taskId: string,
  body: { repo: string; executionId: string; message: string; paths?: string[] },
  team?: string,
): Promise<unknown> {
  return requestGit<unknown>(taskGitPath(taskId, 'commit', team), { method: 'POST', body });
}

export function repositoryLocation(repo: Pick<RepositoryRecord, 'source'>): string {
  if (repo.source.kind === 'remote') return repo.source.url || '未填写远端地址';
  if (repo.source.kind === 'local-path') return repo.source.path || '未填写本机路径';
  if (repo.source.kind === 'local-import') return repo.source.bundle || repo.source.path || '通过本地导入';
  return repo.source.path || repo.source.url || '内部仓库';
}

export const SOURCE_KIND_LABELS: Record<string, string> = {
  remote: '远程仓库',
  'local-path': '本机路径',
  'local-import': '本地导入',
  'internal-bare': '内部 Bare',
};

export function sourceKindLabel(kind: string) {
  return SOURCE_KIND_LABELS[kind] ?? kind;
}

const GIT_STATE_LABELS: Record<string, string> = {
  prepared: '已准备',
  working: '开发中',
  committed: '已提交',
  review: '待验收',
  merged: '已合并',
  published: '已发布',
  rolled_back: '已回滚',
  conflict: '存在冲突',
};

export function gitStateLabel(state: string) {
  return GIT_STATE_LABELS[state] ?? state;
}

function absolutePath(value: string) {
  return /^(\/|[A-Za-z]:[\\/])/.test(value);
}

export function validateRepositoryInput(input: RepositoryInput): string | null {
  if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(input.name)) {
    return '仓库名称只能包含小写字母、数字、点、下划线和连字符，长度不超过 63 位';
  }
  if (!input.defaultBranch.trim()) return '请填写默认分支';
  if (input.source.kind === 'remote') {
    const url = input.source.url ?? '';
    if (!/^(https?|ssh|git):\/\/\S+$|^[\w.-]+@[\w.-]+:\S+$/.test(url)) {
      return '请填写有效的远端 Git 地址（https://、ssh://、git:// 或 git@host:path）';
    }
    if (/^[a-z]+:\/\/[^/]*@/i.test(url) || /^(https?|ssh|git):\/\/[^/]*:[^/]*@/i.test(url)) {
      return '远端地址不能内联用户名或凭据，请改用 authRef 引用';
    }
  } else if (input.source.kind === 'local-path') {
    const path = (input.source.path ?? '').trim();
    if (!path) return '请填写本机仓库路径';
    if (/(^|[\\/])\.\.([\\/]|$)/.test(path)) return '本机路径不能包含 ..';
    if (!absolutePath(path)) return '本机仓库路径必须是绝对路径';
  } else if (input.source.kind === 'local-import') {
    const path = (input.source.path ?? input.source.bundle ?? '').trim();
    if (!path) return '请填写导入包路径（bundle 文件绝对路径）';
    if (!absolutePath(path)) return '导入路径必须是绝对路径';
    if (/(^|[\\/])\.\.([\\/]|$)/.test(path)) return '导入路径不能包含 ..';
  }
  if (input.worktreeMode === false) return 'P0 仅支持 worktreeMode=true';
  if (input.sync.lfs) return 'P0 不支持 Git LFS';
  if (input.limits?.maxMirrorBytes !== undefined && input.limits.maxMirrorBytes < 0) return '镜像大小上限不能为负';
  if (input.limits?.maxRepoBytes !== undefined && input.limits.maxRepoBytes < 0) return '仓库大小上限不能为负';
  return null;
}

export function parseListInput(value: string): string[] {
  return [...new Set(value.split(/[,，\n]/).map((item) => item.trim()).filter(Boolean))];
}

export function formatBytes(value?: number): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value >= 1024 ** 4) return (value / 1024 ** 4).toFixed(2) + ' TiB';
  if (value >= 1024 ** 3) return (value / 1024 ** 3).toFixed(2) + ' GiB';
  if (value >= 1024 ** 2) return (value / 1024 ** 2).toFixed(2) + ' MiB';
  if (value >= 1024) return (value / 1024).toFixed(1) + ' KiB';
  return value + ' B';
}
