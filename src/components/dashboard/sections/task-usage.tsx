'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Clock, Coins } from 'lucide-react';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { apiUrl, extractErrorDetail } from '@/lib/api-base';
import {
  compactNumber,
  formatQuotaValue,
  formatResetAt,
  percentValue,
  quotaActionHint,
  quotaTone,
  quotaToneColor,
  resetCountdown,
  taskUsageInfo,
  type TaskUsageInfo,
} from '@/lib/quota-api';
import type { BoardTask } from '@/hooks/use-task-board';
import type { TaskMetaDetail } from './task-detail-sheet';
import { Badge } from '@/components/ui/badge';

const RING_COLORS: Record<string, string> = {
  green: '#32835e',
  yellow: '#d5ad05',
  orange: '#e77c17',
  red: '#d33d3d',
};

export function useTaskResource(taskId: string, teamId?: string, enabled = true) {
  return useQuery({
    queryKey: ['task-resource', taskId, teamId ?? ''],
    enabled,
    retry: false,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<unknown | null> => {
      const query = teamId ? `?team=${encodeURIComponent(teamId)}` : '';
      const response = await fetch(apiUrl(`/api/agentteams/tasks/${encodeURIComponent(taskId)}${query}`), {
        cache: 'no-store',
        signal,
      });
      // Older controllers do not expose the task resource view; hide quietly.
      if (response.status === 404 || response.status === 405) return null;
      if (!response.ok) throw new Error(await extractErrorDetail(response, '任务用量暂时无法读取'));
      return response.json();
    },
  });
}

function Ring({ percent, tone, size = 16 }: { percent?: number; tone: string; size?: number }) {
  const value = percent === undefined ? 0 : Math.max(0, Math.min(100, percent));
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      strokeWidth={2.25}
      style={{ color: RING_COLORS[tone] }}
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="10.45" className="stroke-border" />
      {value > 0 && (
        <circle
          cx="12"
          cy="12"
          r="10.45"
          transform="rotate(-90 12 12)"
          stroke="currentColor"
          strokeLinecap="round"
          pathLength="100"
          strokeDasharray={`${value} 100`}
        />
      )}
    </svg>
  );
}

function usageLabel(info: TaskUsageInfo): string {
  const parts: string[] = [];
  if (info.tokens !== undefined) parts.push(`${compactNumber(info.tokens)} tokens`);
  if (info.requests !== undefined) parts.push(`${compactNumber(info.requests)} 次调用`);
  if (info.toolCalls !== undefined) parts.push(`${compactNumber(info.toolCalls)} 次工具调用`);
  if (info.cost !== undefined) parts.push(`成本 ${compactNumber(info.cost)}`);
  if (info.percent !== undefined) parts.push(`${info.percent.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%`);
  return parts.join(' · ') || '暂无用量数据';
}

function WarningBadge({ info }: { info: TaskUsageInfo }) {
  if (info.quotaPaused || info.exceeded) {
    return <Badge variant="destructive">额度已用尽</Badge>;
  }
  if (info.warning) {
    return (
      <Badge variant="outline" className="border-orange-500/40 text-orange-700 dark:text-orange-300">
        额度预警
      </Badge>
    );
  }
  return null;
}

/**
 * Compact task usage indicator for the task list / card rows. Ring colors use
 * the same green/yellow/orange/red scale as the chat context usage ring.
 */
export function TaskUsageIndicator({
  info,
  compact = true,
}: {
  info: TaskUsageInfo | null;
  compact?: boolean;
}) {
  if (!info) return null;
  const tone = quotaTone(info.percent ?? 0, info.softPct ?? 80);
  const label = usageLabel(info);
  const aria = `${info.quotaPaused ? '额度已暂停' : info.warning ? '额度预警' : '任务用量'}：${label}`;
  return (
    <span
      className="inline-flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
      title={`${aria}${info.detail?.resetAt ? ' · 重置时间 ' + formatResetAt(info.detail.resetAt) : ''}`}
      aria-label={aria}
    >
      <Ring percent={info.percent} tone={tone} size={14} />
      <span className="tabular-nums">{compact ? label : label}</span>
      <WarningBadge info={info} />
    </span>
  );
}

const REASON_LABELS: Record<string, string> = {
  quota_paused: '因额度策略暂停（quota_paused）',
  budget_reached: 'Token 预算已用完（budget_reached）',
};

export function TaskUsageSummary({ task, meta }: { task: BoardTask; meta?: TaskMetaDetail }) {
  const level = useAgentTeamsStore((s) => s.userLevel);
  const resource = useTaskResource(task.runId, task.teamId);
  const fromDetail = taskUsageInfo(resource.data, {
    source: 'detail',
    status: meta?.status ?? task.status,
    pauseReason: task.pauseReason ?? meta?.pause_reason,
    persistState: meta?.persist?.state,
  });
  const fromTask = taskUsageInfo(task, {
    source: 'index',
    status: task.status,
    pauseReason: task.pauseReason,
  });
  const fromMeta = taskUsageInfo(meta, {
    source: 'meta',
    status: meta?.status ?? task.status,
    pauseReason: meta?.pause_reason ?? meta?.pauseReason,
    persistState: meta?.persist?.state,
  });
  const info = fromDetail ?? fromTask ?? fromMeta;
  if (!info) return null;
  const tone = quotaTone(info.percent ?? 0, info.softPct ?? 80);
  const pausedReason = info.pauseReason ?? task.pauseReason ?? meta?.persist?.state;
  const pauseLabel = pausedReason ? REASON_LABELS[pausedReason] ?? pausedReason : '任务已暂停';
  const detail = info.detail;
  const limitUsed = detail?.used ?? info.tokens;
  const limit = detail?.limit ?? info.limit;
  const percent =
    info.percent ?? (limit && limitUsed !== undefined ? percentValue(limitUsed, limit) : undefined);
  return (
    <section aria-label="任务额度与用量" className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Coins className="size-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="font-semibold">额度与用量</h2>
        {info.warning && !info.quotaPaused && (
          <Badge variant="outline" className="border-orange-500/40 text-orange-700 dark:text-orange-300">
            {info.exceeded ? '已达额度' : '接近额度'}
          </Badge>
        )}
        {info.quotaPaused && <Badge variant="destructive">{pauseLabel}</Badge>}
      </div>

      {(info.tokens !== undefined ||
        info.requests !== undefined ||
        info.toolCalls !== undefined ||
        info.cost !== undefined) && (
        <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          {info.tokens !== undefined && (
            <div>
              <dt className="text-muted-foreground">Token 用量</dt>
              <dd className="font-semibold tabular-nums">{compactNumber(info.tokens)}</dd>
              {(info.inputTokens !== undefined || info.outputTokens !== undefined) && (
                <dd className="text-muted-foreground">
                  输入 {compactNumber(info.inputTokens ?? 0)} · 输出 {compactNumber(info.outputTokens ?? 0)}
                  {info.cachedTokens !== undefined ? ` · 缓存 ${compactNumber(info.cachedTokens)}` : ''}
                </dd>
              )}
            </div>
          )}
          {info.requests !== undefined && (
            <div>
              <dt className="text-muted-foreground">调用量</dt>
              <dd className="font-semibold tabular-nums">{compactNumber(info.requests)} 次</dd>
            </div>
          )}
          {info.toolCalls !== undefined && (
            <div>
              <dt className="text-muted-foreground">工具调用</dt>
              <dd className="font-semibold tabular-nums">{compactNumber(info.toolCalls)} 次</dd>
            </div>
          )}
          {info.cost !== undefined && (
            <div>
              <dt className="text-muted-foreground">估算成本</dt>
              <dd className="font-semibold tabular-nums">{compactNumber(info.cost)}</dd>
            </div>
          )}
        </dl>
      )}

      {percent !== undefined && limit !== undefined && limit > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1.5">
              <Ring percent={percent} tone={tone} size={14} />
              {labelOrDimension(detail?.dimension)}预算：{formatQuotaValue(limitUsed ?? 0, detail?.dimension)} /{' '}
              {formatQuotaValue(limit, detail?.dimension)}（
              {percent.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%）
            </span>
            {detail?.resetAt && (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <Clock className="size-3" />
                {formatResetAt(detail.resetAt)}
                {resetCountdown(detail.resetAt) && `（${resetCountdown(detail.resetAt)}）`}
              </span>
            )}
          </div>
          <div
            role="progressbar"
            aria-label="任务额度占用"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(Math.min(100, Math.max(0, percent)))}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={`h-full rounded-full ${quotaToneColor[tone]}`}
              style={{ width: Math.min(100, Math.max(0, percent)) + '%' }}
            />
          </div>
        </div>
      )}

      {info.quotaPaused && (
        <div role="alert" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs">
          <p className="font-medium text-destructive">
            {pausedReason === 'budget_reached'
              ? '任务因 Token 预算耗尽已暂停（budget_reached）'
              : '任务因额度策略已暂停（quota_paused）'}
          </p>
          {detail && (
            <p>
              {detail.dimension ? `维度 ${detail.dimension} · ` : ''}
              {detail.used !== undefined && detail.limit !== undefined
                ? `已用 ${formatQuotaValue(detail.used, detail.dimension)} / 上限 ${formatQuotaValue(detail.limit, detail.dimension)} · `
                : ''}
              {detail.resetAt ? `重置时间 ${formatResetAt(detail.resetAt)} · ` : ''}
              {detail.reason ? `原因 ${detail.reason}` : ''}
            </p>
          )}
          <p className="text-muted-foreground">
            已完成与已验收的结果会保留；提高额度策略或预算后，恢复扫描会继续派发后续步骤。当前操作会被拒绝并返回结构化
            quota_exceeded 原因。
          </p>
          <p>
            {level >= 3 ? (
              <a className="text-primary underline" href="#console/governance/quotas">
                前往「额度与用量」调整策略
              </a>
            ) : (
              '请联系管理员在「额度与用量」中提升额度，或等待窗口重置。'
            )}
            {pausedReason === 'budget_reached' && ' 若为持续模式任务，也可在本页持续模式中提高 Token 总预算并调整恢复。'}
          </p>
          {detail?.action && <p className="text-muted-foreground">{quotaActionHint(detail.action)}</p>}
        </div>
      )}

      {info.warning && !info.quotaPaused && (
        <p role="status" className="flex items-start gap-1.5 text-xs text-orange-700 dark:text-orange-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          已接近或达到额度上限（软限 {info.softPct ?? 80}%），继续执行可能被限流、暂停或拒绝；请及时调整额度或清理用量。
        </p>
      )}
    </section>
  );
}

function labelOrDimension(dimension?: string) {
  return dimension ? `${dimension} ` : '';
}
