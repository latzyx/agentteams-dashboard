import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import Quotas from './quotas';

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
      <Quotas />
    </QueryClientProvider>,
  );
}

const directoryRoutes = (call: Call) => {
  const { url, method } = call;
  if (method === 'GET' && url.includes('/me/')) {
    return Response.json({
      name: 'alice',
      permissionLevel: 2,
      accessibleTeams: ['alpha'],
      accessibleWorkers: [],
      capabilities: [],
    });
  }
  if (method === 'GET' && url.includes('/resources/')) {
    return Response.json({
      teams: ['alpha', 'beta'],
      workers: [{ name: 'coder-1', published: true }],
      targets: {},
      wecom: false,
      syncIntervalSeconds: 60,
    });
  }
  if (method === 'GET' && url.includes('/endpoints/')) return Response.json([{ name: 'support' }]);
  if (method === 'GET' && url.includes('/humans/')) return Response.json([{ name: 'alice', displayName: 'Alice' }]);
  return undefined;
};

const statusFor = (subject: string) => {
  if (subject === 'team/alpha') {
    return {
      subject: { kind: 'Team', name: 'alpha' },
      generatedAt: '2026-12-31T12:00:00Z',
      dimensions: {
        'usage.tokens': {
          used: 850,
          limit: 1000,
          remaining: 150,
          window: 'month',
          resetAt: '2027-01-01T00:00:00Z',
          softPct: 80,
          overage: 'warn',
          state: 'soft',
          level: 'Team/alpha',
        },
      },
      degraded: [{ dimension: 'usage.tokens', level: 'Team/alpha', state: 'soft', overage: 'warn', used: 850, limit: 1000 }],
    };
  }
  if (subject === 'team/beta') {
    return {
      subject: { kind: 'Team', name: 'beta' },
      dimensions: {
        'concurrency.activeMainTasks': {
          used: 3,
          limit: 2,
          remaining: 0,
          window: 'total',
          overage: 'pause',
          state: 'exceeded',
          level: 'Team/beta',
        },
      },
      degraded: [{ dimension: 'concurrency.activeMainTasks', level: 'Team/beta', state: 'exceeded', overage: 'pause', used: 3, limit: 2 }],
    };
  }
  if (subject === 'human/alice') {
    return {
      subject: { kind: 'Human', name: 'alice' },
      dimensions: {
        'usage.tokens': { used: 10, limit: 100, remaining: 90, window: 'month', resetAt: '2027-01-01T00:00:00Z', overage: 'warn', state: 'ok' },
      },
      degraded: [],
    };
  }
  return {
    subject: { kind: 'Team', name: subject.split('/')[1] ?? subject },
    dimensions: {},
    degraded: [],
  };
};

function statusRoute(call: Call) {
  if (call.method === 'GET' && call.url.includes('/quotas/status')) {
    const subject = new URL(call.url, 'https://agents.test').searchParams.get('subject') ?? '';
    return Response.json(statusFor(subject));
  }
  return undefined;
}

const policy = {
  subject: { kind: 'Team', name: 'alpha' },
  revision: 7,
  updatedAt: '2026-12-31T12:00:00Z',
  limits: [{ dimension: 'usage.tokens', limit: 1000, window: 'month', softPct: 80, overage: 'warn' }],
};
const usageResponse = {
  events: [
    {
      id: 'ev-1',
      ts: '2026-12-31T10:00:00Z',
      subject: { kind: 'Team', name: 'alpha' },
      team: 'alpha',
      dimension: 'usage.tokens',
      quantity: 850,
      source: 'langfuse',
      ref: 'task-1',
    },
  ],
  totals: { quantity: 850, count: 1 },
  from: '2026-12-24T00:00:00Z',
  to: '2026-12-31T12:00:00Z',
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: true, userLevel: 3 });
});

it('shows quota progress, soft warnings, degraded state and structured over-limit reasons', async () => {
  mockFetch((call) => {
    if (call.method === 'GET' && call.url.includes('/usage/')) return Response.json(usageResponse);
    return statusRoute(call) ?? directoryRoutes(call);
  });
  view();
  expect(await screen.findByText('alpha')).toBeVisible();
  expect(await screen.findByText(/已用 850 \/ 上限 1,000/)).toBeVisible();
  expect(screen.getAllByText(/85%/).length).toBeGreaterThan(0);
  expect(screen.getAllByText('接近上限').length).toBeGreaterThan(0);
  expect(screen.getByText(/Token 用量 · 接近上限/)).toBeVisible();
  expect(screen.getAllByText(/重置时间/).length).toBeGreaterThan(0);

  // Over-limit subject shows a structured quota_exceeded explanation and recovery hint.
  expect(await screen.findByText(/额度已用尽（quota_exceeded）/)).toBeVisible();
  expect(screen.getByText(/维度 concurrency\.activeMainTasks/)).toBeVisible();
  expect(screen.getByText(/请联系管理员提升额度或调整策略/)).toBeVisible();

  // Usage table + tabs.
  expect((await screen.findAllByText(/850/)).length).toBeGreaterThan(0);
  fireEvent.mouseDown(screen.getByRole('tab', { name: '用户' }));
  expect(await screen.findByText('alice')).toBeVisible();
});

it('edits a policy with revision optimistic lock, filters usage and exports CSV', async () => {
  const calls = mockFetch((call) => {
    if (call.method === 'PUT' && call.url.includes('/quotas/team/alpha')) {
      return Response.json({ ...policy, revision: 8 });
    }
    if (call.method === 'GET' && call.url.includes('/quotas/team/alpha')) return Response.json(policy);
    if (call.method === 'GET' && call.url.includes('/usage/')) return Response.json(usageResponse);
    return statusRoute(call) ?? directoryRoutes(call);
  });
  const click = vi.fn();
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = click;
  const createUrl = vi.fn(() => 'blob:quota');
  const revokeUrl = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeUrl });
  try {
    view();
    const alpha = await screen.findByRole('region', { name: '团队 alpha 额度' });
    expect(await within(alpha).findByText(/已用 850/)).toBeVisible();
    fireEvent.click(within(alpha).getByRole('button', { name: '编辑策略' }));
    expect(await screen.findByText('编辑额度策略 · 团队 alpha')).toBeVisible();
    expect(await screen.findByText('7')).toBeVisible();
    fireEvent.change(screen.getByLabelText('限额 1 上限'), { target: { value: '2000' } });
    fireEvent.change(screen.getByLabelText('限额 1 超限动作'), { target: { value: 'pause' } });
    fireEvent.click(screen.getByRole('button', { name: '保存策略' }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === 'PUT')).toMatchObject({
        url: expect.stringContaining('/quotas/team/alpha'),
        body: {
          revision: 7,
          limits: [{ dimension: 'usage.tokens', limit: 2000, window: 'month', softPct: 80, overage: 'pause' }],
        },
      }),
    );

    fireEvent.change(screen.getByLabelText('用量维度筛选'), { target: { value: 'usage.tokens' } });
    await waitFor(() =>
      expect(calls.some((call) => call.url.includes('/usage/') && call.url.includes('dimension=usage.tokens'))).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }));
    expect(click).toHaveBeenCalled();
  } finally {
    HTMLAnchorElement.prototype.click = originalClick;
  }
});

it('shows a structured refusal banner and revision conflict message when saving fails', async () => {
  mockFetch((call) => {
    if (call.method === 'PUT') {
      return Response.json(
        {
          error: '额度策略版本冲突',
          code: 'quota_exceeded',
          dimension: 'usage.tokens',
          limit: 1000,
          used: 1200,
          window: 'month',
          resetAt: '2027-01-01T00:00:00Z',
          action: 'contact_admin',
        },
        { status: 409 },
      );
    }
    if (call.method === 'GET' && call.url.includes('/quotas/team/alpha')) return Response.json(policy);
    if (call.url.includes('/usage/')) return Response.json(usageResponse);
    return statusRoute(call) ?? directoryRoutes(call);
  });
  view();
  const alpha = await screen.findByRole('region', { name: '团队 alpha 额度' });
  expect(await within(alpha).findByText(/已用 850/)).toBeVisible();
  fireEvent.click(within(alpha).getByRole('button', { name: '编辑策略' }));
  fireEvent.click(await screen.findByRole('button', { name: '保存策略' }));
  expect((await screen.findAllByText(/请求被额度策略拒绝/)).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/已用 1,200 \/ 上限 1,000/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/联系管理员提升额度/).length).toBeGreaterThan(0);
});

it('is read-only for non-admin members and explains when quota routes are disabled', async () => {
  useAgentTeamsStore.setState({ userLevel: 2 });
  mockFetch((call) => statusRoute(call) ?? directoryRoutes(call));
  view();
  expect(await screen.findByText('alpha')).toBeVisible();
  expect(screen.queryByText('beta')).toBeNull();
  expect(screen.getByText('只读视图 · 仅可查看授权范围内主体，策略修改仅管理员可用')).toBeVisible();
  expect(screen.getByText(/仅展示授权范围内的团队/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '编辑策略' })).toBeNull();
  expect(screen.queryByRole('button', { name: '新建策略' })).toBeNull();
  expect(screen.getByText(/请输入有权限的主体/)).toBeVisible();

  cleanup();
  useAgentTeamsStore.setState({ userLevel: 3 });
  mockFetch((call) => {
    if (call.method === 'GET' && call.url.includes('/quotas/status')) return new Response(null, { status: 404 });
    return directoryRoutes(call);
  });
  view();
  expect(await screen.findByText('额度功能未启用或尚未部署')).toBeVisible();
  expect(screen.getByText(/AGENTTEAMS_QUOTA_ENABLED=1/)).toBeVisible();
});
