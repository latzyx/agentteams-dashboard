import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import Repositories from './repositories';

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
function view() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={cache}>
      <Repositories />
    </QueryClientProvider>,
  );
}

const repo = {
  name: 'acme-web',
  source: { kind: 'remote', url: 'https://git.example.com/acme/web.git' },
  defaultBranch: 'main',
  authRef: { kind: 'secret', name: 'git-acme-web' },
  allowedTeams: ['alpha'],
  protectedBranches: ['main', 'release/*'],
  worktreeMode: true,
  sync: { mirror: true, lfs: false },
  limits: { maxMirrorBytes: 10 * 1024 * 1024 },
  revision: 'rev-2',
  status: { reachable: true, defaultBranchHead: 'abcdef123456', mirrorBytes: 2 * 1024 * 1024, lastFetchAt: '2026-12-31T10:00:00Z' },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: true, userLevel: 3 });
});

it('lists repositories with source, reachability, credential ref and mirror usage', async () => {
  mockFetch(({ url, method }) => {
    if (method === 'GET' && url.includes('/repositories')) return Response.json({ repositories: [repo] });
    return undefined;
  });
  view();
  expect(await screen.findByText('acme-web')).toBeVisible();
  expect(screen.getByText(/远程仓库/)).toBeVisible();
  expect(screen.getByText('https://git.example.com/acme/web.git')).toBeVisible();
  expect(screen.getByText(/凭据引用：secret\/git-acme-web/)).toBeVisible();
  expect(screen.getByText('可达')).toBeVisible();
  expect(screen.getByText(/alpha/)).toBeVisible();
  expect(screen.getByText(/已用 2\.00 MiB/)).toBeVisible();
  expect(screen.getByText(/凭据只保存引用名/)).toBeVisible();
  expect(screen.getByText(/写入操作审计/)).toBeVisible();
});

it('registers a local-path repository and edits an existing one', async () => {
  const calls = mockFetch(({ url, method }) => {
    if (method === 'GET' && url.includes('/repositories')) return Response.json({ repositories: [repo] });
    if (method === 'POST' && url.includes('/repositories')) return Response.json({ ...repo, name: 'local-repo' });
    if (method === 'PUT' && url.includes('/repositories/acme-web')) return Response.json(repo);
    return undefined;
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: '新增仓库' }));
  fireEvent.change(screen.getByLabelText('仓库名称'), { target: { value: 'local-repo' } });
  fireEvent.change(screen.getByLabelText('来源类型'), { target: { value: 'local-path' } });
  fireEvent.change(screen.getByLabelText('本机路径'), { target: { value: 'E:/work/local-repo' } });
  fireEvent.change(screen.getByLabelText('允许团队'), { target: { value: 'alpha, beta' } });
  fireEvent.change(screen.getByLabelText('凭据引用名'), { target: { value: 'git-local' } });
  fireEvent.change(screen.getByLabelText('镜像大小上限'), { target: { value: '512' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      url: expect.stringContaining('/repositories'),
      body: {
        name: 'local-repo',
        spec: {
          source: { kind: 'local-path', path: 'E:/work/local-repo' },
          defaultBranch: 'main',
          authRef: { kind: 'credential', name: 'git-local' },
          allowedTeams: ['alpha', 'beta'],
          protectedBranches: ['main', 'release/*'],
          worktreeMode: true,
          sync: { mirror: true, lfs: false },
          limits: { maxMirrorBytes: 512 * 1024 * 1024 },
        },
      },
    }),
  );

  fireEvent.click(screen.getByRole('button', { name: '编辑' }));
  fireEvent.change(screen.getByLabelText('远端地址'), { target: { value: 'https://git.example.com/acme/web2.git' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'PUT')).toMatchObject({
      url: expect.stringContaining('/repositories/acme-web'),
      body: {
        spec: {
          source: { kind: 'remote', url: 'https://git.example.com/acme/web2.git' },
          defaultBranch: 'main',
          authRef: { kind: 'secret', name: 'git-acme-web' },
          allowedTeams: ['alpha'],
          protectedBranches: ['main', 'release/*'],
          worktreeMode: true,
          sync: { mirror: true, lfs: false },
          limits: { maxMirrorBytes: 10 * 1024 * 1024 },
        },
      },
    }),
  );
});

it('rejects invalid source input before sending and deletes after confirmation', async () => {
  const calls = mockFetch(({ url, method }) => {
    if (method === 'GET' && url.includes('/repositories')) return Response.json({ repositories: [repo] });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return undefined;
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: '新增仓库' }));
  fireEvent.change(screen.getByLabelText('仓库名称'), { target: { value: 'Bad Name' } });
  fireEvent.change(screen.getByLabelText('远端地址'), { target: { value: 'https://git.example.com/a/b.git' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('仓库名称');
  expect(calls.some((call) => call.method === 'POST')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));

  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  await waitFor(() =>
    expect(calls.some((call) => call.method === 'DELETE' && call.url.includes('/repositories/acme-web'))).toBe(true),
  );
});

it('hides write actions from non-admin members and explains unsupported controllers', async () => {
  useAgentTeamsStore.setState({ userLevel: 2 });
  mockFetch(({ url, method }) => {
    if (method === 'GET' && url.includes('/repositories')) {
      return Response.json({ repositories: [repo] });
    }
    return undefined;
  });
  view();
  expect(await screen.findByText('acme-web')).toBeVisible();
  expect(screen.getByText('只读视图 · 仅管理员可注册或修改仓库')).toBeVisible();
  expect(screen.queryByRole('button', { name: '新增仓库' })).toBeNull();
  expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
  expect(screen.getByText('只读')).toBeVisible();

  cleanup();
  useAgentTeamsStore.setState({ userLevel: 3 });
  mockFetch(() => undefined);
  view();
  expect(await screen.findByText(/尚未提供仓库注册接口/)).toBeVisible();
});
