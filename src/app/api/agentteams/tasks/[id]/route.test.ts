// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET } from './route';

const { proxy } = vi.hoisted(() => ({ proxy: vi.fn() }));
vi.mock('../../proxy-helper', () => ({
  getControllerUrl: () => 'http://controller.test',
  proxyToAgentTeams: proxy,
}));

beforeEach(() => vi.resetAllMocks());

describe('task resource proxy', () => {
  it('forwards the team query to GET /api/v1/tasks/{id}', async () => {
    const request = new NextRequest('http://dashboard.test/api/agentteams/tasks/t-1?team=team%20one');
    await GET(request, { params: Promise.resolve({ id: 't-1' }) });
    expect(proxy).toHaveBeenCalledWith(request, 'http://controller.test', '/api/v1/tasks/t-1?team=team%20one', {
      forwardBody: false,
    });
  });

  it('omits the query when no team is supplied', async () => {
    const request = new NextRequest('http://dashboard.test/api/agentteams/tasks/t-1');
    await GET(request, { params: Promise.resolve({ id: 't-1' }) });
    expect(proxy).toHaveBeenCalledWith(request, 'http://controller.test', '/api/v1/tasks/t-1', {
      forwardBody: false,
    });
  });
});
