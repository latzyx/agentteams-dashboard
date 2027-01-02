import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { hashForSection, resolveHash } from '@/lib/nav-hash';
import { WorkspaceNavigation } from '../../workspace-navigation';
import Organization from './organization';
import Releases from './releases';
import { LoginPage } from '@/components/auth/login-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: false, wecomEnabled: false, userLevel: 3 });
});
function view(section: React.ReactNode) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}>{section}</QueryClientProvider>);
}
const fixture = {
  departments: [
    { id: 1, name: '总部', parentId: 0 },
    { id: 2, name: '运营', parentId: 1 },
    { id: 3, name: '项目组', parentId: 2 },
  ],
  members: [
    { name: '林', userId: 'lin', departmentId: 2, active: true, phase: 'Active' },
    { name: '陈', userId: 'chen', departmentId: 3, active: true, phase: 'Active' },
  ],
  rules: [{ departmentId: 2, teams: ['ops'] }],
};
const resources = { teams: ['ops'], workers: [], wecom: true, targets: { blue: 'remote' } };
const endpoint = {
  name: 'support',
  versions: [{ version: 'v1', target: 'blue' }],
  revision: 'rev-2',
  enabled: false,
  active: '',
  maxConcurrent: 8,
};
function mockApi() {
  const writes: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      if (options.method !== 'GET') {
        writes.push(JSON.parse(String(options.body)));
        return Response.json({});
      }
      if (url.endsWith('/organization/')) return Response.json(fixture);
      if (url.endsWith('/resources/')) return Response.json(resources);
      if (url.endsWith('/endpoints/')) return Response.json([endpoint]);
      return new Response(null, { status: 404 });
    }),
  );
  return writes;
}
it('uses the original login page and exposes WeCom only when configured', () => {
  const ui = render(<LoginPage />);
  expect(screen.queryByText('企业微信登录')).toBeNull();
  ui.unmount();
  useAgentTeamsStore.setState({ wecomEnabled: true });
  render(<LoginPage />);
  expect(screen.getByRole('button', { name: '企业微信登录' })).toBeEnabled();
  expect(screen.getByText('登录工作区')).toBeVisible();
});
it('mounts native pages in existing groups and applies the level gate', () => {
  for (const id of ['organization', 'releases', 'remote-agents', 'image-agents', 'hosting', 'tool-grants', 'inbound-auth', 'im', 'services', 'user-sessions', 'permissions', 'agent-shares', 'solo-dev']) {
    expect(resolveHash(hashForSection(id), section => section === id)?.section).toBe(id);
  }
  const nav = (
    <WorkspaceNavigation
      activeSection="organization"
      countMap={{}}
      sectionsWithNotifications={new Set()}
      onNavClick={vi.fn()}
    />
  );
  const screen1 = render(nav);
  expect(screen.queryByText('组织架构')).toBeNull();
  screen1.unmount();
  useAgentTeamsStore.setState({ enterpriseEnabled: true, userLevel: 3 });
  const screen2 = render(nav);
  fireEvent.click(screen.getByRole('button', { name: '成员与团队' }));
  expect(screen.getByText('IM 接入')).toBeVisible();
  expect(screen.queryByText('组织架构')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '资产中心' }));
  expect(screen.getByText('版本与发布')).toBeVisible();
  screen2.unmount();
  useAgentTeamsStore.setState({ userLevel: 1 });
  render(nav);
  expect(screen.queryByText('IM 接入')).toBeNull();
  expect(screen.queryByText('版本与发布')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '工作台' }));
  expect(screen.getByText('我的服务')).toBeVisible();
});
it('filters by direct department and includes descendants only on request', async () => {
  mockApi();
  view(<Organization />);
  await screen.findByText('林');
  fireEvent.click(screen.getByTitle('总部 / 运营'));
  expect(screen.queryByText('陈')).toBeNull();
  fireEvent.click(screen.getByLabelText('包含下级部门'));
  expect(screen.getAllByText('陈')).toHaveLength(1);
  expect(screen.getAllByText('林')).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('搜索部门'), { target: { value: '项目组' } });
  expect(screen.getByTitle('总部')).toBeVisible();
  expect(screen.getByTitle('总部 / 运营 / 项目组')).toBeVisible();
});
function mockGrantPreview(routes: { rules: unknown[] }) {
  const writes: { rules: unknown[] }[] = [];
  const departments = fixture.departments;
  const fetchMock = async (url: string, options: RequestInit = {}) => {
    if (options.method === 'POST') {
      const body = JSON.parse(String(options.body)) as { rules: unknown[] };
      writes.push(body);
      return Response.json({
        revision: 'rev-1',
        departments,
        changes: [],
        removed: [],
        total: 0,
        rules: body.rules,
        issues: [],
        needsConfirmation: false,
      });
    }
    if (url.endsWith('/organization/')) return Response.json({ ...fixture, rules: routes.rules });
    if (url.endsWith('/resources/')) return Response.json(resources);
    return new Response(null, { status: 404 });
  };
  vi.stubGlobal('fetch', vi.fn(fetchMock));
  return writes;
}
it('keeps an existing 系统管理员 rule when saving department grants', async () => {
  const writes = mockGrantPreview({ rules: [{ departmentId: 1, permissionLevel: 1 }] });
  view(<Organization />);
  fireEvent.click(await screen.findByRole('button', { name: '部门授权' }));
  expect(screen.getByLabelText('访问范围')).toHaveValue('admin');
  fireEvent.click(screen.getByRole('button', { name: '预览变更' }));
  await waitFor(() =>
    expect(writes).toEqual([{ rules: [{ departmentId: 1, permissionLevel: 1 }] }]),
  );
});
it('assigns 系统管理员 from the access scope selector', async () => {
  const writes = mockGrantPreview({
    rules: [
      { departmentId: 1, permissionLevel: 1 },
      { departmentId: 2, teams: ['ops'] },
    ],
  });
  view(<Organization />);
  fireEvent.click(await screen.findByRole('button', { name: '部门授权' }));
  fireEvent.change(screen.getByLabelText('主部门'), { target: { value: '2' } });
  expect(screen.getByLabelText('访问范围')).toHaveValue('teams');
  fireEvent.change(screen.getByLabelText('访问范围'), { target: { value: 'admin' } });
  fireEvent.click(screen.getByRole('button', { name: '预览变更' }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        rules: [
          { departmentId: 1, permissionLevel: 1 },
          { departmentId: 2, permissionLevel: 1 },
        ],
      },
    ]),
  );
});
it('publishes only after confirmation and sends the displayed revision', async () => {
  const writes = mockApi();
  view(<Releases />);
  fireEvent.click(await screen.findByRole('button', { name: '发布' }));
  expect(writes).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: '确认发布' }));
  await waitFor(() => expect(writes).toEqual([{ action: 'publish', version: 'v1', revision: 'rev-2' }]));
});
