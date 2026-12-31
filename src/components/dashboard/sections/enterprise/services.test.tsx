import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import Services from './services';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: false, wecomEnabled: false, sessionMode: null, sessionUser: null, userLevel: 3 });
});

function view() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={cache}>
      <Services />
    </QueryClientProvider>,
  );
}

function mockEndpoints() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/endpoints/')) return Response.json([]);
      return new Response(null, { status: 404 });
    }),
  );
}

it('shows the temporary API token action for WeCom sessions', async () => {
  mockEndpoints();
  useAgentTeamsStore.setState({ sessionUser: 'wx-a', sessionMode: 'wecom', userLevel: 1 });
  view();
  expect(await screen.findByRole('button', { name: '获取临时 API 令牌' })).toBeEnabled();
});

it('shows the temporary API token action for non-WeCom admin sessions too (L9)', async () => {
  mockEndpoints();
  useAgentTeamsStore.setState({ sessionUser: 'admin', sessionMode: 'higress', userLevel: 3 });
  view();
  expect(await screen.findByRole('button', { name: '获取临时 API 令牌' })).toBeEnabled();
});

it('hides the action for non-WeCom non-admin sessions', async () => {
  mockEndpoints();
  useAgentTeamsStore.setState({ sessionUser: 'bob', sessionMode: 'matrix', userLevel: 2 });
  view();
  expect(await screen.findByText('暂时没有可用服务，请联系管理员确认主部门和访问权限。')).toBeVisible();
  expect(screen.queryByRole('button', { name: '获取临时 API 令牌' })).toBeNull();
});
