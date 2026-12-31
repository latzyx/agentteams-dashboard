import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import Hosting from './hosting';
import RemoteAgents from './remote-agents';
import ImageAgents from './image-agents';
import InboundAuth from './inbound-auth';
import Sessions from './sessions';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: true, wecomEnabled: true, userLevel: 3 });
});

function view(section: React.ReactNode) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}>{section}</QueryClientProvider>);
}

type Call = { url: string; method: string; body?: unknown };
function mockFetch(routes: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit = {}) => {
      const method = options.method ?? 'GET';
      calls.push({
        url,
        method,
        body: options.body ? JSON.parse(String(options.body)) : undefined,
      });
      const key = Object.keys(routes)
        .sort((a, b) => b.length - a.length)
        .find((suffix) => url.endsWith(suffix) || url.includes(suffix));
      if (!key) return new Response(null, { status: 404 });
      const value = routes[key];
      return Response.json(value);
    }),
  );
  return calls;
}

it('shows cloud hosting overview and manages VPCs', async () => {
  const calls = mockFetch({
    '/cloud/': {
      provider: 'mock',
      region: 'local',
      hosting: 'managed',
      vpcs: [
        {
          id: 'vpc-abc',
          name: 'prod-hangzhou',
          cidr: '10.0.0.0/8',
          region: 'local',
          provider: 'mock',
          status: 'connected',
          createdAt: '2026-12-31T10:00:00Z',
        },
      ],
    },
    '/cloud/vpcs/': { id: 'vpc-abc', status: 'connected', latencyMs: 0 },
  });
  view(<Hosting />);
  expect(await screen.findByText('prod-hangzhou')).toBeVisible();
  expect(screen.getAllByText('本地 Mock').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', { name: '接入 VPC' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'staging' } });
  fireEvent.change(screen.getByLabelText('CIDR'), { target: { value: '10.1.0.0/16' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      body: { name: 'staging', region: 'local', cidr: '10.1.0.0/16' },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: '检测' }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/connectivity/'))).toBe(true));
});

it('registers a remote agent keeping its runtime environment', async () => {
  const calls = mockFetch({
    '/remote-agents/': [],
    '/cloud/': { provider: 'mock', region: 'local', hosting: 'managed', vpcs: [] },
  });
  view(<RemoteAgents />);
  expect(await screen.findByText('尚未纳管远程 Agent')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '纳管远程 Agent' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'help-v1' } });
  fireEvent.change(screen.getByLabelText('运行环境'), { target: { value: 'dify' } });
  fireEvent.change(screen.getByLabelText('端点地址'), {
    target: { value: 'https://help.example.org/v1' },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: expect.stringContaining('/remote-agents/'),
      body: { name: 'help-v1', runtime: 'dify', endpoint: 'https://help.example.org/v1' },
    }),
  );
});

it('registers a custom image and removes it', async () => {
  const calls = mockFetch({
    '/images/': [
      {
        name: 'support-v1',
        image: 'registry.example.org/support@sha256:' + 'a'.repeat(64),
        digest: 'sha256:' + 'a'.repeat(64),
        status: 'ready',
        createdAt: '2026-12-31T10:00:00Z',
      },
    ],
  });
  view(<ImageAgents />);
  expect(await screen.findByText('support-v1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '托管自定义镜像' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'faq-v2' } });
  fireEvent.change(screen.getByLabelText('镜像地址'), {
    target: { value: 'registry.example.org/faq@sha256:' + 'b'.repeat(64) },
  });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      body: { name: 'faq-v2', image: 'registry.example.org/faq@sha256:' + 'b'.repeat(64) },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: '移除' }));
  fireEvent.click(screen.getByRole('button', { name: '确认移除' }));
  await waitFor(() =>
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/images/support-v1'))).toBe(
      true,
    ),
  );
});

it('lists inbound keys and revokes one', async () => {
  const calls = mockFetch({
    '/endpoints/': [
      {
        name: 'support',
        active: 'v1',
        enabled: true,
        revision: 'rev-1',
        maxConcurrent: 8,
        versions: [],
        keys: [{ id: 'key-1', label: '工单系统', expires: '2027-01-30T00:00:00Z' }],
      },
    ],
  });
  view(<InboundAuth />);
  expect(await screen.findByText('工单系统')).toBeVisible();
  expect(screen.getByText('atk_')).toBeVisible();
  expect(screen.queryByText('atep_')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '吊销' }));
  fireEvent.click(screen.getByRole('button', { name: '确认吊销' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: expect.stringContaining('/endpoints/support/'),
      body: { action: 'key-revoke', revision: 'rev-1', keyId: 'key-1' },
    }),
  );
});

it('updates autoscale policy and evaluates desired workers', async () => {
  const status = {
    policy: {
      enabled: false,
      minWorkers: 1,
      maxWorkers: 4,
      targetConcurrency: 4,
      scaleIntervalSeconds: 60,
    },
    activeSessions: 3,
    activeRequests: 0,
    workers: 0,
    desiredWorkers: 1,
  };
  const calls = mockFetch({
    '/sessions/': [],
    '/autoscale/': status,
    '/autoscale/evaluate/': { ...status, desiredWorkers: 2 },
  });
  view(<Sessions />);
  fireEvent.mouseDown(await screen.findByRole('tab', { name: '自动弹性' }));
  expect(
    await screen.findByText((_, el) => el?.tagName === 'DIV' && el.textContent === '1 – 4'),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '调整策略' }));
  fireEvent.click(screen.getByLabelText('启用自动弹性'));
  fireEvent.change(screen.getByLabelText('最大 Worker 数'), { target: { value: '6' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({
      url: expect.stringContaining('/autoscale/'),
      body: {
        enabled: true,
        minWorkers: 1,
        maxWorkers: 6,
        targetConcurrency: 4,
        scaleIntervalSeconds: 60,
      },
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: '立即评估' }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/autoscale/evaluate/'))).toBe(true));
});
