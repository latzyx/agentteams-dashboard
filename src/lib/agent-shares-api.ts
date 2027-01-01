import { apiUrl } from '@/lib/api-base';

/** Controller enterprise agent-share endpoints exposed through the same-origin proxy. */
export const AGENT_SHARES_BASE = '/api/agentteams/enterprise/';

export type AgentShareKind = 'worker' | 'managed';
export type AgentSharePermission = 'read' | 'use';

export interface AgentShare {
  agentKind: AgentShareKind;
  agentName: string;
  team: string;
  permission: AgentSharePermission;
  revision: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AgentShareInput {
  agentKind: AgentShareKind;
  agentName: string;
  team: string;
  permission: AgentSharePermission;
}

export interface AgentShareUpdateInput {
  permission: AgentSharePermission;
  revision: string;
}

/** One effective shared agent row from GET /resources -> sharedAgents. */
export interface SharedAgentResource {
  agentKind: AgentShareKind;
  agentName: string;
  permission: AgentSharePermission;
  teams: string[];
}

export const AGENT_SHARE_KINDS: { id: AgentShareKind; label: string }[] = [
  { id: 'worker', label: '现有 Worker（worker）' },
  { id: 'managed', label: '托管 Agent（managed）' },
];

export const AGENT_SHARE_PERMISSIONS: { id: AgentSharePermission; label: string }[] = [
  { id: 'read', label: 'read（仅可见）' },
  { id: 'use', label: 'use（可见 + 可调用）' },
];

/** Backend DNS-label style name rule for agentName / team. */
export const SHARE_NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function isValidShareName(value: string): boolean {
  return SHARE_NAME_PATTERN.test(value);
}

export function agentKindLabel(kind: string): string {
  return kind === 'managed' ? '托管 Agent' : '现有 Worker';
}

export function sharePermissionLabel(permission: string): string {
  return permission === 'use' ? 'use（可见 + 可调用）' : 'read（仅可见）';
}

export function agentShareKey(share: Pick<AgentShare, 'agentKind' | 'agentName'>): string {
  return `${share.agentKind}/${share.agentName}`;
}

export class AgentShareApiError extends Error {
  readonly status: number;
  readonly payload?: unknown;

  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = 'AgentShareApiError';
    this.status = status;
    this.payload = payload;
  }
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

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && !!item.trim())
    .map((item) => item.trim());
}

function normalizeKind(value: unknown): AgentShareKind | undefined {
  const kind = typeof value === 'string' ? value.trim().toLowerCase() : undefined;
  return kind === 'worker' || kind === 'managed' ? kind : undefined;
}

function normalizePermission(value: unknown): AgentSharePermission | undefined {
  const permission = typeof value === 'string' ? value.trim().toLowerCase() : undefined;
  return permission === 'read' || permission === 'use' ? permission : undefined;
}

function shareCandidates(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!record(raw)) return [];
  for (const key of ['shares', 'agentShares', 'agents', 'items', 'data', 'records']) {
    const value = raw[key];
    if (Array.isArray(value)) return value;
  }
  return [raw];
}

export function normalizeAgentShare(raw: unknown): AgentShare | null {
  if (!record(raw)) return null;
  const kind = normalizeKind(raw.agentKind ?? raw.agent_kind ?? raw.kind);
  const permission = normalizePermission(raw.permission);
  const agentName = text(raw.agentName, raw.agent_name, raw.name);
  const team = text(raw.team, raw.teamName, raw.team_name);
  if (!kind || !permission || !agentName || !team) return null;
  return {
    agentKind: kind,
    agentName,
    team,
    permission,
    revision: text(raw.revision, raw.resourceVersion, raw.resource_version) ?? '',
    createdAt: text(raw.createdAt, raw.created_at),
    updatedAt: text(raw.updatedAt, raw.updated_at),
  };
}

export function normalizeAgentShareList(raw: unknown): AgentShare[] {
  return shareCandidates(raw)
    .map(normalizeAgentShare)
    .filter((share): share is AgentShare => !!share);
}

export function normalizeSharedAgentResource(raw: unknown): SharedAgentResource | null {
  if (!record(raw)) return null;
  const agentKind = normalizeKind(raw.agentKind ?? raw.agent_kind ?? raw.kind);
  const permission = normalizePermission(raw.permission);
  const agentName = text(raw.agentName, raw.agent_name, raw.name);
  if (!agentKind || !permission || !agentName) return null;
  const teams = stringList(raw.teams ?? raw.team).concat(
    typeof raw.team === 'string' && raw.team.trim() ? [raw.team.trim()] : [],
  );
  return {
    agentKind,
    agentName,
    permission,
    teams: Array.from(new Set(teams)).sort((a, b) => a.localeCompare(b)),
  };
}

export function normalizeSharedAgentList(raw: unknown): SharedAgentResource[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(normalizeSharedAgentResource)
    .filter((item): item is SharedAgentResource => !!item);
}

function errorMessage(status: number, serverMessage?: string): string {
  if (status === 409) {
    const base = serverMessage ?? '共享记录已被其他操作修改（版本冲突）';
    return base.includes('刷新') ? base : `${base}，请刷新后重试`;
  }
  if (serverMessage) return serverMessage;
  if (status === 400) return '请求参数无效，请检查智能体、团队与权限设置';
  if (status === 403) return '无权执行该操作';
  if (status === 404) return '未找到对应的智能体或共享记录';
  if (status === 503) return '集群客户端不可用，请稍后重试';
  return `请求失败（HTTP ${status}）`;
}

function serverError(payload: unknown): string | undefined {
  if (!record(payload)) return undefined;
  return text(payload.error, payload.message, payload.detail);
}

async function requestShare<T>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = init.method ?? 'GET';
  let response: Response;
  try {
    response = await fetch(apiUrl(AGENT_SHARES_BASE + path), {
      method,
      cache: 'no-store',
      signal: init.signal,
      headers: { 'X-AgentTeams-Dashboard': '1', 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new AgentShareApiError('网络连接失败，请稍后重试', 0);
  }
  let payload: unknown;
  if (response.status !== 204) {
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
  }
  if (!response.ok) {
    throw new AgentShareApiError(errorMessage(response.status, serverError(payload)), response.status, payload);
  }
  return payload as T;
}

function agentPath(kind: AgentShareKind, name: string): string {
  return `agent-shares/${encodeURIComponent(kind)}/${encodeURIComponent(name)}`;
}

function sharePath(kind: AgentShareKind, name: string, team: string): string {
  return `${agentPath(kind, name)}/${encodeURIComponent(team)}`;
}

export async function listAgentShares(signal?: AbortSignal): Promise<AgentShare[]> {
  const payload = await requestShare<unknown>('agent-shares', { signal });
  return normalizeAgentShareList(payload);
}

export async function listAgentSharesForAgent(
  kind: AgentShareKind,
  name: string,
  signal?: AbortSignal,
): Promise<AgentShare[]> {
  const payload = await requestShare<unknown>(agentPath(kind, name), { signal });
  return normalizeAgentShareList(payload);
}

export async function listTeamAgents(team: string, signal?: AbortSignal): Promise<AgentShare[]> {
  const payload = await requestShare<unknown>(`teams/${encodeURIComponent(team)}/agents`, { signal });
  return normalizeAgentShareList(payload);
}

export async function createAgentShare(input: AgentShareInput): Promise<AgentShare | null> {
  const payload = await requestShare<unknown>('agent-shares', {
    method: 'POST',
    body: {
      agentKind: input.agentKind,
      agentName: input.agentName,
      team: input.team,
      permission: input.permission,
    },
  });
  return normalizeAgentShare(payload);
}

export async function updateAgentShare(
  kind: AgentShareKind,
  name: string,
  team: string,
  input: AgentShareUpdateInput,
): Promise<AgentShare | null> {
  const payload = await requestShare<unknown>(sharePath(kind, name, team), {
    method: 'PUT',
    body: { permission: input.permission, revision: input.revision },
  });
  return normalizeAgentShare(payload);
}

export async function deleteAgentShare(
  kind: AgentShareKind,
  name: string,
  team: string,
  revision: string,
): Promise<void> {
  await requestShare<void>(`${sharePath(kind, name, team)}?revision=${encodeURIComponent(revision)}`, {
    method: 'DELETE',
  });
}
