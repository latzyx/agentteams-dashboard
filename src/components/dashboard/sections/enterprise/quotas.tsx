'use client';

import { useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Download, LoaderCircle, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { apiUrl } from '@/lib/api-base';
import {
  DIMENSION_OPTIONS,
  QuotaApiError,
  SUBJECT_KINDS,
  WINDOW_OPTIONS,
  USAGE_WINDOW_OPTIONS,
  degradedLabel,
  dimensionLabel,
  downloadText,
  fetchUsage,
  formatQuotaValue,
  formatResetAt,
  getQuotaPolicy,
  listQuotaStatuses,
  overageLabel,
  quotaActionHint,
  quotaTone,
  quotaToneColor,
  refusalRecovery,
  refusalSummary,
  resetCountdown,
  saveQuotaPolicy,
  subjectLabel,
  usageCSV,
  type QuotaLimit,
  type QuotaPolicy,
  type QuotaRefusal,
  type QuotaStatus,
  type QuotaStatusDimension,
  type QuotaSubjectKind,
  type UsageRecord,
} from '@/lib/quota-api';
import { api, errorText, Form, muted, panel, row, spread, useRefresh } from './shared';

type LimitDraft = {
  dimension: string;
  limit: string;
  window: string;
  softPct: string;
  overage: string;
  burst: string;
};

type PolicyDraft = {
  mode: 'create' | 'edit';
  subjectKind: QuotaSubjectKind;
  subjectName: string;
  revision: string;
  limits: LimitDraft[];
};

const OVERAGE_OPTIONS = [
  { value: 'warn', label: '仅提醒（warn）' },
  { value: 'throttle', label: '限流（throttle）' },
  { value: 'pause', label: '暂停任务（pause）' },
  { value: 'block', label: '拒绝（block）' },
  { value: 'degrade', label: '降级（degrade）' },
];

const WINDOW_LABELS: Record<string, string> = {
  minute: '每分钟',
  hour: '每小时',
  day: '每天（UTC）',
  month: '每月（UTC）',
  total: '累计（不重置）',
};

function emptyLimit(): LimitDraft {
  return { dimension: 'usage.tokens', limit: '', window: 'month', softPct: '80', overage: 'warn', burst: '' };
}

function draftFromPolicy(policy?: QuotaPolicy, kind: QuotaSubjectKind = 'team', name = ''): PolicyDraft {
  return {
    mode: policy ? 'edit' : 'create',
    subjectKind: policy?.subjectKind ?? kind,
    subjectName: policy?.subjectName ?? name,
    revision: String(policy?.revision ?? 0),
    limits: policy?.limits.length
      ? policy.limits.map((limit) => ({
          dimension: limit.dimension,
          limit: String(limit.limit),
          window: limit.window ?? '',
          softPct: limit.softPct !== undefined ? String(limit.softPct) : '',
          overage: limit.overage ?? '',
          burst: limit.burst !== undefined ? String(limit.burst) : '',
        }))
      : [emptyLimit()],
  };
}

function parseDraft(draft: PolicyDraft): { limits: QuotaLimit[]; revision: number } {
  const limits: QuotaLimit[] = [];
  const seen = new Set<string>();
  for (const [index, item] of draft.limits.entries()) {
    const dimension = item.dimension.trim();
    if (!dimension) throw new Error(`第 ${index + 1} 条限额缺少维度`);
    if (seen.has(dimension)) throw new Error(`维度重复：${dimensionLabel(dimension)}`);
    seen.add(dimension);
    const limit = Number(item.limit);
    if (!Number.isFinite(limit) || limit <= 0 || !Number.isInteger(limit)) {
      throw new Error(`第 ${index + 1} 条限额必须是大于 0 的整数`);
    }
    const limitItem: QuotaLimit = { dimension, limit };
    if (item.window) limitItem.window = item.window;
    if (item.softPct.trim()) {
      const softPct = Number(item.softPct);
      if (!Number.isFinite(softPct) || softPct < 0 || softPct > 100) {
        throw new Error(`第 ${index + 1} 条软限百分比必须在 0 到 100 之间`);
      }
      limitItem.softPct = softPct;
    }
    if (item.overage) limitItem.overage = item.overage;
    if (item.burst.trim()) {
      const burst = Number(item.burst);
      if (!Number.isFinite(burst) || burst < 0 || !Number.isInteger(burst)) {
        throw new Error(`第 ${index + 1} 条突发上限必须是大于等于 0 的整数`);
      }
      limitItem.burst = burst;
    }
    limits.push(limitItem);
  }
  if (!limits.length) throw new Error('至少需要一条额度限额');
  const revision = draft.revision.trim() === '' ? 0 : Number(draft.revision);
  if (!Number.isFinite(revision) || revision < 0 || !Number.isInteger(revision)) {
    throw new Error('策略 revision 必须是非负整数');
  }
  return { limits, revision };
}

function toneForDimension(item: QuotaStatusDimension) {
  return quotaTone(item.percent, item.softPct ?? 80);
}

function DimBadge({ item }: { item: QuotaStatusDimension }) {
  if (item.state === 'hard' || item.state === 'blocked' || item.state === 'exceeded' || item.percent >= 100) {
    return <Badge variant="destructive">已超限</Badge>;
  }
  if (item.state === 'soft' || item.state === 'warn' || item.state === 'warning' || item.percent >= (item.softPct ?? 80)) {
    return (
      <Badge variant="outline" className="border-orange-500/40 text-orange-700 dark:text-orange-300">
        接近上限
      </Badge>
    );
  }
  return <Badge variant="outline">正常</Badge>;
}

function DimensionRow({ item }: { item: QuotaStatusDimension }) {
  const tone = toneForDimension(item);
  const percent = Math.min(100, Math.max(0, item.percent));
  return (
    <div className="space-y-1.5 rounded-lg border p-3" data-tone={tone}>
      <div className={spread + ' gap-2'}>
        <div className="min-w-0">
          <span className="font-medium">{dimensionLabel(item.dimension)}</span>
          <code className={muted + ' ml-2 text-xs'}>{item.dimension}</code>
        </div>
        <div className={row + ' gap-1.5'}>
          <DimBadge item={item} />
        </div>
      </div>
      <div
        role="progressbar"
        aria-label={`${dimensionLabel(item.dimension)} 已用额度`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(item.percent)}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className={`h-full rounded-full ${quotaToneColor[tone]}`} style={{ width: percent + '%' }} />
      </div>
      <div className={spread + ' flex-wrap text-xs text-muted-foreground'}>
        <span className="tabular-nums">
          已用 {formatQuotaValue(item.used, item.dimension)} / 上限{' '}
          {item.limit > 0 ? formatQuotaValue(item.limit, item.dimension) : '未设置'}（
          {item.percent.toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%）
        </span>
        <span>
          剩余 {formatQuotaValue(item.remaining, item.dimension)} · 窗口{' '}
          {WINDOW_LABELS[item.window ?? ''] ?? item.window ?? '默认'} · 超限动作{' '}
          {overageLabel(item.overage)}
        </span>
      </div>
      {item.resetAt && (
        <p className="text-xs text-muted-foreground">
          重置时间：{formatResetAt(item.resetAt)}
          {resetCountdown(item.resetAt) && `（${resetCountdown(item.resetAt)}）`}
        </p>
      )}
      {(item.percent >= 100 || item.state === 'hard' || item.state === 'blocked' || item.state === 'exceeded') && (
        <div
          role="alert"
          className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-xs"
        >
          <p className="font-medium text-destructive">
            额度已用尽（quota_exceeded）：维度 {item.dimension}
          </p>
          <p>
            上限 {formatQuotaValue(item.limit, item.dimension)} · 已用{' '}
            {formatQuotaValue(item.used, item.dimension)} · 重置时间 {formatResetAt(item.resetAt)}
            {item.action ? ` · 动作 ${overageLabel(item.action)}` : ''}
          </p>
          <p className="text-muted-foreground">{quotaActionHint(item.action)}</p>
        </div>
      )}
    </div>
  );
}

function RefusalBanner({ refusal, onClose }: { refusal: QuotaRefusal; onClose?: () => void }) {
  return (
    <section
      role="alert"
      aria-label="额度拒绝原因"
      className="space-y-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm"
    >
      <div className={spread}>
        <h2 className="font-semibold text-destructive">请求被额度策略拒绝（{refusal.code}）</h2>
        {onClose && (
          <Button size="sm" variant="ghost" onClick={onClose}>
            关闭
          </Button>
        )}
      </div>
      <p>{refusal.message}</p>
      {refusalSummary(refusal) && <p className="text-xs text-muted-foreground">{refusalSummary(refusal)}</p>}
      <p className="text-xs">
        <span className="font-medium">恢复方式：</span>
        {refusalRecovery(refusal)}
      </p>
    </section>
  );
}

function UsageFilter({
  value,
  onChange,
}: {
  value: { dimension: string; window: string; from: string; to: string; subject: string };
  onChange: (_next: typeof value) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <label className="block">
        主体
        <Input
          aria-label="用量主体筛选"
          placeholder="例如 team/alpha"
          value={value.subject}
          onChange={(e) => onChange({ ...value, subject: e.target.value })}
        />
      </label>
      <label className="block">
        维度
        <NativeSelect
          aria-label="用量维度筛选"
          className="mt-1 w-full rounded-md border bg-background p-2"
          value={value.dimension}
          onChange={(e) => onChange({ ...value, dimension: e.target.value })}
        >
          {DIMENSION_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="block">
        窗口
        <NativeSelect
          aria-label="用量窗口筛选"
          className="mt-1 w-full rounded-md border bg-background p-2"
          value={value.window}
          onChange={(e) => onChange({ ...value, window: e.target.value })}
        >
          {USAGE_WINDOW_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="block">
        开始时间
        <Input
          aria-label="用量开始时间"
          type="datetime-local"
          value={value.from}
          onChange={(e) => onChange({ ...value, from: e.target.value })}
        />
      </label>
      <label className="block">
        结束时间
        <Input
          aria-label="用量结束时间"
          type="datetime-local"
          value={value.to}
          onChange={(e) => onChange({ ...value, to: e.target.value })}
        />
      </label>
    </div>
  );
}

function UsageTable({ records }: { records: UsageRecord[] }) {
  if (!records.length) return <p className={muted}>当前筛选条件下暂无用量记录。</p>;
  return (
    <div className="overflow-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b text-muted-foreground">
            <th className="py-2 pr-4 font-medium">主体</th>
            <th className="py-2 pr-4 font-medium">维度</th>
            <th className="py-2 pr-4 font-medium">窗口 / 周期</th>
            <th className="py-2 pr-4 font-medium">用量</th>
            <th className="py-2 pr-4 font-medium">重置时间</th>
            <th className="py-2 font-medium">更新时间</th>
          </tr>
        </thead>
        <tbody>
          {records.map((item, index) => (
            <tr key={index} className="border-b last:border-0">
              <td className="py-2 pr-4">
                {item.subjectName ? (
                  <>
                    {subjectLabel(item.subjectKind ?? 'team')} · {item.subjectName}
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td className="py-2 pr-4">
                {dimensionLabel(item.dimension)}
                <code className={muted + ' block text-xs'}>{item.dimension}</code>
              </td>
              <td className="py-2 pr-4">{item.window ?? '—'}{item.period ? ` · ${item.period}` : ''}</td>
              <td className="py-2 pr-4 tabular-nums">{formatQuotaValue(item.quantity, item.dimension)}</td>
              <td className="py-2 pr-4 text-xs">{formatResetAt(item.resetAt)}</td>
              <td className="py-2 text-xs">{formatResetAt(item.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Quotas() {
  const userLevel = useAgentTeamsStore((s) => s.userLevel);
  const admin = userLevel >= 3;
  const refresh = useRefresh();
  const [tab, setTab] = useState<QuotaSubjectKind>('team');
  const [draft, setDraft] = useState<PolicyDraft>();
  const [refusal, setRefusal] = useState<QuotaRefusal>();
  const [loadingPolicy, setLoadingPolicy] = useState<string>();
  const [filter, setFilter] = useState({ dimension: '', window: '', from: '', to: '', subject: '' });

  // The controller exposes per-subject quota status (no list-all endpoint), so
  // subjects are discovered from the existing enterprise/directory surfaces.
  const directoryQuery = useQuery({
    queryKey: ['agentteams-enterprise', 'quota-subjects', admin ? 'admin' : 'scoped'],
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }): Promise<Record<QuotaSubjectKind, string[]>> => {
      if (!admin) {
        // Scoped callers cannot read the admin-only enterprise resources or
        // humans directory; derive their readable subjects from /me plus the
        // caller-scoped endpoints list. The Controller enforces the scope.
        const [me, endpoints] = await Promise.all([
          api<{ name?: string; accessibleTeams?: string[]; accessibleWorkers?: string[] }>(
            'me',
            'GET',
            undefined,
            signal,
          ),
          api<{ name: string }[]>('endpoints', 'GET', undefined, signal).catch(() => []),
        ]);
        return {
          org: [],
          team: Array.isArray(me.accessibleTeams)
            ? me.accessibleTeams.filter((name): name is string => typeof name === 'string')
            : [],
          human: typeof me.name === 'string' && me.name ? [me.name] : [],
          worker: Array.isArray(me.accessibleWorkers)
            ? me.accessibleWorkers.filter((name): name is string => typeof name === 'string')
            : [],
          endpoint: Array.isArray(endpoints)
            ? endpoints
                .filter((item) => item && typeof item.name === 'string')
                .map((item) => item.name)
                .sort((a, b) => a.localeCompare(b))
            : [],
        };
      }
      const [resources, endpoints, humans] = await Promise.all([
        api<{ teams?: string[]; workers?: { name: string }[] }>('resources', 'GET', undefined, signal).catch(() => undefined),
        api<{ name: string }[]>('endpoints', 'GET', undefined, signal).catch(() => undefined),
        fetch(apiUrl('/api/agentteams/humans/'), { cache: 'no-store', signal })
          .then(async (response) => {
            if (!response.ok) return [];
            const payload = (await response.json()) as unknown;
            const list = Array.isArray(payload)
              ? payload
              : payload && typeof payload === 'object' && Array.isArray((payload as { humans?: unknown }).humans)
                ? (payload as { humans: unknown[] }).humans
                : [];
            return list
              .map((item) =>
                item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string'
                  ? (item as { name: string }).name
                  : '',
              )
              .filter(Boolean);
          })
          .catch(() => [] as string[]),
      ]);
      return {
        org: ['default'],
        team: Array.isArray(resources?.teams) ? resources.teams.filter((name) => typeof name === 'string') : [],
        human: humans,
        worker: Array.isArray(resources?.workers)
          ? resources.workers.map((worker) => worker?.name).filter(Boolean)
          : [],
        endpoint: Array.isArray(endpoints)
          ? endpoints
              .filter((item) => item && typeof item.name === 'string')
              .map((item) => item.name)
              .sort((a, b) => a.localeCompare(b))
          : [],
      };
    },
  });

  const subjects = useMemo(
    () => directoryQuery.data ?? { org: ['default'], team: [], human: [], worker: [], endpoint: [] },
    [directoryQuery.data],
  );
  const activeNames = useMemo(() => subjects[tab] ?? [], [subjects, tab]);
  const statusQueries = useQueries({
    queries: activeNames.map((name) => ({
      queryKey: ['agentteams-enterprise', 'quota-status', tab, name],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        listQuotaStatuses({ subjectKind: tab, subjectName: name }, signal),
      retry: false,
      staleTime: 10_000,
      refetchOnWindowFocus: false,
    })),
  });
  const statusByName = useMemo(() => {
    const map = new Map<string, QuotaStatus>();
    statusQueries.forEach((query, index) => {
      const status = query.data?.[0];
      if (status) map.set(status.subjectName || activeNames[index], status);
    });
    return map;
  }, [statusQueries, activeNames]);
  const statusError = statusQueries.find((query) => query.error)?.error;
  const quotaUnavailable =
    statusError instanceof QuotaApiError && (statusError.status === 404 || statusError.status === 405 || statusError.status === 400);

  const usageEnabled = admin || !!filter.subject.trim();
  const usageQuery = useQuery({
    queryKey: ['agentteams-enterprise', 'quota-usage', filter],
    enabled: usageEnabled,
    queryFn: ({ signal }) =>
      fetchUsage(
        {
          subject: filter.subject.trim() || undefined,
          dimension: filter.dimension || undefined,
          window: filter.window || undefined,
          from: filter.from ? new Date(filter.from).toISOString() : undefined,
          to: filter.to ? new Date(filter.to).toISOString() : undefined,
        },
        signal,
      ),
    retry: false,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  const loading =
    directoryQuery.isFetching ||
    statusQueries.some((query) => query.isFetching) ||
    usageQuery.isFetching;
  const queryError =
    (directoryQuery.error instanceof Error && directoryQuery.error) ||
    (statusError instanceof Error && !quotaUnavailable ? statusError : null) ||
    (usageQuery.error instanceof Error && !(usageQuery.error instanceof QuotaApiError && usageQuery.error.status === 404)
      ? usageQuery.error
      : null);

  const activeRefusal =
    refusal ??
    (queryError instanceof QuotaApiError ? queryError.refusal : undefined);

  const openPolicy = async (kind: QuotaSubjectKind, name: string) => {
    const key = kind + ':' + name;
    setLoadingPolicy(key);
    try {
      const policy = await getQuotaPolicy(kind, name);
      setDraft(draftFromPolicy(policy ?? undefined, kind, name));
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setLoadingPolicy(undefined);
    }
  };

  const savePolicy = async () => {
    if (!draft) return;
    const name = draft.subjectName.trim();
    if (!name) throw new Error('请填写主体名称');
    const parsed = parseDraft(draft);
    try {
      const saved = await saveQuotaPolicy(draft.subjectKind, name, parsed);
      setDraft(undefined);
      setRefusal(undefined);
      toast.success('额度策略已保存，变更已写入操作审计');
      if (saved) toast.message(`新版本 revision：${saved.revision}`);
      await refresh();
    } catch (error) {
      if (error instanceof QuotaApiError && error.refusal) {
        setRefusal(error.refusal);
        const parts = [error.message, refusalSummary(error.refusal), refusalRecovery(error.refusal)].filter(Boolean);
        throw new Error(parts.join(' · '));
      }
      if (error instanceof QuotaApiError && error.message) {
        setRefusal({
          code: error.status === 409 ? 'revision_conflict' : 'quota_error',
          message: error.message,
        });
      }
      throw error;
    }
  };

  const exportUsage = () => {
    const records = usageQuery.data ?? [];
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`quota-usage-${stamp}.csv`, usageCSV(records));
    toast.success('用量数据已导出');
  };

  const renderTab = (kind: QuotaSubjectKind) => {
    const names = subjects[kind] ?? [];
    return (
      <div className="space-y-4">
        <div className={spread}>
          <p className={muted}>
            {subjectLabel(kind)}额度与当前用量。策略变更携带 revision 乐观锁，并写入操作审计。
          </p>
          {admin && (
            <Button size="sm" onClick={() => setDraft(draftFromPolicy(undefined, kind))}>
              <Plus />
              新建策略
            </Button>
          )}
        </div>
        {quotaUnavailable && (
          <div role="status" className={panel + ' space-y-1 p-4'}>
            <p className="font-medium">额度功能未启用或尚未部署</p>
            <p className={muted}>
              Controller 需设置 <code>AGENTTEAMS_QUOTA_ENABLED=1</code> 后重启，并确认已注册{' '}
              <code>/api/v1/quotas</code> 与 <code>/api/v1/usage</code> 路由（默认关闭）。
            </p>
          </div>
        )}
        {names.length === 0 ? (
          <div className={panel + ' p-6 text-center text-muted-foreground'}>
            {admin
              ? `尚未发现可配置的${subjectLabel(kind)}主体；仍可使用「新建策略」按名称创建。`
              : `你的权限范围内没有可读取的${subjectLabel(kind)}主体。`}
          </div>
        ) : (
          <div className="space-y-4">
            {names.map((name, index) => {
              const status = statusByName.get(name);
              const query = statusQueries[index];
              const activeDegraded = status?.degraded ?? [];
              const hasLimits = !!status?.dimensions.length;
              const key = kind + ':' + name;
              return (
                <section key={name} className={panel + ' space-y-3 p-4'} aria-label={`${subjectLabel(kind)} ${name} 额度`}>
                  <div className={spread + ' flex-wrap gap-2'}>
                    <div className="min-w-0">
                      <h3 className="font-semibold">
                        {subjectLabel(kind)} · <span className="break-all">{name}</span>
                      </h3>
                      <p className={muted}>
                        {hasLimits ? '生效额度来自组织/团队/主体策略链（最严者生效）' : '尚未配置生效额度策略'}
                      </p>
                    </div>
                    <div className={row + ' gap-2'}>
                      {activeDegraded.map((item) => (
                        <Badge key={item.dimension} variant="outline" className="border-orange-500/40 text-orange-700 dark:text-orange-300">
                          {dimensionLabel(item.dimension)} · {degradedLabel(item.state)}
                        </Badge>
                      ))}
                      {!hasLimits && !query?.isLoading && <Badge variant="outline">0 项生效限额</Badge>}
                      {admin && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={loadingPolicy === key}
                          onClick={() => void openPolicy(kind, name)}
                        >
                          <Pencil />
                          {hasLimits ? '编辑策略' : '配置额度'}
                        </Button>
                      )}
                    </div>
                  </div>
                  {status?.dimensions.length ? (
                    <div className="grid gap-3 lg:grid-cols-2">
                      {status.dimensions.map((item) => (
                        <DimensionRow key={item.dimension} item={item} />
                      ))}
                    </div>
                  ) : query?.isLoading ? (
                    <p className={muted}>正在读取额度状态…</p>
                  ) : (
                    <p className={muted}>暂无该主体的额度状态数据。</p>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 pb-6 text-sm">
      <div className={row + ' justify-end'}>
        {!admin && (
          <Badge variant="outline">只读视图 · 仅可查看授权范围内主体，策略修改仅管理员可用</Badge>
        )}
        <Button size="sm" variant="outline" disabled={loading} onClick={() => void refresh()}>
          <RefreshCw className={loading ? 'animate-spin' : ''} />
          刷新
        </Button>
      </div>

      {activeRefusal && <RefusalBanner refusal={activeRefusal} onClose={refusal ? () => setRefusal(undefined) : undefined} />}
      {queryError && (
        <p role="alert" className="p-4 text-destructive">
          {queryError.message}
        </p>
      )}

      <div className={panel + ' p-4'}>
        <p className={muted}>
          管理组织、团队、用户、Agent 与 Endpoint 的额度策略与已用/上限。软限预警色：绿 &lt; 软限 85% · 黄 ≥ 软限
          85% · 橙 ≥ 软限 · 红 ≥ 100%。窗口按 UTC 自然周期重置。
        </p>
        {!admin && (
          <p className={muted + ' mt-1'}>
            当前为非管理员只读视图：仅展示授权范围内的团队 / Agent / 本人主体；用量明细需填写有权限的主体。
          </p>
        )}
      </div>

      <Tabs value={tab} onValueChange={(value) => setTab(value as QuotaSubjectKind)}>
        <TabsList>
          {SUBJECT_KINDS.map((kind) => (
            <TabsTrigger key={kind.id} value={kind.id}>
              {kind.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {SUBJECT_KINDS.map((kind) => (
          <TabsContent key={kind.id} value={kind.id} className="mt-4">
            {renderTab(kind.id)}
          </TabsContent>
        ))}
      </Tabs>

      <section className={panel + ' space-y-4 p-4'} aria-label="用量明细">
        <div className={spread + ' flex-wrap gap-2'}>
          <h2 className="font-semibold">用量明细</h2>
          <Button size="sm" variant="outline" onClick={exportUsage} disabled={!usageQuery.data?.length}>
            <Download />
            导出 CSV
          </Button>
        </div>
        <UsageFilter value={filter} onChange={setFilter} />
        {!usageEnabled ? (
          <p className={muted}>请输入有权限的主体（例如 team/alpha）后查询用量。</p>
        ) : usageQuery.error instanceof QuotaApiError && (usageQuery.error.status === 404 || usageQuery.error.status === 405) ? (
          <p className={muted}>Controller 尚未提供用量查询接口（GET /api/v1/usage），或额度功能未启用。</p>
        ) : usageQuery.isLoading ? (
          <p className={muted}>正在加载用量…</p>
        ) : (
          <UsageTable records={usageQuery.data ?? []} />
        )}
      </section>

      {loading && (
        <span role="status" className={row + ' text-muted-foreground'}>
          <LoaderCircle className="animate-spin size-4" />
          正在更新…
        </span>
      )}

      {draft && (
        <Form
          key={draft.mode + ':' + draft.subjectKind + ':' + draft.subjectName + ':' + draft.revision}
          wide
          title={draft.mode === 'create' ? '新建额度策略' : `编辑额度策略 · ${subjectLabel(draft.subjectKind)} ${draft.subjectName}`}
          close={() => setDraft(undefined)}
          submit="保存策略"
          disabled={!admin}
          save={savePolicy}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              主体类型 *
              <NativeSelect
                aria-label="主体类型"
                className="mt-1 w-full rounded-md border bg-background p-2"
                value={draft.subjectKind}
                disabled={draft.mode === 'edit'}
                onChange={(e) => setDraft({ ...draft, subjectKind: e.target.value as QuotaSubjectKind })}
              >
                {SUBJECT_KINDS.map((kind) => (
                  <option key={kind.id} value={kind.id}>
                    {kind.label}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="block">
              主体名称 *
              <Input
                aria-label="主体名称"
                required
                value={draft.subjectName}
                disabled={draft.mode === 'edit'}
                placeholder="例如 alpha 或 coder-1（新建时 revision 为 0）"
                onChange={(e) => setDraft({ ...draft, subjectName: e.target.value })}
              />
            </label>
          </div>
          <div className="space-y-1 rounded-lg border border-dashed p-3">
            <p className="font-medium">
              策略版本 revision：<code>{draft.revision || '0'}</code>
            </p>
            <p className={muted}>
              保存时携带当前 revision 做乐观锁校验；若其他管理员已修改，将返回 409 冲突并需要刷新后重试。策略修改会写入
              GET /api/v1/audit 操作审计。
            </p>
          </div>
          <fieldset className="space-y-3">
            <legend className="font-medium">额度限额</legend>
            {draft.limits.map((item, index) => (
              <div key={index} className="space-y-2 rounded-lg border p-3">
                <div className={spread}>
                  <span className="font-medium">限额 {index + 1}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    disabled={draft.limits.length <= 1}
                    onClick={() =>
                      setDraft({ ...draft, limits: draft.limits.filter((_, i) => i !== index) })
                    }
                  >
                    <Trash2 />
                    移除
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="block">
                    维度 *
                    <NativeSelect
                      aria-label={`限额 ${index + 1} 维度`}
                      className="mt-1 w-full rounded-md border bg-background p-2"
                      value={item.dimension}
                      onChange={(e) => {
                        const limits = [...draft.limits];
                        limits[index] = { ...item, dimension: e.target.value };
                        setDraft({ ...draft, limits });
                      }}
                    >
                      {DIMENSION_OPTIONS.filter((option) => option.id).map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}（{option.id}）
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  <label className="block">
                    上限 *
                    <Input
                      aria-label={`限额 ${index + 1} 上限`}
                      type="number"
                      min={0}
                      step={1}
                      value={item.limit}
                      onChange={(e) => {
                        const limits = [...draft.limits];
                        limits[index] = { ...item, limit: e.target.value };
                        setDraft({ ...draft, limits });
                      }}
                    />
                  </label>
                  <label className="block">
                    窗口
                    <NativeSelect
                      aria-label={`限额 ${index + 1} 窗口`}
                      className="mt-1 w-full rounded-md border bg-background p-2"
                      value={item.window}
                      onChange={(e) => {
                        const limits = [...draft.limits];
                        limits[index] = { ...item, window: e.target.value };
                        setDraft({ ...draft, limits });
                      }}
                    >
                      {WINDOW_OPTIONS.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  <label className="block">
                    软限预警百分比（softPct）
                    <Input
                      aria-label={`限额 ${index + 1} 软限百分比`}
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={item.softPct}
                      onChange={(e) => {
                        const limits = [...draft.limits];
                        limits[index] = { ...item, softPct: e.target.value };
                        setDraft({ ...draft, limits });
                      }}
                    />
                  </label>
                  <label className="block">
                    超限动作
                    <NativeSelect
                      aria-label={`限额 ${index + 1} 超限动作`}
                      className="mt-1 w-full rounded-md border bg-background p-2"
                      value={item.overage}
                      onChange={(e) => {
                        const limits = [...draft.limits];
                        limits[index] = { ...item, overage: e.target.value };
                        setDraft({ ...draft, limits });
                      }}
                    >
                      {OVERAGE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                  <label className="block">
                    突发上限（burst，可选）
                    <Input
                      aria-label={`限额 ${index + 1} 突发上限`}
                      type="number"
                      min={0}
                      step={1}
                      value={item.burst}
                      onChange={(e) => {
                        const limits = [...draft.limits];
                        limits[index] = { ...item, burst: e.target.value };
                        setDraft({ ...draft, limits });
                      }}
                    />
                  </label>
                </div>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setDraft({ ...draft, limits: [...draft.limits, emptyLimit()] })}
            >
              <Plus />
              添加限额
            </Button>
          </fieldset>
        </Form>
      )}
    </div>
  );
}
