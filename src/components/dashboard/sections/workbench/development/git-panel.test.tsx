import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { GitPanel } from './git-panel';

type Call = { url: string; method: string; body?: unknown };
function mockFetch(handler: (_call: Call) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, options: RequestInit = {}) => {
      const call: Call = {
        url: String(input),
        method: options.method ?? 'GET',
        body: options.body ? JSON.parse(String(options.body)) : undefined,
      };
      calls.push(call);
      return handler(call) ?? new Response(null, { status: 404 });
    }),
  );
  return calls;
}
function view(node: React.ReactNode) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}>{node}</QueryClientProvider>);
}

const status = {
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
          worktreePath: '/worktrees/task-1/e1',
          commits: [
            { sha: 'b'.repeat(40), message: 'feat: add page', author: 'coder', at: '2026-12-31T00:00:00Z' },
          ],
        },
      ],
      publications: [
        { provider: 'github', pr: 42, url: 'https://github.com/acme/web/pull/42', draft: true, status: 'open' },
      ],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows executions, commits, dirty state and PR status, and loads diff on demand', async () => {
  const calls = mockFetch(({ url }) => {
    if (url.includes('/git/status')) return Response.json(status);
    if (url.includes('/git/diff')) {
      return Response.json({
        repo: 'acme/web',
        executionId: 'task-1-e1',
        diff: 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-old\n+new',
        files: [{ path: 'a.ts', additions: 1, deletions: 1 }],
      });
    }
    return undefined;
  });
  view(<GitPanel taskId="task-1" teamId="alpha" canOperate />);
  expect(await screen.findByText('agentteams/alpha/task-1/e1')).toBeVisible();
  expect(screen.getByText('已提交')).toBeVisible();
  expect(screen.getByText('含未提交变更')).toBeVisible();
  expect(screen.getByText('feat: add page')).toBeVisible();
  expect(screen.getByText(/coder · execution/)).toBeVisible();
  expect(screen.getByText(/worktree \/worktrees\/task-1\/e1/)).toBeVisible();
  const link = screen.getByRole('link', { name: /#42 · github · open/ });
  expect(link).toHaveAttribute('href', 'https://github.com/acme/web/pull/42');
  expect(screen.getByText('操作由控制面鉴权并写入审计')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: '查看 diff' }));
  expect(await screen.findByRole('region', { name: 'Git 代码差异' })).toHaveTextContent('+new');
  expect(screen.getByText('-old')).toBeVisible();
  const diffCall = calls.find((call) => call.url.includes('/git/diff'));
  expect(diffCall?.url).toContain('repo=acme%2Fweb');
  expect(diffCall?.url).toContain('executionId=task-1-e1');
  expect(diffCall?.url).toContain('team=alpha');
});

it('commits through a confirmation card with path and audit hints', async () => {
  const calls = mockFetch(({ url, method }) => {
    if (method === 'GET' && url.includes('/git/status')) return Response.json(status);
    if (method === 'POST' && url.includes('/git/commit')) return Response.json({ ok: true });
    return undefined;
  });
  view(<GitPanel taskId="task-1" teamId="alpha" canOperate />);
  expect(await screen.findByText('agentteams/alpha/task-1/e1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '提交' }));
  expect(await screen.findByText('确认提交 · acme/web')).toBeVisible();
  expect(screen.getByText(/写入操作审计/)).toBeVisible();
  expect(
    screen.getByText((_, el) => el?.tagName === 'P' && !!el.textContent?.includes('.git/**')),
  ).toBeVisible();
  fireEvent.change(screen.getByLabelText('提交信息'), { target: { value: 'fix: update page' } });
  fireEvent.change(screen.getByLabelText('提交路径'), { target: { value: 'src/a.ts, README.md' } });
  fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      url: expect.stringContaining('/tasks/task-1/git/commit'),
      body: {
        repo: 'acme/web',
        executionId: 'task-1-e1',
        message: 'fix: update page',
        paths: ['src/a.ts', 'README.md'],
      },
    }),
  );
});

it('prepares a branch for an empty task and stays read-only without permission', async () => {
  const calls = mockFetch(({ url, method }) => {
    if (method === 'GET' && url.includes('/git/status')) return Response.json({ version: 2, taskId: 'task-1', repositories: [] });
    if (method === 'POST' && url.includes('/git/prepare')) {
      return Response.json({ branch: 'agentteams/alpha/task-1/e2', worktreePath: '/worktrees/task-1/e2' });
    }
    return undefined;
  });
  view(<GitPanel taskId="task-1" teamId="alpha" canOperate />);
  expect(await screen.findByText(/尚未通过控制面准备分支/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '准备分支' }));
  fireEvent.change(screen.getByLabelText('准备仓库'), { target: { value: 'acme/web' } });
  fireEvent.change(screen.getByLabelText('baseRef'), { target: { value: 'main' } });
  fireEvent.click(screen.getByRole('button', { name: '确认准备' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      url: expect.stringContaining('/tasks/task-1/git/prepare'),
      body: { repo: 'acme/web', executionId: 'task-1', baseRef: 'main' },
    }),
  );

  cleanup();
  mockFetch(({ url }) => {
    if (url.includes('/git/status')) return Response.json(status);
    return undefined;
  });
  view(<GitPanel taskId="task-1" teamId="alpha" canOperate={false} />);
  expect(await screen.findByText('agentteams/alpha/task-1/e1')).toBeVisible();
  expect(screen.getByText('只读')).toBeVisible();
  expect(screen.queryByRole('button', { name: '提交' })).toBeNull();
  expect(screen.queryByRole('button', { name: '准备分支' })).toBeNull();
  expect(screen.getByRole('button', { name: '查看 diff' })).toBeVisible();
});
