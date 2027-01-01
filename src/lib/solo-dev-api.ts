import { apiUrl, extractErrorDetail } from './api-base';
import { ApiError } from './api-error';

export type RequirementStatus =
  | 'intake'
  | 'planned'
  | 'working'
  | 'verifying'
  | 'delivered'
  | 'done'
  | 'needs_human';

export interface PlanStep {
  step: number;
  role: string;
  title: string;
  detail?: string;
  acceptance: string[];
  skillName?: string;
}

export interface CheckResult {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface RunRecord {
  stage: string;
  status: 'ok' | 'failed' | 'healed';
  checks: CheckResult[];
  fix?: string;
  at: string;
}

export interface TimelineEvent {
  at: string;
  actor: string;
  action: string;
  detail?: string;
}

export interface SoloRequirement {
  id: string;
  title: string;
  body: string;
  source: 'dashboard' | 'im' | 'demo';
  from?: string;
  tags: string[];
  priority: 'P0' | 'P1' | 'P2';
  status: RequirementStatus;
  createdAt: string;
  updatedAt: string;
  skillName?: string;
  matchedSkills: string[];
  featureKey?: string;
  healAttempts: number;
  blockReason?: string;
  plan: PlanStep[];
  runs: RunRecord[];
  timeline: TimelineEvent[];
}

export interface SoloSkill {
  name: string;
  version: number;
  path: string;
  description: string;
  tags: string[];
  steps: string[];
  lessons: string[];
  reuseCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SoloLearning {
  id: string;
  requirementId: string;
  skillName: string;
  kind: 'feedback' | 'self-heal' | 'reuse';
  rating?: number;
  summary: string;
  appliedToSkill: boolean;
  at: string;
}

export interface WorkspaceFile {
  path: string;
  content: string;
  updatedAt: string;
}

export interface SoloOverview {
  team: string;
  stages: { id: string; label: string; count: number }[];
  stats: {
    requirements: number;
    done: number;
    skills: number;
    learning: number;
    reuses: number;
    heals: number;
    needsHuman: number;
  };
  recentEvents: (TimelineEvent & { requirementId: string; title: string })[];
  intakeExample: string;
}

export interface DemoResult {
  firstRequirementId: string;
  secondRequirementId: string;
  skillName: string;
  skillVersion: number;
  reuseCount: number;
  learningCount: number;
  statuses: string[];
}

export const statusLabels: Record<RequirementStatus, string> = {
  intake: '待接入',
  planned: '已拆解',
  working: '开发中',
  verifying: '回归自修',
  delivered: '已交付',
  done: '已沉淀',
  needs_human: '待人工',
};

export const sourceLabels: Record<string, string> = {
  dashboard: 'Dashboard',
  im: 'IM 消息',
  demo: '一键演示',
};

async function soloRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl('/api/agentteams/enterprise/solo-dev/' + path), {
    ...init,
    cache: 'no-store',
    headers: {
      'X-AgentTeams-Dashboard': '1',
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const fallback =
      res.status === 404 || res.status === 405
        ? '一人团队接口尚未启用，请确认 Controller 已开启企业能力并重启。'
        : '请求失败，请刷新后重试';
    throw new ApiError(await extractErrorDetail(res, fallback), res.status, res.url);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const post = <T>(path: string, body?: unknown) =>
  soloRequest<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export const soloDevApi = {
  overview: () => soloRequest<SoloOverview>('overview'),
  requirements: async () => (await soloRequest<{ requirements: SoloRequirement[] }>('requirements')).requirements,
  requirement: (id: string) => soloRequest<SoloRequirement>('requirements/' + encodeURIComponent(id)),
  create: (body: { title: string; body?: string; tags?: string[]; priority?: string }) =>
    post<SoloRequirement>('requirements', body),
  intake: (body: { source?: string; from?: string; text: string }) => post<SoloRequirement>('intake', body),
  step: (id: string) => post<SoloRequirement>('requirements/' + encodeURIComponent(id) + '/step'),
  run: (id: string) => post<SoloRequirement>('requirements/' + encodeURIComponent(id) + '/run'),
  feedback: (id: string, body: { rating: number; comment: string }) =>
    post<SoloLearning>('requirements/' + encodeURIComponent(id) + '/feedback', body),
  skills: async () => (await soloRequest<{ skills: SoloSkill[] }>('skills')).skills,
  learning: async () => (await soloRequest<{ learning: SoloLearning[] }>('learning')).learning,
  workspace: async () => (await soloRequest<{ files: WorkspaceFile[] }>('workspace')).files,
  demo: () => post<DemoResult>('demo'),
};

export const soloDevError = (err: unknown) => (err instanceof Error ? err.message : '操作失败，请重试');
