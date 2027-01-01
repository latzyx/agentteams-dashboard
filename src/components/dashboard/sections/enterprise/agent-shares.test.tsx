import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import AgentShares from './agent-shares';

type Call = { url: string; method: string; body?: unknown };
function mockFetch(handler?: (_call: Call) => Response | undefined) {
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
      return handler?.(call) ?? new Response(null, { status: 404 });
    }),
  );
  return calls;
}

function view() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={cache}>
      <AgentShares />
    </QueryClientProvider>,
  );
}

const adminMe = {
  name: 'admin',
  permissionLevel: 1,
  accessibleTeams: [],
  accessibleWorkers: [],
};

const fullResources = {
  teams: ['alpha', 'beta'],
  workers: [
    { name: 'w1', published: true, shared: true, permission: 'use' },
    { name: 'w2', published: false },
  ],
  targets: { 'mock-image': 'managed' },
  deployTargets: { 'mock-image': 'managed' },
  sharedAgents: [
    { agentKind: 'worker', agentName: 'w1', permission: 'use', teams: ['alpha'] },
    { agentKind: 'managed', agentName: 'mock-image', permission: 'read', teams: ['beta'] },
  ],
  wecom: false,
  syncIntervalSeconds: 60,
};

const shares = [
  {
    agentKind: 'worker',
    agentName: 'w1',
    team: 'alpha',
    permission: 'read',
    revision: 'rev-1',
    createdAt: '2027-01-01T08:00:00Z',
    updatedAt: '2027-01-01T08:10:00Z',
  },
  {
    agentKind: 'managed',
    agentName: 'mock-image',
    team: 'beta',
    permission: 'read',
    revision: 'rev-2',
    createdAt: '2027-01-01T08:00:00Z',
    updatedAt: '2027-01-01T08:20:00Z',
  },
];

function baseRoutes(call: Call, overrides: Partial<{ me: unknown; resources: unknown; shares: unknown }> = {}) {
  if (call.method === 'GET' && call.url.includes('/enterprise/me/')) {
    return Response.json(overrides.me ?? adminMe);
  }
  if (call.method === 'GET' && call.url.includes('/enterprise/resources/')) {
    return Response.json(overrides.resources ?? fullResources);
  }
  if (call.method === 'GET' && /\/enterprise\/agent-shares\/$/.test(call.url)) {
    return Response.json(overrides.shares ?? shares);
  }
  if (call.method === 'GET' && call.url.includes('/enterprise/agent-shares/worker/w1/')) {
    return Response.json((overrides.shares as typeof shares | undefined)?.filter((item) => item.agentKind === 'worker') ?? [shares[0]]);
  }
  if (call.method === 'GET' && call.url.includes('/enterprise/agent-shares/managed/mock-image/')) {
    return Response.json((overrides.shares as typeof shares | undefined)?.filter((item) => item.agentKind === 'managed') ?? [shares[1]]);
  }
  if (call.method === 'GET' && call.url.includes('/enterprise/teams/alpha/agents/')) {
    return Response.json((overrides.shares as typeof shares | undefined)?.filter((item) => item.team === 'alpha') ?? [shares[0]]);
  }
  if (call.method === 'GET' && call.url.includes('/enterprise/teams/beta/agents/')) {
    return Response.json((overrides.shares as typeof shares | undefined)?.filter((item) => item.team === 'beta') ?? [shares[1]]);
  }
  return undefined;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: true, userLevel: 3 });
});

it('shows sharing rules, resource team-share source and both agent/team views', async () => {
  const calls = mockFetch((call) => baseRoutes(call));
  view();

  const guide = await screen.findByRole('region', { name: '企业智能体团队共享说明' });
  expect(within(guide).getByText(/范围叠加并集/)).toBeVisible();
  expect(within(guide).getByText(/用量计入借用团队/)).toBeVisible();
  expect(within(guide).getByText(/enterprise_agent_share_create/)).toBeVisible();

  const resourceShare = screen.getByRole('region', { name: '资源中的团队共享' });
  expect(await within(resourceShare).findByText('w1')).toBeVisible();
  expect(within(resourceShare).getByText('mock-image')).toBeVisible();
  expect(within(resourceShare).getAllByText('团队共享').length).toBeGreaterThan(0);
  expect(within(resourceShare).getAllByText('sharedAgents').length).toBeGreaterThan(0);
  expect(within(resourceShare).getByText(/use（可见 \+ 可调用）/)).toBeVisible();

  const byAgent = screen.getByRole('region', { name: '按智能体查看已共享团队' });
  await waitFor(() =>
    expect(calls.some((call) => call.url.includes('/agent-shares/managed/mock-image/'))).toBe(true),
  );
  expect(await within(byAgent).findByText('beta')).toBeVisible();
  fireEvent.change(within(byAgent).getByLabelText('选择智能体'), { target: { value: 'worker/w1' } });
  await waitFor(() =>
    expect(calls.some((call) => call.url.includes('/agent-shares/worker/w1/'))).toBe(true),
  );
  expect(await within(byAgent).findByText('alpha')).toBeVisible();
  expect(within(byAgent).getByText('read（仅可见）')).toBeVisible();

  fireEvent.mouseDown(screen.getByRole('tab', { name: '按团队查看' }));
  const byTeam = screen.getByRole('region', { name: '按团队查看共享智能体' });
  await waitFor(() =>
    expect(calls.some((call) => call.url.includes('/teams/alpha/agents/'))).toBe(true),
  );
  expect(await within(byTeam).findByText('w1')).toBeVisible();
  fireEvent.change(within(byTeam).getByLabelText('选择团队'), { target: { value: 'beta' } });
  await waitFor(() =>
    expect(calls.some((call) => call.url.includes('/teams/beta/agents/'))).toBe(true),
  );
  expect(await within(byTeam).findByText('mock-image')).toBeVisible();
});

it('creates shares for multiple teams, edits permission with revision and deletes with revision', async () => {
  const calls = mockFetch((call) => {
    if (call.method === 'POST' && call.url.includes('/agent-shares/')) {
      return Response.json(
        { ...shares[0], ...(call.body as object), revision: 'rev-new' },
        { status: 201 },
      );
    }
    if (call.method === 'PUT' && call.url.includes('/agent-shares/worker/w1/alpha/')) {
      return Response.json({ ...shares[0], permission: 'use', revision: 'rev-2' });
    }
    if (call.method === 'DELETE' && call.url.includes('/agent-shares/worker/w1/alpha/')) {
      return new Response(null, { status: 204 });
    }
    return baseRoutes(call);
  });
  view();
  await screen.findByText('mock-image');

  const addButton = screen.getByRole('button', { name: '新增共享' });
  await waitFor(() => expect(addButton).toBeEnabled());
  fireEvent.click(addButton);
  expect(await screen.findByText('新增智能体共享')).toBeVisible();
  const createDialog = screen.getByRole('dialog');
  fireEvent.change(within(createDialog).getByLabelText('智能体'), { target: { value: 'w2' } });
  fireEvent.change(within(createDialog).getByLabelText('共享权限'), { target: { value: 'use' } });
  fireEvent.click(within(createDialog).getByLabelText('alpha'));
  fireEvent.click(within(createDialog).getByLabelText('beta'));
  fireEvent.click(screen.getByRole('button', { name: '确认共享' }));
  await waitFor(() =>
    expect(calls.filter((call) => call.method === 'POST')).toEqual([
      expect.objectContaining({
        url: '/api/agentteams/enterprise/agent-shares/',
        body: { agentKind: 'worker', agentName: 'w2', team: 'alpha', permission: 'use' },
      }),
      expect.objectContaining({
        url: '/api/agentteams/enterprise/agent-shares/',
        body: { agentKind: 'worker', agentName: 'w2', team: 'beta', permission: 'use' },
      }),
    ]),
  );

  const byAgent = screen.getByRole('region', { name: '按智能体查看已共享团队' });
  await waitFor(() => expect(screen.queryByText('新增智能体共享')).toBeNull());
  fireEvent.change(within(byAgent).getByLabelText('选择智能体'), { target: { value: 'worker/w1' } });
  const row = (await within(byAgent).findByText('alpha')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: '修改权限' }));
  expect(await screen.findByText(/修改共享权限 · w1 → alpha/)).toBeVisible();
  const editDialog = screen.getByRole('dialog');
  fireEvent.change(within(editDialog).getByLabelText('共享权限'), { target: { value: 'use' } });
  fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'PUT')).toMatchObject({
      url: '/api/agentteams/enterprise/agent-shares/worker/w1/alpha/',
      body: { permission: 'use', revision: 'rev-1' },
    }),
  );

  await waitFor(() => expect(screen.queryByText(/修改共享权限/)).toBeNull());
  const rowAgain = (await within(byAgent).findByText('alpha')).closest('tr')!;
  fireEvent.click(within(rowAgain).getByRole('button', { name: '取消共享' }));
  const removeDialog = await screen.findByRole('dialog');
  expect(within(removeDialog).getByText('取消共享')).toBeVisible();
  expect(within(removeDialog).getByText(/enterprise_agent_share_delete/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '确认取消共享' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'DELETE')).toMatchObject({
      url: '/api/agentteams/enterprise/agent-shares/worker/w1/alpha/?revision=rev-1',
    }),
  );
});

it('shows refresh guidance when update hits a 409 revision conflict', async () => {
  mockFetch((call) => {
    if (call.method === 'PUT' && call.url.includes('/agent-shares/worker/w1/alpha/')) {
      return Response.json({ error: '共享记录已被并发修改' }, { status: 409 });
    }
    return baseRoutes(call);
  });
  view();
  const byAgent = await screen.findByRole('region', { name: '按智能体查看已共享团队' });
  const agentSelect = await within(byAgent).findByLabelText('选择智能体');
  fireEvent.change(agentSelect, { target: { value: 'worker/w1' } });
  const row = (await within(byAgent).findByText('alpha')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: '修改权限' }));
  const editDialog = await screen.findByRole('dialog');
  fireEvent.change(within(editDialog).getByLabelText('共享权限'), { target: { value: 'use' } });
  fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('共享记录已被并发修改，请刷新后重试');
});

it('is read-only for non-admin members and reports forbidden team queries honestly', async () => {
  useAgentTeamsStore.setState({ userLevel: 2 });
  const scopedShares = [shares[0]];
  const calls = mockFetch((call) => {
    if (call.method === 'GET' && call.url.includes('/enterprise/teams/alpha/agents/')) {
      return Response.json({ error: '无权查看该团队' }, { status: 403 });
    }
    return baseRoutes(call, {
      me: { name: 'bob', permissionLevel: 2, accessibleTeams: ['alpha'], accessibleWorkers: [] },
      resources: {
        ...fullResources,
        workers: [{ name: 'w1', published: true, shared: true, permission: 'read' }],
        sharedAgents: [{ agentKind: 'worker', agentName: 'w1', permission: 'read', teams: ['alpha'] }],
      },
      shares: scopedShares,
    });
  });
  view();

  expect(await screen.findByText(/只读视图 · 仅管理员可修改共享/)).toBeVisible();
  expect(screen.getByText(/仅展示你所在团队或自有范围内可见的共享/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '新增共享' })).toBeNull();
  const byAgent = screen.getByRole('region', { name: '按智能体查看已共享团队' });
  const agentSelect = await within(byAgent).findByLabelText('选择智能体');
  fireEvent.change(agentSelect, { target: { value: 'worker/w1' } });
  expect(await within(byAgent).findByText('alpha')).toBeVisible();
  expect(within(byAgent).queryByRole('button', { name: '修改权限' })).toBeNull();
  expect(within(byAgent).queryByRole('button', { name: '取消共享' })).toBeNull();

  fireEvent.mouseDown(screen.getByRole('tab', { name: '按团队查看' }));
  const byTeam = screen.getByRole('region', { name: '按团队查看共享智能体' });
  await waitFor(() =>
    expect(calls.some((call) => call.url.includes('/teams/alpha/agents/'))).toBe(true),
  );
  expect(await within(byTeam).findByText('无权查看该团队')).toBeVisible();
});
