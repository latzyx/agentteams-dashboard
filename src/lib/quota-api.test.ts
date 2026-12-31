import { describe, expect, it } from 'vitest';
import {
  buildStatusQuery,
  buildUsageQuery,
  formatQuotaValue,
  normalizePolicyList,
  normalizeStatusList,
  normalizeUsageList,
  parseQuotaRefusal,
  quotaActionHint,
  quotaTone,
  refusalRecovery,
  refusalSummary,
  taskUsageInfo,
  usageCSV,
} from './quota-api';

describe('quota API normalization', () => {
  it('accepts list, wrapper and single-policy payloads', () => {
    const policy = {
      subject: { kind: 'Team', name: 'alpha' },
      revision: 7,
      limits: [
        { dimension: 'usage.tokens', limit: 1_000_000, window: 'month', softPct: 80, overage: 'pause', burst: 1000 },
      ],
    };
    const list = normalizePolicyList({ policies: [policy] });
    expect(list).toEqual([
      {
        subjectKind: 'team',
        subjectName: 'alpha',
        revision: 7,
        updatedAt: undefined,
        updatedBy: undefined,
        limits: [
          {
            dimension: 'usage.tokens',
            limit: 1_000_000,
            window: 'month',
            softPct: 80,
            overage: 'pause',
            burst: 1000,
          },
        ],
      },
    ]);
    expect(normalizePolicyList(policy)[0].subjectName).toBe('alpha');
    expect(normalizePolicyList({ items: [] })).toEqual([]);
  });

  it('normalizes statuses with computed remaining/percent and degraded map', () => {
    const statuses = normalizeStatusList({
      statuses: [
        {
          subjectKind: 'team',
          subjectName: 'alpha',
          degraded: [{ dimension: 'usage.tokens', state: 'soft' }],
          dimensions: [
            { dimension: 'usage.tokens', used: 850, limit: 1000, window: 'month', resetAt: '2027-01-01T00:00:00Z' },
          ],
        },
      ],
    });
    expect(statuses).toHaveLength(1);
    expect(statuses[0].degraded).toEqual([{ dimension: 'usage.tokens', state: 'soft' }]);
    expect(statuses[0].dimensions[0]).toMatchObject({
      used: 850,
      limit: 1000,
      remaining: 150,
      percent: 85,
      state: 'soft',
      window: 'month',
      resetAt: '2027-01-01T00:00:00Z',
    });
  });

  it('normalizes usage records from groups and records', () => {
    const records = normalizeUsageList({
      groups: [
        { subject: { kind: 'worker', name: 'coder-1' }, dimension: 'usage.tokens', quantity: 42, period: '2026-12' },
        { subjectKind: 'human', subjectName: 'alice', dimension: 'usage.llmRequests', used: '3' },
      ],
    });
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ subjectKind: 'worker', subjectName: 'coder-1', quantity: 42 });
    expect(records[1]).toMatchObject({ subjectKind: 'human', subjectName: 'alice', quantity: 3 });
    expect(usageCSV(records)).toContain('worker,coder-1,usage.tokens');
  });

  it('builds query strings for status and usage', () => {
    expect(buildStatusQuery({ subjectKind: 'team', subjectName: 'alpha' })).toBe(
      '?subject=team%2Falpha',
    );
    expect(buildUsageQuery({ subjectKind: 'team', subjectName: 'alpha', dimension: 'usage.tokens', groupBy: 'day' })).toBe(
      '?subject=team%2Falpha&dimension=usage.tokens&groupBy=day',
    );
  });

  it('parses structured quota_exceeded errors and recovery hints', () => {
    const refusal = parseQuotaRefusal({
      error: 'quota exceeded',
      code: 'quota_exceeded',
      dimension: 'usage.tokens',
      limit: 1000,
      used: 1200,
      window: 'month',
      resetAt: '2027-01-01T00:00:00Z',
      action: 'contact_admin',
    });
    expect(refusal).toMatchObject({
      code: 'quota_exceeded',
      dimension: 'usage.tokens',
      limit: 1000,
      used: 1200,
      action: 'contact_admin',
    });
    expect(refusalSummary(refusal!)).toContain('usage.tokens');
    expect(refusalSummary(refusal!)).toContain('重置时间');
    expect(refusalRecovery(refusal!)).toContain('管理员');
    expect(quotaActionHint('cleanup')).toContain('清理');
    expect(parseQuotaRefusal({ error: 'plain error' })).toBeUndefined();
  });

  it('formats sizes and soft-limit tones', () => {
    expect(formatQuotaValue(1536, 'storage.gitMirrorBytes')).toBe('1.5 KiB');
    expect(formatQuotaValue(1_500_000, 'usage.tokens')).toBe('1.5M');
    expect([0, 60, 70, 80, 100].map((p) => quotaTone(p, 80))).toEqual(['green', 'green', 'yellow', 'orange', 'red']);
  });
});

describe('task usage projection', () => {
  it('reads camelCase usage and quotaPaused from task detail', () => {
    const info = taskUsageInfo({
      usage: { tokens: 900, inputTokens: 600, outputTokens: 300, requests: 4, toolCalls: 2 },
      quota: { dimension: 'usage.tokens', limit: 1000, used: 900, resetAt: '2027-01-01T00:00:00Z', action: 'upgrade' },
    });
    expect(info).toMatchObject({
      tokens: 900,
      inputTokens: 600,
      outputTokens: 300,
      requests: 4,
      toolCalls: 2,
      limit: 1000,
      warning: true,
      exceeded: false,
      quotaPaused: false,
    });
    expect(info?.percent).toBe(90);
    expect(info?.detail?.action).toBe('upgrade');
  });

  it('detects quota_paused and budget_reached pause reasons', () => {
    const quotaPaused = taskUsageInfo(
      { status: 'paused', quotaPaused: { reason: 'quota_paused', dimension: 'concurrency.activeMainTasks', limit: 2, used: 2 } },
      { status: 'paused' },
    );
    expect(quotaPaused?.quotaPaused).toBe(true);
    expect(quotaPaused?.pauseReason).toBe('quota_paused');
    expect(quotaPaused?.detail?.dimension).toBe('concurrency.activeMainTasks');

    const budget = taskUsageInfo(
      { persist: { state: 'budget_reached', tokensUsed: 1200, maxTokens: 1000 } },
      { status: 'paused', persistState: 'budget_reached' },
    );
    expect(budget?.quotaPaused).toBe(true);
    expect(budget?.pauseReason).toBe('budget_reached');
    expect(budget?.exceeded).toBe(true);

    expect(taskUsageInfo({ title: 'no usage' })).toBeNull();
  });
});
