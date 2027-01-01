import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentShareApiError,
  agentKindLabel,
  createAgentShare,
  deleteAgentShare,
  isValidShareName,
  listAgentShares,
  listAgentSharesForAgent,
  listTeamAgents,
  normalizeAgentShareList,
  normalizeSharedAgentList,
  sharePermissionLabel,
  updateAgentShare,
} from './agent-shares-api';

type Call = { url: string; method: string; body?: unknown; headers: Record<string, string> };

function mockFetch(handler: (_call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, options: RequestInit = {}) => {
      const call: Call = {
        url: String(input),
        method: options.method ?? 'GET',
        body: options.body ? JSON.parse(String(options.body)) : undefined,
        headers: (options.headers ?? {}) as Record<string, string>,
      };
      calls.push(call);
      return handler(call);
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('agent share API normalization', () => {
  it('normalizes camelCase, snake_case and wrapper list payloads', () => {
    const list = normalizeAgentShareList({
      shares: [
        {
          agentKind: 'worker',
          agentName: 'w1',
          team: 'sales',
          permission: 'use',
          revision: 'share-1',
          createdAt: '2027-01-01T08:00:00Z',
          updatedAt: '2027-01-01T08:10:00Z',
        },
        {
          agent_kind: 'managed',
          agent_name: 'support-image',
          team: 'ops',
          permission: 'read',
          revision: 7,
          created_at: '2027-01-01T08:00:00Z',
          updated_at: '2027-01-01T08:10:00Z',
        },
      ],
    });
    expect(list).toEqual([
      {
        agentKind: 'worker',
        agentName: 'w1',
        team: 'sales',
        permission: 'use',
        revision: 'share-1',
        createdAt: '2027-01-01T08:00:00Z',
        updatedAt: '2027-01-01T08:10:00Z',
      },
      {
        agentKind: 'managed',
        agentName: 'support-image',
        team: 'ops',
        permission: 'read',
        revision: '',
        createdAt: '2027-01-01T08:00:00Z',
        updatedAt: '2027-01-01T08:10:00Z',
      },
    ]);
    expect(normalizeAgentShareList([{ agentKind: 'worker', agentName: 'w1' }])).toEqual([]);
    expect(normalizeAgentShareList({ items: [] })).toEqual([]);
    expect(normalizeAgentShareList(null)).toEqual([]);
  });

  it('normalizes sharedAgents resource entries with sorted unique teams', () => {
    const list = normalizeSharedAgentList([
      { agent_kind: 'worker', agent_name: 'w1', permission: 'use', teams: ['sales', 'ops', 'sales'] },
      { agentKind: 'managed', agentName: 'support', permission: 'read', team: 'ops' },
      { agentKind: 'remote', agentName: 'bad', permission: 'read' },
    ]);
    expect(list).toEqual([
      { agentKind: 'worker', agentName: 'w1', permission: 'use', teams: ['ops', 'sales'] },
      { agentKind: 'managed', agentName: 'support', permission: 'read', teams: ['ops'] },
    ]);
    expect(normalizeSharedAgentList('bad')).toEqual([]);
  });

  it('labels kinds and permissions and validates DNS labels', () => {
    expect(agentKindLabel('worker')).toBe('现有 Worker');
    expect(agentKindLabel('managed')).toBe('托管 Agent');
    expect(sharePermissionLabel('read')).toContain('仅可见');
    expect(sharePermissionLabel('use')).toContain('可调用');
    expect(isValidShareName('sales')).toBe(true);
    expect(isValidShareName('team-1')).toBe(true);
    expect(isValidShareName('Bad_Name')).toBe(false);
    expect(isValidShareName('-bad')).toBe(false);
  });
});

describe('agent share API client', () => {
  it('lists all shares, agent shares and team agents through the enterprise proxy', async () => {
    const calls = mockFetch(() =>
      Response.json([
        {
          agentKind: 'worker',
          agentName: 'w1',
          team: 'sales',
          permission: 'use',
          revision: 'rev-1',
        },
      ]),
    );
    const all = await listAgentShares();
    expect(all).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: '/api/agentteams/enterprise/agent-shares/',
      method: 'GET',
      headers: { 'X-AgentTeams-Dashboard': '1' },
    });
    await listAgentSharesForAgent('worker', 'w 1');
    expect(calls[1].url).toBe('/api/agentteams/enterprise/agent-shares/worker/w%201/');
    await listTeamAgents('sales team');
    expect(calls[2].url).toBe('/api/agentteams/enterprise/teams/sales%20team/agents/');
  });

  it('creates, updates with revision and deletes with revision query', async () => {
    const calls = mockFetch(({ method }) =>
      method === 'DELETE'
        ? new Response(null, { status: 204 })
        : Response.json({
            agentKind: 'worker',
            agentName: 'w1',
            team: 'sales',
            permission: method === 'PUT' ? 'read' : 'use',
            revision: method === 'PUT' ? 'rev-2' : 'rev-1',
          }),
    );
    const created = await createAgentShare({
      agentKind: 'worker',
      agentName: 'w1',
      team: 'sales',
      permission: 'use',
    });
    expect(created?.revision).toBe('rev-1');
    expect(calls[0]).toMatchObject({
      url: '/api/agentteams/enterprise/agent-shares/',
      method: 'POST',
      body: { agentKind: 'worker', agentName: 'w1', team: 'sales', permission: 'use' },
    });

    const updated = await updateAgentShare('worker', 'w1', 'sales', {
      permission: 'read',
      revision: 'rev-1',
    });
    expect(updated).toMatchObject({ permission: 'read', revision: 'rev-2' });
    expect(calls[1]).toMatchObject({
      url: '/api/agentteams/enterprise/agent-shares/worker/w1/sales/',
      method: 'PUT',
      body: { permission: 'read', revision: 'rev-1' },
    });

    await deleteAgentShare('worker', 'w1', 'sales', 'rev-2');
    expect(calls[2]).toMatchObject({
      url: '/api/agentteams/enterprise/agent-shares/worker/w1/sales/?revision=rev-2',
      method: 'DELETE',
    });
  });

  it('surfaces backend error messages and adds refresh guidance on 409 conflicts', async () => {
    mockFetch(() => Response.json({ error: '共享记录已被并发修改' }, { status: 409 }));
    await expect(
      updateAgentShare('worker', 'w1', 'sales', { permission: 'use', revision: 'old' }),
    ).rejects.toMatchObject({
      name: 'AgentShareApiError',
      status: 409,
      message: '共享记录已被并发修改，请刷新后重试',
    });

    mockFetch(() => Response.json({ error: '无权查看该团队' }, { status: 403 }));
    await expect(listTeamAgents('ops')).rejects.toMatchObject({
      status: 403,
      message: '无权查看该团队',
    });

    mockFetch(() => Response.json({ error: '智能体不存在' }, { status: 404 }));
    await expect(listAgentSharesForAgent('worker', 'ghost')).rejects.toMatchObject({
      status: 404,
      message: '智能体不存在',
    });

    mockFetch(() => Response.json({}, { status: 503 }));
    await expect(listAgentShares()).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining('集群客户端不可用'),
    });

    mockFetch(() => Response.json({}, { status: 400 }));
    await expect(createAgentShare({
      agentKind: 'worker',
      agentName: 'Bad_Name',
      team: 'sales',
      permission: 'read',
    })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('请求参数无效'),
    });
  });

  it('wraps network failures as AgentShareApiError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))));
    await expect(listAgentShares()).rejects.toBeInstanceOf(AgentShareApiError);
    await expect(listAgentShares()).rejects.toMatchObject({ status: 0 });
  });
});
