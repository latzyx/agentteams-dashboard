import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import Permissions from './permissions';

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
      const response = handler?.(call);
      if (response) return response;
      if (call.url.includes('/enterprise/resources/')) {
        return Response.json({
          teams: ['alpha', 'beta'],
          workers: [
            { name: 'coder-1', published: true },
            { name: 'coder-2', published: false },
          ],
          targets: {},
          wecom: true,
          syncIntervalSeconds: 60,
        });
      }
      if (call.url.includes('/enterprise/me/')) {
        return Response.json({
          name: 'admin',
          permissionLevel: 1,
          accessibleTeams: [],
          accessibleWorkers: [],
          capabilities: ['full_access'],
        });
      }
      if (call.url.includes('/enterprise/organization/')) {
        return Response.json({
          departments: [
            { id: 1, parentId: 0, name: '总部', order: 1 },
            { id: 2, parentId: 1, name: '运营', order: 1 },
          ],
          members: [],
          rules: [{ departmentId: 2, teams: ['alpha'] }],
          syncedAt: '2026-12-31T10:00:00Z',
        });
      }
      if (call.method === 'GET' && call.url.includes('/api/agentteams/humans/')) {
        return Response.json([
          {
            name: 'admin',
            displayName: '管理员',
            phase: 'Active',
            permissionLevel: 1,
            accessibleTeams: [],
            accessibleWorkers: [],
            capabilities: [],
          },
          {
            name: 'alice',
            displayName: 'Alice',
            phase: 'Active',
            permissionLevel: 2,
            accessibleTeams: ['alpha'],
            accessibleWorkers: [],
            capabilities: ['approval_policy'],
          },
          {
            name: 'bob',
            displayName: 'Bob',
            phase: 'Active',
            permissionLevel: 3,
            accessibleTeams: [],
            accessibleWorkers: ['coder-1'],
            capabilities: [],
          },
        ]);
      }
      if (call.method === 'PUT' && call.url.includes('/api/agentteams/humans/')) {
        return Response.json({});
      }
      return new Response(null, { status: 404 });
    }),
  );
  return calls;
}

function view() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={cache}>
      <Permissions />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: true, userLevel: 3 });
});

it('renders current identity verification, role matrix, users and WeCom rules', async () => {
  mockFetch();
  view();
  const current = await screen.findByRole('region', { name: '当前身份与权限验证' });
  expect(await within(current).findByText('admin')).toBeVisible();
  expect(within(current).getByText('L1 管理员')).toBeVisible();
  expect(within(current).getAllByText('全部（管理员）').length).toBeGreaterThan(0);
  expect(within(current).getByText(/全部能力（full_access）/)).toBeVisible();

  const matrix = screen.getByRole('region', { name: '角色级别与权限边界' });
  expect(within(matrix).getByText('角色级别与权限边界')).toBeVisible();
  expect(within(matrix).getAllByText('L2 团队成员').length).toBeGreaterThan(0);
  expect(within(matrix).getAllByText('L3 Worker 级').length).toBeGreaterThan(0);

  const users = screen.getByRole('region', { name: '用户权限与可见范围' });
  expect(await within(users).findByText('Alice')).toBeVisible();
  expect(within(users).getByText('团队 · alpha')).toBeVisible();
  expect(within(users).getByText('Agent · coder-1')).toBeVisible();
  expect(within(users).getByText('审批策略修改（approval_policy）')).toBeVisible();

  const rules = screen.getByRole('region', { name: '企业微信组织授权规则' });
  expect(await within(rules).findByText('总部 / 运营')).toBeVisible();
  expect(within(rules).getByText('团队 · alpha')).toBeVisible();
  expect(within(rules).getByRole('link', { name: '前往组织架构配置' })).toHaveAttribute(
    'href',
    '#console/resources/organization',
  );
});

it('edits a user level, visible teams and capabilities and submits PUT', async () => {
  const calls = mockFetch();
  view();
  const users = screen.getByRole('region', { name: '用户权限与可见范围' });
  const row = (await within(users).findByText('Alice')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: '编辑权限' }));
  expect(await screen.findByText('编辑用户权限 · Alice')).toBeVisible();
  fireEvent.click(screen.getByLabelText('alpha'));
  fireEvent.click(screen.getByLabelText('beta'));
  fireEvent.click(screen.getByLabelText('渠道凭据写入（channel_secrets）'));
  fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'PUT' && call.url.includes('/humans/alice/'))).toMatchObject({
      body: {
        permissionLevel: 2,
        accessibleTeams: ['beta'],
        accessibleWorkers: [],
        capabilities: ['approval_policy', 'channel_secrets'],
      },
    }),
  );
});

it('grants admin from the row action after confirmation and clears scope', async () => {
  const calls = mockFetch();
  view();
  const users = screen.getByRole('region', { name: '用户权限与可见范围' });
  const row = (await within(users).findByText('Bob')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: '设为管理员' }));
  expect(await screen.findByText('管理员授权')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '确认授权' }));
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'PUT' && call.url.includes('/humans/bob/'))).toMatchObject({
      body: { permissionLevel: 1, accessibleTeams: [], accessibleWorkers: [], capabilities: [] },
    }),
  );
});

it('blocks saving stale team references and shows WeCom disabled guidance', async () => {
  mockFetch((call) => {
    if (call.url.includes('/api/agentteams/humans/') && call.method === 'GET') {
      return Response.json([
        {
          name: 'carol',
          displayName: 'Carol',
          phase: 'Active',
          permissionLevel: 2,
          accessibleTeams: ['ghost-team'],
          accessibleWorkers: [],
          capabilities: [],
        },
      ]);
    }
    if (call.url.includes('/enterprise/resources/')) {
      return Response.json({
        teams: ['alpha'],
        workers: [],
        targets: {},
        wecom: false,
        syncIntervalSeconds: 0,
      });
    }
    return undefined;
  });
  view();
  expect(
    await screen.findByText(/当前部署未启用企业微信通讯录同步/),
  ).toBeVisible();
  const users = screen.getByRole('region', { name: '用户权限与可见范围' });
  const row = (await within(users).findByText('Carol')).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: '编辑权限' }));
  expect(await screen.findByText('编辑用户权限 · Carol')).toBeVisible();
  expect(screen.getByText('ghost-team（当前配置）')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('已不存在的项');
});
