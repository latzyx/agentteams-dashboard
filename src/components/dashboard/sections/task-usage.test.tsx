import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import type { BoardTask } from '@/hooks/use-task-board';
import type { TaskMetaDetail } from './task-detail-sheet';
import { TaskUsageIndicator, TaskUsageSummary } from './task-usage';
import { pauseReason } from './task-persist';
import { taskUsageInfo } from '@/lib/quota-api';

function task(overrides: Partial<BoardTask> = {}): BoardTask {
  return {
    runId: 'task-1',
    title: '实现页面',
    status: 'in_progress',
    assignedTo: 'coder',
    roomId: '!room:test',
    teamId: 'alpha',
    dependsOn: [],
    createdAt: 1,
    outcome: null,
    source: 'api',
    ...overrides,
  };
}

function view(node: React.ReactNode) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}>{node}</QueryClientProvider>);
}

function mockResource(payload: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(payload)),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAgentTeamsStore.setState({ userLevel: 3, enterpriseEnabled: true });
});

it('renders a compact usage indicator with ring tone and warning badge', () => {
  const info = taskUsageInfo({
    usage: { tokens: 12345, requests: 7 },
    quota: { dimension: 'usage.tokens', limit: 14500, used: 12345, softPct: 80 },
  });
  view(<TaskUsageIndicator info={info} />);
  expect(screen.getByText(/12\.3K tokens · 7 次调用 · 85\.1%/)).toBeVisible();
  expect(screen.getByText('额度预警')).toBeVisible();
  expect(screen.getByLabelText(/额度预警：/)).toBeVisible();
});

it('shows task usage, near-limit warning and reset time from GET /tasks/{id}', async () => {
  useAgentTeamsStore.setState({ userLevel: 3 });
  mockResource({
    usage: {
      tokens: 900,
      inputTokens: 600,
      outputTokens: 300,
      requests: 4,
      toolCalls: 2,
      cost: 0.12,
    },
    quota: {
      dimension: 'usage.tokens',
      limit: 1000,
      used: 900,
      resetAt: '2027-01-01T00:00:00Z',
      action: 'upgrade',
    },
  });
  view(<TaskUsageSummary task={task()} meta={{ status: 'in_progress' }} />);
  expect(await screen.findByText('额度与用量')).toBeVisible();
  expect(screen.getByText('900')).toBeVisible();
  expect(screen.getByText('4 次')).toBeVisible();
  expect(screen.getByText('2 次')).toBeVisible();
  expect(screen.getByText('接近额度')).toBeVisible();
  expect(screen.getByText(/预算：900 \/ 1,000（90%）/)).toBeVisible();
  expect(screen.getByText(/重置时间|2027/)).toBeVisible();
  expect(screen.getByRole('progressbar', { name: '任务额度占用' })).toHaveAttribute('aria-valuenow', '90');
  expect(screen.getByRole('status')).toHaveTextContent('已接近或达到额度上限');
});

it('explains quota_paused with structured reason and recovery link for admins', async () => {
  useAgentTeamsStore.setState({ userLevel: 3 });
  mockResource({
    status: 'paused',
    usage: { tokens: 1200, requests: 8 },
    quotaPaused: {
      reason: 'quota_paused',
      dimension: 'usage.tokens',
      limit: 1000,
      used: 1200,
      resetAt: '2027-01-01T00:00:00Z',
      action: 'contact_admin',
    },
  });
  view(<TaskUsageSummary task={task({ status: 'paused', pauseReason: 'quota_paused' })} meta={{ status: 'paused' }} />);
  expect(await screen.findByText(/因额度策略暂停（quota_paused）/)).toBeVisible();
  expect(await screen.findByText(/已用 1,200 \/ 上限 1,000/)).toBeVisible();
  expect(screen.getByText(/联系管理员提升额度/)).toBeVisible();
  const link = screen.getByRole('link', { name: '前往「额度与用量」调整策略' });
  expect(link).toHaveAttribute('href', '#console/governance/quotas');
});

it('tells non-admin members to contact an administrator and supports budget_reached', async () => {
  useAgentTeamsStore.setState({ userLevel: 2 });
  mockResource({
    status: 'paused',
    quotaPaused: { reason: 'budget_reached', dimension: 'usage.tokens', limit: 1200, used: 1300 },
  });
  view(
    <TaskUsageSummary
      task={task({ status: 'paused', pauseReason: 'budget_reached' })}
      meta={{ status: 'paused', persist: { mode: 'follow_up', state: 'budget_reached', generation: 'g1' } }}
    />,
  );
  expect(await screen.findByText(/因 Token 预算耗尽已暂停（budget_reached）/)).toBeVisible();
  expect(screen.getByText(/请联系管理员在「额度与用量」中提升额度/)).toBeVisible();
  expect(screen.queryByRole('link', { name: '前往「额度与用量」调整策略' })).toBeNull();
  expect(screen.getByText(/持续模式中提高 Token 总预算/)).toBeVisible();
});

it('reads the controller task quota block (tokens DimensionStatus + paused)', async () => {
  useAgentTeamsStore.setState({ userLevel: 3 });
  mockResource({
    status: 'paused',
    quota: {
      team: 'alpha',
      tokens: {
        used: 850,
        limit: 1000,
        remaining: 150,
        window: 'month',
        resetAt: '2027-01-01T00:00:00Z',
        softPct: 80,
        overage: 'pause',
        state: 'exceeded',
        level: 'Team/alpha',
      },
      degraded: [{ dimension: 'usage.tokens', level: 'Team/alpha', state: 'exceeded', overage: 'pause', used: 850, limit: 1000 }],
      paused: 'quota_paused',
    },
  });
  view(<TaskUsageSummary task={task({ status: 'paused', pauseReason: 'quota_paused' })} meta={{ status: 'paused' }} />);
  expect(await screen.findByText(/因额度策略暂停（quota_paused）/)).toBeVisible();
  expect(await screen.findByText(/已用 850 \/ 上限 1,000/)).toBeVisible();
  expect(screen.getByText(/850 \/ 1,000（85%）/)).toBeVisible();
  expect(screen.getByText(/预算：850 \/ 1,000（85%）/)).toBeVisible();
});

it('detects quota_paused pause reasons for task persistence', () => {
  expect(
    pauseReason({ mode: 'follow_up', state: 'quota_paused', generation: 'g1' }),
  ).toBe('quota_paused');
  expect(pauseReason(undefined, { quotaPaused: true } as TaskMetaDetail)).toBe('quota_paused');
  expect(pauseReason(undefined, { pause_reason: 'budget_reached' } as TaskMetaDetail)).toBe('budget_reached');
});
