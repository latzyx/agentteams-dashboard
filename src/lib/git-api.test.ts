import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  normalizeGitDiff,
  normalizeGitStatus,
  normalizeRepositoryList,
  parseListInput,
  validateRepositoryInput,
} from './git-api';

describe('git API normalization', () => {
  it('normalizes repository CRD-style and flat repository records', () => {
    const list = normalizeRepositoryList({
      repositories: [
        {
          metadata: { name: 'acme-web', resourceVersion: '42' },
          spec: {
            source: { kind: 'remote', url: 'https://git.example.com/acme/web.git' },
            defaultBranch: 'main',
            authRef: { kind: 'secret', name: 'git-acme-web' },
            allowedTeams: ['alpha'],
            protectedBranches: ['main', 'release/*'],
            worktreeMode: true,
            sync: { mirror: true, lfs: false },
            limits: { maxMirrorBytes: 2048 },
          },
          status: { reachable: true, defaultBranchHead: 'abc123', mirrorBytes: 1024, lastFetchAt: '2026-12-31T00:00:00Z' },
        },
        {
          name: 'local-repo',
          source: { kind: 'local-path', path: 'E:/work/local-repo' },
          default_branch: 'develop',
          allowed_teams: 'not-an-array',
        },
      ],
    });
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({
      name: 'acme-web',
      revision: '42',
      defaultBranch: 'main',
      authRef: { kind: 'secret', name: 'git-acme-web' },
      allowedTeams: ['alpha'],
      protectedBranches: ['main', 'release/*'],
      worktreeMode: true,
      status: { reachable: true, defaultBranchHead: 'abc123', mirrorBytes: 1024 },
    });
    expect(list[1]).toMatchObject({
      name: 'local-repo',
      source: { kind: 'local-path', path: 'E:/work/local-repo' },
      defaultBranch: 'develop',
      allowedTeams: [],
      protectedBranches: [],
      worktreeMode: true,
    });
  });

  it('normalizes v2 development documents with executions, commits and publications', () => {
    const status = normalizeGitStatus({
      version: 2,
      taskId: 'task-1',
      repositories: [
        {
          repo: 'acme/web',
          source: 'remote',
          base: { ref: 'main', sha: 'a'.repeat(40) },
          executions: [
            {
              executionId: 'task-1-e1',
              worker: 'coder',
              branch: 'agentteams/alpha/task-1/e1',
              baseSha: 'a'.repeat(40),
              headSha: 'b'.repeat(40),
              state: 'committed',
              dirty: true,
              commits: [{ sha: 'b'.repeat(40), message: 'feat: add page', author: 'coder', at: '2026-12-31T00:00:00Z' }],
            },
          ],
          publications: [
            { provider: 'github', pr: 42, url: 'https://github.com/acme/web/pull/42', draft: true, status: 'open' },
          ],
        },
      ],
    });
    expect(status.taskId).toBe('task-1');
    expect(status.version).toBe(2);
    expect(status.repositories[0].executions[0]).toMatchObject({
      executionId: 'task-1-e1',
      branch: 'agentteams/alpha/task-1/e1',
      state: 'committed',
      dirty: true,
    });
    expect(status.repositories[0].executions[0].commits[0].message).toBe('feat: add page');
    expect(status.repositories[0].publications[0]).toMatchObject({ pr: 42, draft: true, status: 'open' });
  });

  it('merges live worktree observations into executions', () => {
    const status = normalizeGitStatus({
      taskId: 'task-1',
      version: 2,
      repositories: [
        {
          repo: 'acme/web',
          executions: [{ executionId: 'task-1', branch: 'agentteams/alpha/task-1/task-1', state: 'prepared', dirty: false }],
          publications: [],
        },
      ],
      live: [
        {
          repo: 'acme/web',
          executionId: 'task-1',
          worktree: '/worktrees/task-1/task-1/acme-web',
          observation: {
            branch: 'agentteams/alpha/task-1/task-1',
            headSha: 'c'.repeat(40),
            dirty: true,
            commits: [{ sha: 'c'.repeat(40), message: 'live commit', author: 'AgentTeams Worker' }],
          },
        },
      ],
    });
    expect(status.repositories[0].executions[0]).toMatchObject({
      dirty: true,
      headSha: 'c'.repeat(40),
      worktreePath: '/worktrees/task-1/task-1/acme-web',
      commits: [{ sha: 'c'.repeat(40), message: 'live commit' }],
    });
  });

  it('normalizes flat execution arrays and diff shapes', () => {
    const status = normalizeGitStatus({
      repo: 'acme/api',
      executions: [{ execution_id: 'e1', branch: 'agentteams/alpha/t/e1', state: 'working' }],
    });
    expect(status.repositories[0].repo).toBe('acme/api');
    expect(status.repositories[0].executions[0].executionId).toBe('e1');

    expect(normalizeGitDiff('diff --git a/a b/a')).toEqual({ diff: 'diff --git a/a b/a' });
    expect(
      normalizeGitDiff({
        repo: 'acme/api',
        executionId: 'e1',
        diff: 'diff --git a/a b/a',
        truncated: true,
        files: [{ path: 'a', additions: 1, deletions: 0 }],
      }),
    ).toMatchObject({ repo: 'acme/api', executionId: 'e1', truncated: true, files: [{ path: 'a' }] });
  });

  it('validates repository input for each source kind', () => {
    const base = {
      name: 'acme-web',
      defaultBranch: 'main',
      allowedTeams: [],
      protectedBranches: ['main'],
      worktreeMode: true,
      sync: { mirror: true, lfs: false },
    };
    expect(validateRepositoryInput({ ...base, source: { kind: 'remote', url: 'https://git.example.com/acme/web.git' } })).toBeNull();
    expect(validateRepositoryInput({ ...base, name: 'Bad Name', source: { kind: 'remote', url: 'https://x/y.git' } })).toContain('仓库名称');
    expect(validateRepositoryInput({ ...base, source: { kind: 'remote', url: 'javascript:alert(1)' } })).toContain('远端 Git 地址');
    expect(validateRepositoryInput({ ...base, source: { kind: 'local-path', path: 'E:/work/repo' } })).toBeNull();
    expect(validateRepositoryInput({ ...base, source: { kind: 'local-path', path: '../escape' } })).toContain('..');
    expect(validateRepositoryInput({ ...base, source: { kind: 'local-path', path: 'relative/repo' } })).toContain('绝对路径');
    expect(validateRepositoryInput({ ...base, source: { kind: 'remote', url: 'https://user:pass@git.example.com/a/b.git' } })).toContain('authRef');
    expect(validateRepositoryInput({ ...base, source: { kind: 'local-import', bundle: '' } })).toContain('导入包');
    expect(validateRepositoryInput({ ...base, source: { kind: 'local-import', bundle: 'repo.bundle' } })).toContain('绝对路径');
    expect(validateRepositoryInput({ ...base, source: { kind: 'local-import', path: '/tmp/repo.bundle' } })).toBeNull();
    expect(validateRepositoryInput({ ...base, worktreeMode: false, source: { kind: 'remote', url: 'https://x/y.git' } })).toContain('worktreeMode');
    expect(validateRepositoryInput({ ...base, sync: { mirror: true, lfs: true }, source: { kind: 'remote', url: 'https://x/y.git' } })).toContain('LFS');
  });

  it('parses list inputs and formats bytes', () => {
    expect(parseListInput('alpha, beta\n gamma，alpha')).toEqual(['alpha', 'beta', 'gamma']);
    expect(formatBytes(1024)).toBe('1.0 KiB');
    expect(formatBytes(1024 ** 2 * 2)).toBe('2.00 MiB');
    expect(formatBytes(undefined)).toBe('—');
  });
});
