import { apiUrl } from '@/lib/api-base';

/** Controller quota/usage endpoints exposed through the enterprise proxy. */
export const QUOTA_BASE = '/api/agentteams/enterprise/';

export type QuotaSubjectKind = 'org' | 'team' | 'human' | 'worker' | 'endpoint';
export type QuotaWindow = 'minute' | 'hour' | 'day' | 'month' | string;

export interface QuotaLimit {
  dimension: string;
  limit: number;
  window?: QuotaWindow;
  softPct?: number;
  overage?: string;
  burst?: number;
}

export interface QuotaPolicy {
  subjectKind: QuotaSubjectKind;
  subjectName: string;
  limits: QuotaLimit[];
  revision: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface QuotaDegraded {
  dimension: string;
  state: string;
}

export interface QuotaStatusDimension {
  dimension: string;
  used: number;
  limit: number;
  remaining: number;
  percent: number;
  window?: QuotaWindow;
  resetAt?: string;
  softPct?: number;
  overage?: string;
  state?: string;
  action?: string;
}

export interface QuotaStatus {
  subjectKind: QuotaSubjectKind;
  subjectName: string;
  dimensions: QuotaStatusDimension[];
  degraded: QuotaDegraded[];
  revision?: string;
  updatedAt?: string;
}

export interface UsageRecord {
  subjectKind?: QuotaSubjectKind;
  subjectName?: string;
  dimension: string;
  window?: QuotaWindow;
  period?: string;
  quantity: number;
  resetAt?: string;
  updatedAt?: string;
  raw: Record<string, unknown>;
}

export interface QuotaRefusal {
  code: string;
  message: string;
  dimension?: string;
  limit?: number;
  used?: number;
  window?: string;
  resetAt?: string;
  action?: string;
}

export class QuotaApiError extends Error {
  readonly status: number;
  readonly refusal?: QuotaRefusal;
  readonly payload?: unknown;

  constructor(message: string, status: number, refusal?: QuotaRefusal, payload?: unknown) {
    super(message);
    this.name = 'QuotaApiError';
    this.status = status;
    this.refusal = refusal;
    this.payload = payload;
  }
}

export class QuotaUsageError extends Error {}

export const SUBJECT_KINDS: { id: QuotaSubjectKind; label: string; apiAliases: string[] }[] = [
  { id: 'org', label: '组织', apiAliases: ['org', 'organization', 'orgs'] },
  { id: 'team', label: '团队', apiAliases: ['team', 'teams'] },
  { id: 'human', label: '用户', apiAliases: ['human', 'humans', 'user', 'users'] },
  { id: 'worker', label: 'Agent', apiAliases: ['worker', 'workers', 'agent', 'agents'] },
  { id: 'endpoint', label: 'Endpoint', apiAliases: ['endpoint', 'endpoints'] },
];

export const DIMENSION_OPTIONS: { id: string; label: string }[] = [
  { id: '', label: '全部维度' },
  { id: 'usage.tokens', label: 'Token 用量' },
  { id: 'usage.llmRequests', label: '模型调用次数' },
  { id: 'usage.toolCalls', label: '工具调用次数' },
  { id: 'usage.endpointInvocations', label: 'Endpoint 调用次数' },
  { id: 'usage.imMessages', label: 'IM 消息条数' },
  { id: 'concurrency.activeMainTasks', label: '进行中主任务' },
  { id: 'concurrency.activeWorkers', label: '活跃 Agent' },
  { id: 'concurrency.endpointRequests', label: 'Endpoint 在途请求' },
  { id: 'concurrency.llmInFlight', label: '模型在途请求' },
  { id: 'resources.agents', label: 'Agent 数量' },
  { id: 'resources.teams', label: '团队数量' },
  { id: 'resources.seats', label: '成员席位' },
  { id: 'storage.bytes', label: '存储总量' },
  { id: 'storage.humanWorkspaceBytes', label: '个人文件存储' },
  { id: 'storage.teamSharedBytes', label: '团队共享存储' },
  { id: 'storage.taskArtifactsBytes', label: '任务产物存储' },
  { id: 'rate.apiRequests', label: 'API 请求速率' },
];

export const WINDOW_OPTIONS: { id: string; label: string }[] = [
  { id: '', label: '默认窗口' },
  { id: 'minute', label: '每分钟' },
  { id: 'hour', label: '每小时' },
  { id: 'day', label: '每天（UTC）' },
  { id: 'month', label: '每月（UTC）' },
  { id: 'total', label: '累计（不重置）' },
];

export const USAGE_WINDOW_OPTIONS: { id: string; label: string }[] = [
  { id: '', label: '逐条事件' },
  { id: 'hour', label: '按小时聚合' },
  { id: 'day', label: '按天聚合' },
  { id: 'month', label: '按月聚合' },
];

const OVERAGE_LABELS: Record<string, string> = {
  warn: '仅提醒',
  throttle: '限流',
  pause: '暂停任务',
  block: '拒绝',
  degrade: '降级',
  queue: '排队',
  allow: '放行',
};

const DEGRADED_LABELS: Record<string, string> = {
  soft: '接近上限',
  warn: '预警',
  warning: '预警',
  hard: '已超限',
  blocked: '已阻断',
  blocked_hard: '已阻断',
  degraded: '已降级',
  exceeded: '已超限',
};

const ACTION_HINTS: Record<string, string> = {
  contact_admin: '请联系管理员提升额度或调整策略。',
  upgrade: '请升级套餐或提升配额后重试。',
  cleanup: '请清理不必要的文件、产物或镜像后重试。',
  wait: '请等待窗口重置后重试。',
  retry: '请稍后重试，或联系管理员确认额度策略。',
};

const SUBJECT_LABEL: Record<QuotaSubjectKind, string> = {
  org: '组织',
  team: '团队',
  human: '用户',
  worker: 'Agent',
  endpoint: 'Endpoint',
};

export function subjectLabel(kind: QuotaSubjectKind) {
  return SUBJECT_LABEL[kind];
}

export function normalizeSubjectKind(value: unknown): QuotaSubjectKind | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const key = value.trim().toLowerCase();
  return SUBJECT_KINDS.find((kind) => kind.apiAliases.includes(key))?.id;
}

export function dimensionLabel(dimension: string) {
  if (dimension === 'aggregate') return '聚合分组';
  return DIMENSION_OPTIONS.find((item) => item.id === dimension)?.label ?? dimension;
}

export function overageLabel(action?: string) {
  if (!action) return '—';
  return OVERAGE_LABELS[action.toLowerCase()] ?? action;
}

export function degradedLabel(state?: string) {
  if (!state) return '正常';
  return DEGRADED_LABELS[state.toLowerCase()] ?? state;
}

export function quotaActionHint(action?: string) {
  if (!action) return '请联系管理员确认额度策略或等待窗口重置。';
  return ACTION_HINTS[action.toLowerCase()] ?? '请联系管理员确认额度策略或等待窗口重置。';
}

/** Soft-limit warning tone, mirroring the context usage ring. */
export function quotaTone(percent: number, softPct = 80) {
  if (percent >= 100) return 'red';
  if (percent >= softPct) return 'orange';
  if (percent >= softPct * 0.85) return 'yellow';
  return 'green';
}

export const quotaToneColor: Record<string, string> = {
  green: 'bg-emerald-600',
  yellow: 'bg-amber-500',
  orange: 'bg-orange-500',
  red: 'bg-red-600',
};

export function percentValue(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return 0;
  return Math.max(0, (used * 100) / limit);
}

export function compactNumber(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (Math.abs(value) >= 1_000_000_000) return (value / 1_000_000_000).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'B';
  if (Math.abs(value) >= 1_000_000) return (value / 1_000_000).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'M';
  if (Math.abs(value) >= 1_000) return (value / 1_000).toLocaleString('en-US', { maximumFractionDigits: 1 }) + 'K';
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function formatQuotaValue(value: number, dimension?: string): string {
  if (!Number.isFinite(value)) return '—';
  if (dimension?.startsWith('storage.') && value >= 1024) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let size = value;
    let index = 0;
    while (size >= 1024 && index < units.length - 1) {
      size /= 1024;
      index += 1;
    }
    return `${size.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${units[index]}`;
  }
  return value >= 10000
    ? compactNumber(value)
    : value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function formatResetAt(value?: string) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('zh-CN', { hour12: false });
}

export function resetCountdown(value?: string, now = Date.now()) {
  if (!value) return '';
  const target = Date.parse(value);
  if (!Number.isFinite(target)) return '';
  const diff = target - now;
  if (diff <= 0) return '即将重置';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)} 分钟后重置`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} 小时后重置`;
  return `${Math.floor(hours / 24)} 天后重置`;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function numberValue(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return undefined;
}

function parseSubject(raw: Record<string, unknown>, fallback?: { kind?: QuotaSubjectKind; name?: string }) {
  const nested = record(raw.subject) ? raw.subject : undefined;
  const subjectKind =
    normalizeSubjectKind(
      nested?.kind ?? nested?.type ?? raw.subjectKind ?? raw.subject_kind ?? raw.kind ?? raw.scopeKind,
    ) ?? fallback?.kind;
  const subjectName = text(
    nested?.name,
    nested?.id,
    raw.subjectName,
    raw.subject_name,
    raw.name,
    raw.subject,
    raw.scopeName,
  ) ?? fallback?.name;
  return { subjectKind, subjectName };
}

function parseLimits(raw: unknown): QuotaLimit[] {
  if (!Array.isArray(raw)) return [];
  const output: QuotaLimit[] = [];
  for (const item of raw) {
    if (!record(item)) continue;
    const dimension = text(item.dimension, item.id, item.name, item.metric);
    const limit = numberValue(item.limit, item.max, item.value, item.quota);
    if (!dimension || limit === undefined) continue;
    const softPct = numberValue(item.softPct, item.soft_pct, item.warnPct, item.warn_pct);
    const burst = numberValue(item.burst, item.burstLimit, item.burst_limit);
    output.push({
      dimension,
      limit,
      window: text(item.window, item.period, item.interval),
      softPct,
      overage: text(item.overage, item.action, item.onExceed, item.on_exceed, item.degrade),
      burst,
    });
  }
  return output;
}

export function normalizePolicy(raw: unknown, fallback?: { kind?: QuotaSubjectKind; name?: string }): QuotaPolicy | null {
  if (!record(raw)) return null;
  const inner = record(raw.policy) ? raw.policy : raw;
  const { subjectKind, subjectName } = parseSubject(inner, fallback);
  if (!subjectKind || !subjectName) return null;
  const limits = parseLimits(inner.limits ?? inner.dimensions ?? inner.rules);
  const revision = numberValue(inner.revision, inner.resourceVersion, inner.resource_version, raw.revision) ?? 0;
  const updatedAt = text(inner.updatedAt, inner.updated_at, raw.updatedAt, raw.updated_at);
  const updatedBy = text(inner.updatedBy, inner.updated_by, raw.updatedBy, raw.updated_by);
  return { subjectKind, subjectName, limits, revision, updatedAt, updatedBy };
}

export function normalizePolicyList(raw: unknown): QuotaPolicy[] {
  const candidates = Array.isArray(raw)
    ? raw
    : record(raw)
      ? (raw.policies ?? raw.quotas ?? raw.items ?? raw.data ?? raw.records)
      : undefined;
  if (Array.isArray(candidates)) {
    return candidates.map((item) => normalizePolicy(item)).filter((item): item is QuotaPolicy => !!item);
  }
  if (record(raw)) {
    // Single-policy response (GET /quotas/{kind}/{name}).
    const single = normalizePolicy(raw);
    return single ? [single] : [];
  }
  return [];
}

function actionForDimension(dimension: string) {
  if (dimension.startsWith('storage.')) return 'cleanup';
  if (dimension.startsWith('resources.') || dimension.startsWith('usage.')) return 'upgrade';
  return 'contact_admin';
}

function parseDegraded(raw: unknown): QuotaDegraded[] {
  const list = Array.isArray(raw) ? raw : undefined;
  const output: QuotaDegraded[] = [];
  if (list) {
    for (const item of list) {
      if (record(item)) {
        const dimension = text(item.dimension, item.name, item.id);
        const state = text(item.state, item.status, item.level);
        if (dimension && state) output.push({ dimension, state });
      } else if (typeof item === 'string' && item) {
        output.push({ dimension: item, state: 'degraded' });
      }
    }
  }
  return output;
}

export function normalizeStatus(raw: unknown, fallback?: { kind?: QuotaSubjectKind; name?: string }): QuotaStatus | null {
  if (!record(raw)) return null;
  if (record(raw.status)) {
    const nested = normalizeStatus(raw.status, fallback);
    if (nested) {
      return {
        ...nested,
        revision: text(raw.revision, nested.revision),
        updatedAt: text(raw.updatedAt, raw.updated_at, nested.updatedAt),
      };
    }
  }
  const { subjectKind, subjectName } = parseSubject(raw, fallback);
  if (!subjectKind || !subjectName) return null;
  const rawDimensions = record(raw.dimensions)
    ? Object.entries(raw.dimensions).map(([dimension, value]) =>
        record(value) ? { dimension, ...value } : { dimension },
      )
    : Array.isArray(raw.dimensions)
    ? raw.dimensions
    : Array.isArray(raw.limits)
      ? raw.limits
      : Array.isArray(raw.statuses)
        ? raw.statuses
        : Array.isArray(raw.items)
          ? raw.items
          : Array.isArray(raw.quotas)
            ? raw.quotas
            : Array.isArray(raw.entries)
              ? raw.entries
              : [];
  const degraded = parseDegraded(raw.degraded ?? raw.degradations);
  const degradedMap = new Map(degraded.map((item) => [item.dimension, item.state]));
  const dimensions: QuotaStatusDimension[] = [];
  for (const item of rawDimensions) {
    if (!record(item)) continue;
    const dimension = text(item.dimension, item.id, item.name, item.metric);
    if (!dimension) continue;
    const used = numberValue(item.used, item.current, item.consumed, item.value) ?? 0;
    const limit = numberValue(item.limit, item.max, item.quota, item.limitValue) ?? 0;
    const remaining = numberValue(item.remaining, item.left) ?? Math.max(0, limit - used);
    const percent = numberValue(item.percent, item.usedPct, item.used_pct) ?? percentValue(used, limit);
    const state = text(item.state, item.degraded, item.status, degradedMap.get(dimension));
    dimensions.push({
      dimension,
      used,
      limit,
      remaining,
      percent,
      window: text(item.window, item.period),
      resetAt: text(item.resetAt, item.reset_at, item.resetsAt, item.resets_at),
      softPct: numberValue(item.softPct, item.soft_pct, item.warnPct, item.warn_pct),
      overage: text(item.overage, item.action, item.onExceed, item.on_exceed),
      state,
      action: text(item.action, item.recommendedAction, item.recommended_action) ?? actionForDimension(dimension),
    });
  }
  return {
    subjectKind,
    subjectName,
    dimensions,
    degraded,
    revision: text(raw.revision, raw.resourceVersion, raw.resource_version),
    updatedAt: text(raw.updatedAt, raw.updated_at),
  };
}

export function normalizeStatusList(raw: unknown): QuotaStatus[] {
  const list = Array.isArray(raw)
    ? raw
    : record(raw)
      ? (raw.statuses ?? raw.subjects ?? raw.items ?? raw.data ?? raw.records)
      : undefined;
  if (Array.isArray(list)) {
    return list
      .map((item) => normalizeStatus(item))
      .filter((item): item is QuotaStatus => !!item);
  }
  if (record(raw)) {
    const single = normalizeStatus(raw);
    return single ? [single] : [];
  }
  return [];
}

function normalizeUsageRecord(item: unknown, fallback?: { kind?: QuotaSubjectKind; name?: string; dimension?: string }): UsageRecord | null {
  if (!record(item)) return null;
  const rawRecord = record(item.record) ? item.record : item;
  const { subjectKind, subjectName } = parseSubject(rawRecord, fallback);
  const quantity = numberValue(
    rawRecord.quantity,
    rawRecord.used,
    rawRecord.value,
    rawRecord.amount,
    rawRecord.tokens,
    rawRecord.count,
    rawRecord.total,
  );
  const key = text(rawRecord.key);
  const dimension = text(rawRecord.dimension, rawRecord.metric, rawRecord.name, fallback?.dimension) ?? (key ? 'aggregate' : undefined);
  if (quantity === undefined || !dimension) return null;
  return {
    subjectKind,
    subjectName,
    dimension,
    window: text(rawRecord.window, rawRecord.period),
    period: text(rawRecord.period, rawRecord.bucket, rawRecord.group, key),
    quantity,
    resetAt: text(rawRecord.resetAt, rawRecord.reset_at, rawRecord.resetsAt),
    updatedAt: text(rawRecord.updatedAt, rawRecord.updated_at, rawRecord.ts, rawRecord.time),
    raw: rawRecord,
  };
}

export function normalizeUsageList(raw: unknown): UsageRecord[] {
  const unwrap = (value: unknown): unknown[] => {
    if (Array.isArray(value)) return value;
    if (!record(value)) return [];
    for (const key of ['records', 'items', 'rows', 'usage', 'events', 'groups', 'results', 'buckets', 'data']) {
      const candidate = value[key];
      if (Array.isArray(candidate)) return candidate;
      if (record(candidate)) {
        const nested = unwrap(candidate);
        if (nested.length) return nested;
      }
    }
    // A map of group/period -> record list.
    const flattened: unknown[] = [];
    for (const [key, candidate] of Object.entries(value)) {
      if (Array.isArray(candidate)) {
        for (const item of candidate) {
          flattened.push(record(item) && !item.group ? { ...item, group: key } : item);
        }
      }
    }
    return flattened;
  };
  return unwrap(raw)
    .map((item) => normalizeUsageRecord(item))
    .filter((item): item is UsageRecord => !!item);
}

/** Parse the structured `quota_exceeded` error body (429/409/403). */
export function parseQuotaRefusal(payload: unknown, fallbackMessage = '额度操作被拒绝'): QuotaRefusal | undefined {
  if (!record(payload)) return undefined;
  const structured = record(payload.quota) ? payload.quota : record(payload.details) ? payload.details : payload;
  const code = text(structured.code, payload.code);
  const hasQuotaShape =
    code === 'quota_exceeded' ||
    typeof structured.dimension === 'string' ||
    typeof structured.limit === 'number' ||
    typeof structured.resetAt === 'string';
  if (!hasQuotaShape) return undefined;
  const message = text(structured.message, payload.message, payload.error, fallbackMessage) ?? fallbackMessage;
  return {
    code: code ?? 'quota_exceeded',
    message,
    dimension: text(structured.dimension),
    limit: numberValue(structured.limit),
    used: numberValue(structured.used),
    window: text(structured.window),
    resetAt: text(structured.resetAt, structured.reset_at),
    action: text(structured.action, structured.recovery),
  };
}

export function refusalSummary(refusal: QuotaRefusal): string {
  const parts: string[] = [];
  if (refusal.dimension) parts.push(`维度 ${dimensionLabel(refusal.dimension)}（${refusal.dimension}）`);
  if (refusal.used !== undefined && refusal.limit !== undefined) {
    parts.push(`已用 ${formatQuotaValue(refusal.used, refusal.dimension)} / 上限 ${formatQuotaValue(refusal.limit, refusal.dimension)}`);
  }
  if (refusal.window) parts.push(`窗口 ${refusal.window}`);
  if (refusal.resetAt) parts.push(`重置时间 ${formatResetAt(refusal.resetAt)}`);
  return parts.join(' · ');
}

export function refusalRecovery(refusal: QuotaRefusal): string {
  return quotaActionHint(refusal.action);
}

async function readPayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

async function requestQuota<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = init.method ?? 'GET';
  let response: Response;
  try {
    response = await fetch(apiUrl(QUOTA_BASE + path), {
      method,
      cache: 'no-store',
      signal: init.signal,
      headers: { 'X-AgentTeams-Dashboard': '1', 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new QuotaApiError('网络连接失败，请稍后重试', 0);
  }
  if (!response.ok) {
    const payload = await readPayload(response);
    const refusal = parseQuotaRefusal(payload);
    const recordPayload = record(payload) ? payload : undefined;
    const message =
      refusal?.message ??
      text(recordPayload?.message, recordPayload?.error, recordPayload?.detail) ??
      (response.status === 409 ? '策略已被其他管理员修改，请刷新后重试' : `请求失败（HTTP ${response.status}）`);
    throw new QuotaApiError(message, response.status, refusal, payload);
  }
  if (response.status === 204) return undefined as T;
  return (await readPayload(response)) as T;
}

export function quotaPath(parts: string[]) {
  return parts.map((part) => encodeURIComponent(part)).join('/');
}

export function buildStatusQuery(params: { subjectKind?: QuotaSubjectKind; subjectName?: string; subject?: string; team?: string }): string {
  const query = new URLSearchParams();
  const subject = params.subject ?? (params.subjectKind && params.subjectName ? `${params.subjectKind}/${params.subjectName}` : undefined);
  if (subject) query.set('subject', subject);
  if (params.team) query.set('team', params.team);
  const value = query.toString();
  return value ? '?' + value : '';
}

export async function listQuotaPolicies(signal?: AbortSignal): Promise<QuotaPolicy[]> {
  try {
    const payload = await requestQuota<unknown>('quotas', { signal });
    return normalizePolicyList(payload);
  } catch (error) {
    if (error instanceof QuotaApiError && (error.status === 404 || error.status === 405)) return [];
    throw error;
  }
}

export async function getQuotaPolicy(kind: QuotaSubjectKind, name: string, signal?: AbortSignal): Promise<QuotaPolicy | null> {
  try {
    const payload = await requestQuota<unknown>(`quotas/${quotaPath([kind, name])}`, { signal });
    return normalizePolicy(payload, { kind, name });
  } catch (error) {
    if (error instanceof QuotaApiError && error.status === 404) return null;
    throw error;
  }
}

export async function listQuotaStatuses(params: { subjectKind?: QuotaSubjectKind; subjectName?: string; subject?: string; team?: string }, signal?: AbortSignal): Promise<QuotaStatus[]> {
  const query = buildStatusQuery(params);
  const payload = await requestQuota<unknown>('quotas/status' + query, { signal });
  return normalizeStatusList(payload);
}

export async function saveQuotaPolicy(
  kind: QuotaSubjectKind,
  name: string,
  payload: { limits: QuotaLimit[]; revision?: number },
): Promise<QuotaPolicy | null> {
  const body: Record<string, unknown> = {
    limits: payload.limits,
    revision: payload.revision ?? 0,
  };
  const response = await requestQuota<unknown>(`quotas/${quotaPath([kind, name])}`, { method: 'PUT', body });
  return normalizePolicy(response, { kind, name });
}

export interface UsageQuery {
  subjectKind?: QuotaSubjectKind;
  subjectName?: string;
  subject?: string;
  dimension?: string;
  window?: string;
  from?: string;
  to?: string;
  groupBy?: string;
}

export function buildUsageQuery(params: UsageQuery): string {
  const query = new URLSearchParams();
  const subject = params.subject ?? (params.subjectKind && params.subjectName ? `${params.subjectKind}/${params.subjectName}` : undefined);
  if (subject) query.set('subject', subject);
  if (params.dimension) query.set('dimension', params.dimension);
  if (params.window) query.set('window', params.window);
  if (params.from) query.set('from', params.from);
  if (params.to) query.set('to', params.to);
  if (params.groupBy) query.set('groupBy', params.groupBy);
  const value = query.toString();
  return value ? '?' + value : '';
}

export async function fetchUsage(params: UsageQuery = {}, signal?: AbortSignal): Promise<UsageRecord[]> {
  const payload = await requestQuota<unknown>('usage' + buildUsageQuery(params), { signal });
  return normalizeUsageList(payload);
}

export function usageCSV(records: UsageRecord[]): string {
  const headers = ['subjectKind', 'subjectName', 'dimension', 'window', 'period', 'quantity', 'resetAt', 'updatedAt'];
  const escape = (value: unknown) => {
    const raw = value === undefined || value === null ? '' : String(value);
    return /[",\r\n]/.test(raw) ? '"' + raw.replaceAll('"', '""') + '"' : raw;
  };
  const rows = records.map((item) =>
    [item.subjectKind, item.subjectName, item.dimension, item.window, item.period, item.quantity, item.resetAt, item.updatedAt]
      .map(escape)
      .join(','),
  );
  return [headers.join(','), ...rows].join('\r\n') + '\r\n';
}

export function downloadText(filename: string, content: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob(['\ufeff' + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// ----- Task usage projection -----

export interface TaskUsageDetail {
  dimension?: string;
  limit?: number;
  used?: number;
  window?: string;
  resetAt?: string;
  action?: string;
  reason?: string;
}

export interface TaskUsageInfo {
  tokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  requests?: number;
  toolCalls?: number;
  cost?: number;
  limit?: number;
  percent?: number;
  softPct?: number;
  warning: boolean;
  exceeded: boolean;
  quotaPaused: boolean;
  pauseReason?: string;
  detail?: TaskUsageDetail;
  source: 'detail' | 'meta' | 'index';
}

function parseTaskUsageDetail(raw: unknown): TaskUsageDetail | undefined {
  if (!record(raw)) return undefined;
  const nested = record(raw.quota) ? raw.quota : record(raw.tokens) ? raw.tokens : raw;
  const detail: TaskUsageDetail = {
    dimension: text(nested.dimension, nested.metric),
    limit: numberValue(nested.limit, nested.max, nested.maxTokens, nested.max_tokens),
    used: numberValue(nested.used, nested.current, nested.tokensUsed, nested.tokens_used),
    window: text(nested.window, nested.period),
    resetAt: text(nested.resetAt, nested.reset_at),
    action: text(nested.action, nested.recovery),
    reason: text(nested.reason, nested.pauseReason, nested.pause_reason),
  };
  return Object.values(detail).some((value) => value !== undefined) ? detail : undefined;
}

/**
 * Project response fields from GET /api/v1/tasks/{id} (or list index/meta)
 * into one display shape. Tolerates snake_case/camelCase and older responses
 * without usage fields.
 */
export function taskUsageInfo(
  raw: unknown,
  options: { source?: TaskUsageInfo['source']; status?: string; pauseReason?: string; persistState?: string } = {},
): TaskUsageInfo | null {
  if (!record(raw)) return null;
  const usageRaw = record(raw.usage)
    ? raw.usage
    : record(raw.task_usage)
      ? raw.task_usage
      : record(raw.token_usage)
        ? raw.token_usage
        : undefined;
  const quotaRaw = record(raw.quota) ? raw.quota : undefined;
  const quotaTokens = quotaRaw && record(quotaRaw.tokens) ? quotaRaw.tokens : undefined;
  const pausedRaw = raw.quotaPaused ?? raw.quota_paused;
  const detail = parseTaskUsageDetail(
    quotaTokens ? { ...quotaTokens, dimension: 'usage.tokens' } : quotaRaw ?? pausedRaw ?? usageRaw,
  );
  const reason = text(
    record(pausedRaw) ? pausedRaw.reason : typeof pausedRaw === 'string' && pausedRaw !== 'false' ? pausedRaw : undefined,
    quotaRaw?.paused,
    quotaRaw?.reason,
    raw.pauseReason,
    raw.pause_reason,
    options.pauseReason,
    options.persistState === 'quota_paused' || options.persistState === 'budget_reached' ? options.persistState : undefined,
  );
  const pausedFlag =
    reason === 'quota_paused' || reason === 'budget_reached' ||
    pausedRaw === true ||
    (record(pausedRaw) && pausedRaw.paused !== false) ||
    quotaRaw?.paused === true ||
    reason === 'quota_paused' ||
    reason === 'budget_reached' ||
    options.persistState === 'quota_paused' ||
    options.persistState === 'budget_reached' ||
    options.status === 'paused' && (options.pauseReason === 'quota_paused' || options.pauseReason === 'budget_reached');
  if (!usageRaw && !quotaRaw && !pausedRaw && !reason && !pausedFlag) return null;

  const tokens = numberValue(usageRaw?.tokens, usageRaw?.totalTokens, usageRaw?.total_tokens, raw.tokens) ??
    (detail?.dimension === 'usage.tokens' ? detail.used : undefined);
  const inputTokens = numberValue(usageRaw?.inputTokens, usageRaw?.input_tokens, usageRaw?.input);
  const outputTokens = numberValue(usageRaw?.outputTokens, usageRaw?.output_tokens, usageRaw?.output);
  const cachedTokens = numberValue(usageRaw?.cachedTokens, usageRaw?.cached_tokens, usageRaw?.cached);
  const requests = numberValue(
    usageRaw?.requests,
    usageRaw?.llmRequests,
    usageRaw?.llm_requests,
    usageRaw?.calls,
    usageRaw?.invocations,
    raw.llmRequests,
  );
  const toolCalls = numberValue(usageRaw?.toolCalls, usageRaw?.tool_calls, raw.toolCalls);
  const cost = numberValue(usageRaw?.cost, usageRaw?.estimatedCost, usageRaw?.estimated_cost);
  const limit = numberValue(detail?.limit, usageRaw?.limit, usageRaw?.budget, usageRaw?.maxTokens, usageRaw?.max_tokens);
  const usedForLimit = numberValue(detail?.used, tokens, usageRaw?.used);
  const percent =
    numberValue(usageRaw?.percent, usageRaw?.usedPct, usageRaw?.used_pct) ??
    (limit && limit > 0 && usedForLimit !== undefined ? percentValue(usedForLimit, limit) : undefined);
  const softPct = numberValue(usageRaw?.softPct, usageRaw?.soft_pct) ?? 80;
  const state = text(usageRaw?.state, usageRaw?.degraded, quotaTokens?.state, quotaRaw?.state, raw.quotaState) ??
    (Array.isArray(quotaRaw?.degraded) && quotaRaw.degraded.length ? 'soft' : undefined);
  const exceeded =
    state === 'hard' ||
    state === 'blocked' ||
    state === 'exceeded' ||
    reason === 'budget_reached' ||
    (detail?.used !== undefined && detail?.limit !== undefined && detail.limit > 0 && detail.used >= detail.limit) ||
    (percent !== undefined && percent >= 100);
  const warning = exceeded || (percent !== undefined && percent >= softPct) || state === 'soft' || state === 'warn' || state === 'warning';
  return {
    tokens,
    inputTokens,
    outputTokens,
    cachedTokens,
    requests,
    toolCalls,
    cost,
    limit,
    percent,
    softPct,
    warning,
    exceeded,
    quotaPaused: Boolean(pausedFlag),
    pauseReason: reason,
    detail: detail ?? (limit !== undefined ? { limit, used: usedForLimit } : undefined),
    source: options.source ?? 'detail',
  };
}
