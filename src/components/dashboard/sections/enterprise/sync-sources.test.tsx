import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import Organization from './organization';
import SyncSources from './sync-sources';
import type { SyncSourceView } from './sync-sources';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function view(ui: React.ReactNode) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}>{ui}</QueryClientProvider>);
}

type Call = { url: string; method: string; body?: unknown };
function mockFetch(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  const compiled = Object.entries(routes).map(([rawKey, value]) => {
    const [method, suffix] = rawKey.includes(' ')
      ? ([rawKey.slice(0, rawKey.indexOf(' ')), rawKey.slice(rawKey.indexOf(' ') + 1)] as const)
      : (['ANY', rawKey] as const);
    return { method, suffix, value };
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit = {}) => {
      const method = options.method ?? 'GET';
      calls.push({
        url,
        method,
        body: options.body ? JSON.parse(String(options.body)) : undefined,
      });
      const match = compiled
        .filter((r) => r.method === 'ANY' || r.method === method)
        .sort((a, b) => b.suffix.length - a.suffix.length)
        .find((r) => url.endsWith(r.suffix) || url.includes(r.suffix));
      if (!match) return new Response(null, { status: 404 });
      return Response.json(match.value);
    }),
  );
  return calls;
}

const source: SyncSourceView = {
  id: 'hr-db',
  name: '人事系统',
  kind: 'database',
  provider: 'postgres',
  enabled: true,
  options: {},
  mapping: {},
  scope: {},
  schedule: { intervalSeconds: 3600 },
  credentialFields: ['password'],
  revision: 'rev-1',
  lastStatus: 'succeeded',
  lastRun: {
    id: 'run-1',
    sourceId: 'hr-db',
    trigger: 'schedule',
    status: 'succeeded',
    dryRun: false,
    startedAt: '2027-01-01T10:00:00Z',
    finishedAt: '2027-01-01T10:00:02Z',
    departments: 3,
    members: 12,
    diff: { changes: [] },
  },
};

it('lists sync sources, runs and deletes them', async () => {
  const calls = mockFetch({
    'sync-sources': [source],
    'sync-sources/hr-db/sync': {
      id: 'run-2',
      sourceId: 'hr-db',
      trigger: 'manual',
      status: 'succeeded',
      dryRun: false,
      startedAt: '2027-01-01T11:00:00Z',
      finishedAt: '2027-01-01T11:00:01Z',
      departments: 3,
      members: 12,
      diff: { changes: [] },
    },
  });
  view(<SyncSources resources={{ teams: [], workers: [], targets: {}, deployTargets: {}, mcpServers: [], wecom: false, syncIntervalSeconds: 0 }} />);
  expect(await screen.findByText('人事系统')).toBeVisible();
  expect(screen.getByText('每 60 分钟')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: '执行' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'POST' && c.url.includes('hr-db/sync'))).toBeTruthy(),
  );

  window.confirm = vi.fn(() => true);
  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'DELETE' && c.url.includes('sync-sources/hr-db'))).toBeTruthy(),
  );
});

it('creates a sync source with provider fields and credentials', async () => {
  const calls = mockFetch({
    'GET sync-sources': [],
    'POST sync-sources': { id: 'wecom-hr', revision: 'rev-2' },
  });
  view(<SyncSources resources={{ teams: [], workers: [], targets: {}, deployTargets: {}, mcpServers: [], wecom: false, syncIntervalSeconds: 0 }} />);
  fireEvent.click(await screen.findByRole('button', { name: '新增同步源' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '企微人事' } });
  fireEvent.change(screen.getByLabelText('CorpID'), { target: { value: 'corp-123' } });
  fireEvent.change(screen.getByLabelText('应用 Secret'), { target: { value: 'secret-abc' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => {
    const post = calls.find((c) => c.method === 'POST' && c.url.includes('sync-sources'));
    expect(post).toMatchObject({
      body: expect.objectContaining({
        name: '企微人事',
        kind: 'im',
        provider: 'wecom',
        credentials: { corpId: 'corp-123', corpSecret: 'secret-abc' },
      }),
    });
  });
});

it('shows the organization page for multi-source sync without WeCom', async () => {
  const calls = mockFetch({
    '/resources/': { teams: [], workers: [], targets: {}, deployTargets: {}, mcpServers: [], wecom: false, syncSources: 2, syncIntervalSeconds: 0 },
    '/organization/': {
      departments: [{ id: 1000001, parentId: 0, name: '研发部', order: 1 }],
      members: [
        {
          departmentId: 1000001,
          name: '张三',
          userId: 'zhangsan',
          human: 'sync-zhangsan-ab12',
          active: true,
          leader: false,
          permissionLevel: 3,
          sourceId: 'hr-db',
        },
      ],
      rules: [],
    },
    'sync-sources': [],
  });
  view(<Organization />);
  expect(await screen.findByText('张三')).toBeVisible();
  expect(screen.queryByText('尚未配置组织数据同步')).toBeNull();
  // The sync sources panel renders alongside the merged directory.
  await waitFor(() =>
    expect(calls.some((c) => c.url.includes('enterprise/sync-sources/'))).toBe(true),
  );
  expect(screen.getByText('数据同步源')).toBeVisible();
});

it('keeps the empty state when neither WeCom nor sync sources are configured', async () => {
  mockFetch({
    '/resources/': { teams: [], workers: [], targets: {}, deployTargets: {}, mcpServers: [], wecom: false, syncSources: 0, syncIntervalSeconds: 0 },
    'sync-sources': [],
  });
  view(<Organization />);
  expect(await screen.findByText('尚未配置组织数据同步')).toBeVisible();
});
