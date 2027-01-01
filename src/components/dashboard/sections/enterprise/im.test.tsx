import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { hashForSection, resolveHash } from '@/lib/nav-hash';
import IM from './im';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ enterpriseEnabled: true, wecomEnabled: true, userLevel: 3 });
});

function view() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={cache}>
      <IM />
    </QueryClientProvider>,
  );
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
      if (value instanceof Response) return value;
      return Response.json(value);
    }),
  );
  return calls;
}

const channel = {
  id: 'wecom-support',
  platform: 'wecom',
  name: '企业微信客服',
  enabled: true,
  options: { apiBase: 'https://qyapi.weixin.qq.com' },
  credentialFields: ['corpId', 'token', 'encodingAesKey', 'agentId', 'secret'],
  credentialsSet: { corpId: true, token: true, encodingAesKey: true, agentId: true, secret: true },
  routes: [
    {
      name: 'ops',
      match: { prefixes: ['help'], senderIds: ['zhangsan'] },
      target: { kind: 'team', name: 'ops', room: 'leader-dm' },
    },
  ],
  whitelist: { senderIds: ['zhangsan'], chatIds: [] },
  rateLimitPerMinute: 60,
  callbackPath: '/api/v1/im/webhook/wecom-support',
  createdAt: '2026-12-31T00:00:00Z',
  updatedAt: '2026-12-31T01:00:00Z',
};

const options = {
  enabled: true,
  mock: false,
  platforms: ['wecom', 'dingtalk', 'feishu', 'wechat_official'],
  callbackBase: 'https://agents.example.com',
};

it('is reachable through the hashed enterprise navigation route', () => {
  expect(resolveHash(hashForSection('im'), (section) => section === 'im')?.section).toBe('im');
});

it('explains when the controller has IM disabled', async () => {
  mockFetch({ '/im/options': { enabled: false, mock: false, platforms: [], callbackBase: '' } });
  view();
  expect(await screen.findByText('IM 接入功能未启用')).toBeVisible();
  expect(screen.getByText(/AGENTTEAMS_IM_ENABLED=1/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '新增通道' })).toBeNull();
});

it('explains IM disabled when the controller route is not registered (404)', async () => {
  mockFetch({});
  view();
  expect(await screen.findByText('IM 接入功能未启用')).toBeVisible();
  expect(screen.getByText(/AGENTTEAMS_IM_ENABLED=1/)).toBeVisible();
});

it('lists channels with health, copies callback URLs and runs health checks', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  const calls = mockFetch({
    '/im/options': options,
    '/im/channels/wecom-support/health': {
      ok: true,
      platform: 'wecom',
      configured: true,
      enabled: true,
      message: '配置有效（本地校验，未探测企业微信 API 连通性）',
      checkedAt: '2026-12-31T02:00:00Z',
    },
    '/im/channels': { channels: [channel] },
  });
  view();
  expect(await screen.findByText('企业微信客服')).toBeVisible();
  expect(screen.getByText('已启用')).toBeVisible();
  expect(await screen.findByText('正常')).toBeVisible();
  expect(screen.getByText('配置有效（本地校验，未探测企业微信 API 连通性）')).toBeVisible();
  expect(
    screen.getAllByText('https://agents.example.com/api/v1/im/webhook/wecom-support').length,
  ).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole('button', { name: '复制 wecom-support 回调地址' }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith('https://agents.example.com/api/v1/im/webhook/wecom-support'),
  );

  const before = calls.filter((c) => c.url.includes('/health')).length;
  fireEvent.click(screen.getByRole('button', { name: '健康检查' }));
  await waitFor(() =>
    expect(calls.filter((c) => c.url.includes('/health')).length).toBeGreaterThan(before),
  );
});

it('creates a channel from platform metadata and validates required credentials', async () => {
  const calls = mockFetch({
    '/im/options': options,
    '/im/channels': { channels: [] },
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: '新增通道' }));
  fireEvent.change(screen.getByLabelText('通道 ID'), { target: { value: 'wecom-support' } });
  fireEvent.change(screen.getByLabelText('显示名称'), { target: { value: '企微客服' } });
  fireEvent.click(screen.getByLabelText('启用通道'));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('请填写企业 ID（CorpID）');

  const aesKey = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
  fireEvent.change(screen.getByLabelText(/企业 ID（CorpID）/), { target: { value: 'ww-corp' } });
  fireEvent.change(screen.getByLabelText(/回调 Token/), { target: { value: 'callback-token' } });
  fireEvent.change(screen.getByLabelText(/EncodingAESKey/), { target: { value: aesKey } });
  fireEvent.change(screen.getByLabelText(/应用 AgentId/), { target: { value: '1000002' } });
  fireEvent.change(screen.getByLabelText(/应用 Secret/), { target: { value: 'app-secret' } });

  fireEvent.click(screen.getByRole('button', { name: '添加路由' }));
  fireEvent.change(screen.getByLabelText('路由 1 名称'), { target: { value: 'default' } });
  fireEvent.change(screen.getByLabelText('路由 1 目标名称'), { target: { value: 'support' } });
  fireEvent.click(screen.getByLabelText('路由 1 默认路由'));
  fireEvent.change(screen.getByLabelText('发送者白名单'), { target: { value: 'zhangsan, lisi' } });
  fireEvent.change(screen.getByLabelText('每分钟入站限流'), { target: { value: '30' } });

  const put = mockFetchPut(calls);
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => {
    const body = put();
    expect(body).toMatchObject({
      platform: 'wecom',
      name: '企微客服',
      enabled: true,
      options: {},
      credentials: {
        corpId: 'ww-corp',
        token: 'callback-token',
        encodingAesKey: aesKey,
        agentId: '1000002',
        secret: 'app-secret',
      },
      routes: [
        {
          name: 'default',
          match: { default: true },
          target: { kind: 'team', name: 'support' },
        },
      ],
      whitelist: { senderIds: ['zhangsan', 'lisi'], chatIds: [] },
      rateLimitPerMinute: 30,
    });
  });
  expect(calls.find((c) => c.method === 'PUT')?.url).toContain('/im/channels/wecom-support');
});

function mockFetchPut(calls: Call[]) {
  return () => {
    const call = calls.find((c) => c.method === 'PUT');
    if (!call) throw new Error('PUT not sent');
    return call.body;
  };
}

it('edits keeping blank credentials, clearing marked ones and preserving leader-dm routes', async () => {
  const calls = mockFetch({
    '/im/options': options,
    '/im/channels/wecom-support': { ...channel, name: '企业微信客服' },
    '/im/channels/wecom-support/health': {
      ok: true,
      platform: 'wecom',
      configured: true,
      enabled: true,
      message: '配置有效',
    },
    '/im/channels': { channels: [channel] },
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }));
  expect(
    screen.getByLabelText(/企业 ID（CorpID）/, { selector: 'input:not([type="checkbox"])' }),
  ).toHaveAttribute('placeholder', '已配置，留空保持不变');
  expect(
    screen.getAllByText('https://agents.example.com/api/v1/im/webhook/wecom-support').length,
  ).toBeGreaterThan(0);
  expect(screen.getByLabelText('路由 1 目标类型')).toHaveValue('leader-dm');

  fireEvent.change(
    screen.getByLabelText(/应用 Secret/, { selector: 'input:not([type="checkbox"])' }),
    { target: { value: 'rotated-secret' } },
  );
  fireEvent.click(screen.getByLabelText('回调 Token 清除已配置值'));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => {
    const put = mockFetchPut(calls)();
    expect(put).toMatchObject({
      platform: 'wecom',
      enabled: true,
      credentials: { token: '', secret: 'rotated-secret' },
      routes: [
        {
          name: 'ops',
          match: { senderIds: ['zhangsan'], prefixes: ['help'] },
          target: { kind: 'team', name: 'ops', room: 'leader-dm' },
        },
      ],
      whitelist: { senderIds: ['zhangsan'], chatIds: [] },
      rateLimitPerMinute: 60,
    });
    const creds = (put as { credentials: Record<string, string> }).credentials;
    expect(creds.corpId).toBeUndefined();
    expect(creds.encodingAesKey).toBeUndefined();
    expect(creds.agentId).toBeUndefined();
  });
});

it('validates channel IDs and room targets before submitting', async () => {
  const calls = mockFetch({
    '/im/options': options,
    '/im/channels': { channels: [] },
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: '新增通道' }));
  fireEvent.change(screen.getByLabelText('通道 ID'), { target: { value: 'Bad_ID' } });
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('通道 ID 只能包含小写字母');
  expect(calls.some((c) => c.method === 'PUT')).toBe(false);
});

it('sends a test message and surfaces backend errors', async () => {
  const calls = mockFetch({
    '/im/options': options,
    '/im/channels/wecom-support/health': {
      ok: true,
      platform: 'wecom',
      configured: true,
      enabled: true,
      message: '配置有效',
    },
    '/im/channels': { channels: [channel] },
    '/im/messages': { ok: true, messageId: 'msg-1' },
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: '测试发送' }));
  fireEvent.change(screen.getByLabelText('目标类型'), { target: { value: 'chat' } });
  fireEvent.change(screen.getByLabelText('目标 ID'), { target: { value: 'chat-1' } });
  fireEvent.change(screen.getByLabelText('消息内容'), { target: { value: 'hello' } });
  fireEvent.click(screen.getByRole('button', { name: '发送测试消息' }));
  await waitFor(() =>
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: expect.stringContaining('/im/messages'),
      body: { channelId: 'wecom-support', target: { id: 'chat-1', kind: 'chat' }, text: 'hello' },
    }),
  );
  await waitFor(() => expect(screen.queryByRole('button', { name: '发送测试消息' })).toBeNull());

  mockFetch({
    '/im/options': options,
    '/im/channels/wecom-support/health': {
      ok: false,
      platform: 'wecom',
      configured: false,
      enabled: false,
      message: '通道未启用',
    },
    '/im/channels': { channels: [channel] },
    '/im/messages': Response.json({ error: 'IM 通道未启用' }, { status: 409 }),
  });
  fireEvent.click(screen.getByRole('button', { name: '测试发送' }));
  fireEvent.change(screen.getByLabelText('目标 ID'), { target: { value: 'chat-1' } });
  fireEvent.change(screen.getByLabelText('消息内容'), { target: { value: 'hello' } });
  fireEvent.click(screen.getByRole('button', { name: '发送测试消息' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('IM 通道未启用');
});

it('toggles and deletes channels without resending credentials', async () => {
  const calls = mockFetch({
    '/im/options': options,
    '/im/channels/wecom-support/health': {
      ok: true,
      platform: 'wecom',
      configured: true,
      enabled: true,
      message: '配置有效',
    },
    '/im/channels/wecom-support': { ok: true },
    '/im/channels': { channels: [channel] },
  });
  view();
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  await waitFor(() => {
    const put = calls.find((c) => c.method === 'PUT');
    expect(put).toMatchObject({
      body: {
        platform: 'wecom',
        name: '企业微信客服',
        enabled: false,
        options: { apiBase: 'https://qyapi.weixin.qq.com' },
        routes: channel.routes,
        whitelist: { senderIds: ['zhangsan'], chatIds: [] },
        rateLimitPerMinute: 60,
      },
    });
    expect((put?.body as { credentials?: unknown }).credentials).toBeUndefined();
  });

  fireEvent.click(screen.getByRole('button', { name: '删除' }));
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  await waitFor(() =>
    expect(calls.some((c) => c.method === 'DELETE' && c.url.includes('/im/channels/wecom-support'))).toBe(
      true,
    ),
  );
});
