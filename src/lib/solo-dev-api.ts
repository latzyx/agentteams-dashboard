import { apiUrl, extractErrorDetail } from './api-base';
import { ApiError, NetworkError } from './api-error';

export type RequirementStatus =
  | 'intake'
  | 'planned'
  | 'working'
  | 'verifying'
  | 'delivered'
  | 'awaiting_review'
  | 'approved_for_delivery'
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

export interface SoloRepoRef {
  kind?: string;
  url?: string;
  path?: string;
}

/** 项目维度的独立运行环境绑定（§12.4：执行层 + 仓库来源 + 基线分支）。 */
export interface SoloExecutionConfig {
  layer?: string;
  source?: SoloRepoRef;
  baseBranch?: string;
}

export interface SoloBindingView {
  execution?: SoloExecutionConfig | null;
}

/** 工单在执行层里的分支 / 沙箱会话信息（§12.2）。 */
export interface SoloExecSession {
  id: string;
  branch: string;
  baseSha?: string;
  head?: string;
  sandbox?: string;
  processId?: string;
  generation?: number;
}

export interface SoloLocalVerificationRun {exitCode:number;passed:boolean;outputSha256:string;durationMs:number;total:number;passedCases:number;failedCases:number;failureEntries:number;errorEntries:number;skipped:number;activeCount?:number;overdueCount?:number;contextPrecision?:number;minutes4_1Seconds?:number;hours4_1Plus30sSeconds?:number;upstreamTotal?:number;upstreamPassed?:number;upstreamFailures?:number;upstreamErrors?:number;upstreamSkipped?:number;sample?:{label:string;value:number|string}[];}

export interface SoloDeliveryEvidence {
  state: 'draft' | 'awaiting_review' | 'approved' | 'rejected' | 'blocked';
  mode: 'embedded_demo' | 'external_unverified' | 'local_verified_fixture';
  localCase?:string;
  git?: { baseSha:string; headSha:string; baseTreeSha:string; treeSha:string; candidateBranch:string; diffSha256:string; changedFiles:string[]; configDigest:string;sourceRepository?:string;baseBranch?:string;license?:string };
  verification?: {baseline:SoloLocalVerificationRun;candidate:SoloLocalVerificationRun;verifierSha256:string;suite?:string;command:'python-stdlib-fixture-v1'};
  publication?: {status:'published'|'pending'|'unknown';ref?:string;headSha?:string;actor?:string;at?:string};
  revision?: string;
  author?: string;
  contributors?: string[];
  reviewer?: string;
  reviewedAt?: string;
  resolution?: 'accept_verified_reference';
  resolutionReason?: string;
  files?: { path: string; sha256: string }[];
  checks?: CheckResult[];
  reason?: string;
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
  session?: SoloExecSession;
  delivery?: SoloDeliveryEvidence;
  refineId?: string;
  refineRole?: string;
  plan: PlanStep[];
  runs: RunRecord[];
  timeline: TimelineEvent[];
}

/** Authoritative persisted execution record from the Controller. */
export type DurableRunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'needs_review';
export interface SoloDurableRun {
  id: string;
  requirementId: string;
  project: string;
  status: DurableRunStatus;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  attempt: number;
  maxAttempts: number;
  stepsCompleted: number;
  requirementStatus: RequirementStatus;
  cancelRequested: boolean;
  actor?: string;
  skillPublicationPending?: boolean;
  error?: string;
}
export type TaskCenterKind = 'solo_dev' | 'solo_dev_collaboration';
export interface TaskCenterRun extends SoloDurableRun {
  actor: string;
  kind: TaskCenterKind;
}
export interface TaskCenterCapacity {storage:'postgresql'|'oss';globalAdmissionEnforced:boolean;limits:{projectActive:number;globalActive:number;globalRunning:number;actorActive:number};global?:{active:number;running:number};actor?:{active:number};project?:{active:number;running:number};asOf:string}
export interface TaskCenterFilter {
  project?: string;
  status?: DurableRunStatus;
  actor?: string;
  kind?: TaskCenterKind;
  limit?: number;
  cursor?: string;
}
export interface TaskCenterPage {
  runs: TaskCenterRun[];
  nextCursor?: string;
  scope: 'all' | 'project';
  storage: 'postgresql' | 'oss';
  globalAdmissionEnforced: boolean;
}
export const durableRunLabels: Record<DurableRunStatus, string> = {
  queued: '等待执行', running: '后台执行中', succeeded: '已完成', failed: '执行失败',
  cancelled: '已取消', needs_review: '待人工核对',
};
export const isDurableRunActive = (run: SoloDurableRun) => run.status === 'queued' || run.status === 'running';
export const isDurableRunBlocking = (run: SoloDurableRun) => isDurableRunActive(run) || run.status === 'needs_review';

export interface SoloSkill {
  name: string;
  version: number;
  path: string;
  description: string;
  cue?: string;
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

/** 技能精炼实验（§13）：proposed → probing → awaiting_review → adopted | rejected。 */
export type RefineStatus = 'proposed' | 'probing' | 'awaiting_review' | 'adopted' | 'rejected' | 'failed';

export interface RefineEdit {
  skillName?: string;
  lesson: string;
  cue?: string;
  description?: string;
  confidence?: string;
  source?: string;
}

export interface RefineOutcome {
  status: string;
  healAttempts: number;
  merged: boolean;
  checksPassed: number;
  checksTotal: number;
}

export interface RefineEvidence {
  base?: RefineOutcome | null;
  probe?: RefineOutcome | null;
  verdict?: string;
  note?: string;
}

export interface RefineReview {
  approved: boolean;
  by: string;
  comment?: string;
  at: string;
}

export interface RefineExperiment {
  id: string;
  skillName: string;
  baseRequirementId: string;
  probeBaseId?: string;
  probeEditId?: string;
  status: RefineStatus;
  edit?: RefineEdit;
  evidence?: RefineEvidence;
  review?: RefineReview;
  note?: string;
  createdAt: string;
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

/** 运行配置（docs/design/solo-dev-team.zh-CN.md §15）：部署级全局配置，读写均限管理员。 */
export interface SoloRuntimeConfig {
  execLayer?: string;
  execRoot?: string;
  execRuntime?: string;
  execAdapter?: string;
  refineAdapter?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type SoloConfigInput = {
  execLayer: string;
  execRoot: string;
  execRuntime: string;
  execAdapter: string;
  refineAdapter: string;
};

export type SoloConfigSource = 'stored' | 'env' | 'default';

export interface SoloConfigView {
  config?: SoloRuntimeConfig;
  effective?: {
    execLayer?: string;
    execRoot?: string;
    execRuntime?: string;
    execAdapter?: string;
    refineAdapter?: string;
    sources?: Record<string, SoloConfigSource | string>;
    warnings?: string[];
  };
  registered?: {
    execAdapters?: string[] | null;
    refineProposers?: string[] | null;
  };
  envNames?: Record<string, string>;
}

/** 命名项目：一份状态文档 enterprise/solo-dev/<project>.json，与默认项目完全隔离。 */
export interface SoloProjectInfo {
  name: string;
  team: string;
}

export interface SoloProjects {
  projects: SoloProjectInfo[];
  defaultTeam: string;
}

/** 项目名规则（docs/design/solo-dev-team.zh-CN.md §11.1）：3-64 位小写字母、数字、连字符，字母开头。 */
export const soloProjectNamePattern = /^[a-z][a-z0-9-]{2,63}$/;

export const statusLabels: Record<RequirementStatus, string> = {
  intake: '待接入',
  planned: '待入沙箱',
  working: '沙箱开发',
  verifying: '沙箱测试',
  delivered: '历史交付记录',
  awaiting_review: '待证据审核',
  approved_for_delivery: '已审核 · 待受控交付',
  done: '流程结束',
  needs_human: '待人工',
};

export const refineStatusLabels: Record<RefineStatus, string> = {
  proposed: '待提案',
  probing: '探针对比中',
  awaiting_review: '待人工审核',
  adopted: '已采纳',
  rejected: '已驳回',
  failed: '失败',
};

export const refineVerdictLabels: Record<string, string> = {
  improved: '优于基线',
  equal: '与基线持平',
  worse: '差于基线',
};

export const timelineActionLabels: Record<string, string> = {
  intake: '接入工单',
  planned: '自动拆解',
  working: '开发实现',
  verifying: '回归验证',
  'self-heal': '自查自修',
  'self-heal-failed': '自修失败',
  delivered: '交付',
  merged: '历史基线操作记录',
  done: '流程结束',
  awaiting_review: '提交证据审核',
  'delivery-approved': '证据审核通过',
  'delivery-rejected': '证据审核驳回',
  local_fixture_verified: '真实本地项目验收',
  local_fixture_published: '隔离候选引用交付',
  local_candidate_published: '隔离候选已交付并读回',
  local_fixture_verification_started: '登记固定独立验收',
  local_fixture_verification_failed: '固定独立验收阻塞',
  model_collaboration_queued: '后台 Agent Loop 已受理',
  evidence_tool_verified: '独立工具证据已取得',
  evidence_collaboration_completed: '证据规则核验已完成',
  evidence_receipt_promoted: '实际工具证据已冻结',
  trusted_materialization_completed: '新候选及独立测试已取得',
  trusted_edit_receipt_promoted: '可信编辑证据已冻结',
  delivery_approved: '独立具名审核通过',
  delivery_rejected: '独立具名审核驳回',
  delivery_blocked: '交付证据已阻塞',
  collaboration_cancel_requested: 'Agent Loop 取消已请求',
  collaboration_cancelled: 'Agent Loop 已确认取消',
  model_role_human_rating: '已记录人工运营反馈',
  model_skill_draft_selected: '已保存本地技能草稿',
  model_training_examples_exported: '历史：脱敏样本已导出',
  needs_human: '转人工处理',
  feedback: '验收反馈',
  'exec-open': '打开执行会话',
  'harness-run': 'Harness 执行',
  'refine-start': '创建精炼实验',
  'refine-proposal': '提交候选编辑',
  'refine-probe': '开启探针',
  'refine-evaluate': '评估探针证据',
  'refine-review': '审核精炼实验',
};

export const sourceLabels: Record<string, string> = {
  dashboard: 'Dashboard',
  im: 'IM 消息',
  demo: '一键演示',
  refine: '技能精炼',
};

async function soloRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const url = apiUrl('/api/agentteams/enterprise/solo-dev/' + path);
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      cache: 'no-store',
      headers: {
        'X-AgentTeams-Dashboard': '1',
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new NetworkError(url, error);
  }
  if (!res.ok) {
    const fallback =
      res.status === 409
        ? '状态已被并发修改，请刷新后重试'
        : res.status === 404 || res.status === 405
          ? '一人团队接口尚未启用，请确认 Controller 已开启企业能力并重启。'
          : '请求失败，请刷新后重试';
    throw new ApiError(await extractErrorDetail(res, fallback), res.status, res.url);
  }
  if (res.status === 204) return undefined as T;
  try { return await res.json() as T; } catch (error) {
    throw new ApiError('服务端响应无法解析，无法确认操作结果', res.status, url, error);
  }
}

// 选「默认」项目走旧路径（不带参数）；命名项目走路径式
// /projects/<name>/…，与旧路由一一对应（§11.2）。
const scoped = (path: string, project?: string) =>
  project ? 'projects/' + encodeURIComponent(project) + '/' + path : path;

const post = <T>(path: string, body?: unknown) =>
  soloRequest<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

const durablePath = (id: string, project?: string) => scoped('requirements/' + encodeURIComponent(id) + '/runs', project);

function validatedRun(raw: unknown, id: string, project: string): SoloDurableRun {
  const run = raw as Partial<SoloDurableRun> | null;
  if (!run || typeof run.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(run.id)
    || run.requirementId !== id || run.project !== project
    || !Object.hasOwn(durableRunLabels, run.status ?? '') || !Object.hasOwn(statusLabels, run.requirementStatus ?? '')
    || typeof run.createdAt !== 'string' || !Number.isFinite(Date.parse(run.createdAt))
    || typeof run.updatedAt !== 'string' || !Number.isFinite(Date.parse(run.updatedAt))
    || ![run.attempt, run.maxAttempts, run.stepsCompleted].every(n => Number.isInteger(n) && Number(n) >= 0)
    || typeof run.cancelRequested !== 'boolean'
    || (run.actor !== undefined && (typeof run.actor !== 'string' || new TextEncoder().encode(run.actor).length > 256))
    || (run.skillPublicationPending !== undefined && typeof run.skillPublicationPending !== 'boolean')
    || (run.error !== undefined && typeof run.error !== 'string')
    || (run.startedAt !== undefined && typeof run.startedAt !== 'string')
    || (run.finishedAt !== undefined && typeof run.finishedAt !== 'string')) {
    throw new Error('后台运行响应与当前工单不一致，无法确认结果');
  }
  return run as SoloDurableRun;
}

const runIDPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const taskCenterCursorPattern = /^[A-Za-z0-9_-]+={0,2}$/;
export function validateTaskCenterPage(raw: unknown, filter: TaskCenterFilter): TaskCenterPage {
  const page = raw as Partial<TaskCenterPage> | null;
  if ((filter.limit!==undefined&&(!Number.isInteger(filter.limit)||filter.limit<1||filter.limit>100))||(filter.kind!==undefined&&!['solo_dev','solo_dev_collaboration'].includes(filter.kind))||!page || !Array.isArray(page.runs) || page.runs.length > (filter.limit ?? 50)
    || page.scope !== (filter.project === undefined ? 'all' : 'project')
    || (page.storage !== 'postgresql' && page.storage !== 'oss')
    || typeof page.globalAdmissionEnforced !== 'boolean'
    || (page.storage === 'oss' && page.globalAdmissionEnforced)
    || (page.nextCursor !== undefined && (typeof page.nextCursor !== 'string' || page.nextCursor.length > 512 || !taskCenterCursorPattern.test(page.nextCursor)))) {
    throw new Error('后台任务列表响应不符合服务端合同，无法确认数据范围');
  }
  const seen = new Set<string>();
  const runs = page.runs.map(row => {
    if (!row || !['solo_dev','solo_dev_collaboration'].includes(row.kind) || (filter.kind!==undefined&&row.kind!==filter.kind) || typeof row.project !== 'string'||row.kind==='solo_dev_collaboration'&&(!row.project||!/^run-[a-f0-9]{32}$/.test(row.id))
      || (row.project !== '' && !soloProjectNamePattern.test(row.project))
      || typeof row.requirementId !== 'string' || !runIDPattern.test(row.requirementId)
      || typeof row.actor !== 'string' || !row.actor || new TextEncoder().encode(row.actor).length > 256
      || (filter.project !== undefined && row.project !== filter.project)
      || (filter.status !== undefined && row.status !== filter.status)
      || (filter.actor !== undefined && row.actor !== filter.actor)) {
      throw new Error('后台任务列表含不一致的项目、发起人或运行状态');
    }
    const run = validatedRun(row, row.requirementId, row.project);
    const identity = JSON.stringify([run.project, run.id]);
    if (seen.has(identity)) throw new Error('后台任务列表包含重复运行编号');
    seen.add(identity);
    return { id:run.id,requirementId:run.requirementId,project:run.project,status:run.status,createdAt:run.createdAt,updatedAt:run.updatedAt,...(run.startedAt?{startedAt:run.startedAt}:{}),...(run.finishedAt?{finishedAt:run.finishedAt}:{}),attempt:run.attempt,maxAttempts:run.maxAttempts,stepsCompleted:run.stepsCompleted,requirementStatus:run.requirementStatus,cancelRequested:run.cancelRequested,actor:row.actor,kind:row.kind,...(run.skillPublicationPending!==undefined?{skillPublicationPending:run.skillPublicationPending}:{}),...(run.error?{error:run.error}:{}) };
  });
  return {runs,scope:page.scope!,storage:page.storage!,globalAdmissionEnforced:page.globalAdmissionEnforced,...(page.nextCursor?{nextCursor:page.nextCursor}:{})};
}

export function validateTaskCenterCapacity(raw:unknown,project?:string):TaskCenterCapacity {
  const c=raw as Partial<TaskCenterCapacity>|null;
  const count=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
  const counts=(v:{active:number;running:number}|undefined)=>!!v&&count(v.active)&&count(v.running)&&v.running<=v.active;
  if(!c||!['postgresql','oss'].includes(c.storage??'')||typeof c.globalAdmissionEnforced!=='boolean'||!c.limits||![c.limits.projectActive,c.limits.globalActive,c.limits.globalRunning,c.limits.actorActive].every(n=>count(n)&&n>0)||c.limits.globalRunning>c.limits.globalActive||!c.asOf||!Number.isFinite(Date.parse(c.asOf))||
     (c.storage==='oss'&&(c.globalAdmissionEnforced||c.global!==undefined||c.actor!==undefined))|| (c.globalAdmissionEnforced&&(!counts(c.global)||!c.actor||!count(c.actor.active)||c.actor.active>c.global!.active)) || (c.global!==undefined&&!counts(c.global)) ||(c.actor!==undefined&&!count(c.actor.active)) ||(project!==undefined?!counts(c.project):c.project!==undefined))throw new Error('后台准入容量响应不符合服务端合同，无法确认');
  return {storage:c.storage!,globalAdmissionEnforced:c.globalAdmissionEnforced,limits:{projectActive:c.limits.projectActive,globalActive:c.limits.globalActive,globalRunning:c.limits.globalRunning,actorActive:c.limits.actorActive},asOf:c.asOf,...(c.global?{global:{active:c.global.active,running:c.global.running}}:{}),...(c.actor?{actor:{active:c.actor.active}}:{}),...(c.project?{project:{active:c.project.active,running:c.project.running}}:{})};
}

export const soloDevApi = {
  projects: () => soloRequest<SoloProjects>('projects'),
  taskCenter: async (filter: TaskCenterFilter = {}, signal?: AbortSignal) => {
    const query = new URLSearchParams();
    if (filter.project !== undefined) query.set('project', filter.project);
    if (filter.status !== undefined) query.set('status', filter.status);
    if (filter.actor !== undefined) query.set('actor', filter.actor);
    if (filter.kind !== undefined) query.set('kind', filter.kind);
    query.set('limit', String(filter.limit ?? 50));
    if (filter.cursor !== undefined) query.set('cursor', filter.cursor);
    return validateTaskCenterPage(await soloRequest<unknown>('task-center?' + query.toString(), { signal }), filter);
  },
  taskCenterCapacity: async (project?:string,signal?:AbortSignal)=>validateTaskCenterCapacity(await soloRequest<unknown>('task-center/capacity'+(project!==undefined?'?'+new URLSearchParams({project}).toString():''),{signal}),project),
  durableRuns: async (id: string, project = '', signal?: AbortSignal) => {
    const response = await soloRequest<{ runs: unknown[] }>(durablePath(id, project), { signal });
    if (!Array.isArray(response?.runs)) throw new Error('后台运行列表响应无法确认');
    return response.runs.map(run => validatedRun(run, id, project));
  },
  durableRun: async (id: string, runId: string, project = '', signal?: AbortSignal) => {
    const response = await soloRequest<{ run: unknown }>(durablePath(id, project) + '/' + encodeURIComponent(runId), { signal });
    const run = validatedRun(response?.run, id, project);
    if (run.id !== runId) throw new Error('后台运行编号不一致，无法确认结果');
    return run;
  },
  submitDurableRun: async (id: string, project: string, key: string) => {
    const response = await soloRequest<{ run: unknown }>(durablePath(id, project), {
      method: 'POST', headers: { 'Idempotency-Key': key },
    });
    return validatedRun(response?.run, id, project);
  },
  cancelDurableRun: async (id: string, runId: string, project = '') => {
    const response = await soloRequest<{ run: unknown }>(durablePath(id, project) + '/' + encodeURIComponent(runId) + '/cancel', { method: 'POST' });
    const run = validatedRun(response?.run, id, project);
    if (run.id !== runId) throw new Error('取消回执编号不一致，无法确认结果');
    return run;
  },
  overview: (project?: string) => soloRequest<SoloOverview>(scoped('overview', project)),
  requirements: async (project?: string) =>
    (await soloRequest<{ requirements: SoloRequirement[] }>(scoped('requirements', project))).requirements,
  requirement: (id: string, project?: string, signal?: AbortSignal) =>
    soloRequest<SoloRequirement>(scoped('requirements/' + encodeURIComponent(id), project), { signal }),
  verifyLocal: (id:string,project:string) => post<SoloRequirement>(scoped('requirements/' + encodeURIComponent(id) + '/verify-local',project),{}),
  deliverLocal: (id:string,project:string,revision:string) => post<SoloRequirement>(scoped('requirements/' + encodeURIComponent(id) + '/deliver-local',project),{revision}),
  reviewDelivery: (id: string, project: string, revision: string, decision: 'approve' | 'reject', resolution?:{resolution:'accept_verified_reference';resolutionReason:string}) =>
    post<SoloRequirement>(scoped('requirements/' + encodeURIComponent(id) + '/review', project), { revision, decision,...resolution }),
  create: (body: { title: string; body?: string; tags?: string[]; priority?: string }, project?: string) =>
    post<SoloRequirement>(scoped('requirements', project), body),
  intake: (body: { source?: string; from?: string; text: string }, project?: string) =>
    post<SoloRequirement>(scoped('intake', project), body),
  step: (id: string, project?: string) =>
    post<SoloRequirement>(scoped('requirements/' + encodeURIComponent(id) + '/step', project)),
  run: (id: string, project?: string) =>
    post<SoloRequirement>(scoped('requirements/' + encodeURIComponent(id) + '/run', project)),
  feedback: (id: string, body: { rating: number; comment: string }, project?: string) =>
    post<SoloLearning>(scoped('requirements/' + encodeURIComponent(id) + '/feedback', project), body),
  skills: async (project?: string) =>
    (await soloRequest<{ skills: SoloSkill[] }>(scoped('skills', project))).skills,
  learning: async (project?: string) =>
    (await soloRequest<{ learning: SoloLearning[] }>(scoped('learning', project))).learning,
  workspace: async (project?: string) =>
    (await soloRequest<{ files: WorkspaceFile[] }>(scoped('workspace', project))).files,
  demo: (project?: string) => post<DemoResult>(scoped('demo', project)),
  binding: (project?: string) => soloRequest<SoloBindingView>(scoped('binding', project)),
  bind: (body: { repo: SoloRepoRef; baseBranch?: string }, project?: string) =>
    post<SoloBindingView>(scoped('binding', project), body),
  config: () => soloRequest<SoloConfigView>('config'),
  saveConfig: (input: SoloConfigInput) =>
    soloRequest<SoloConfigView>('config', { method: 'PUT', body: JSON.stringify(input) }),
  refineList: async (project?: string) =>
    (await soloRequest<{ experiments: RefineExperiment[] }>(scoped('refine', project))).experiments,
  refine: (id: string, project?: string) =>
    soloRequest<RefineExperiment>(scoped('refine/' + encodeURIComponent(id), project)),
  startRefine: (body: { requirementId: string; skillName?: string }, project?: string) =>
    post<RefineExperiment>(scoped('refine', project), body),
  refineProposal: (id: string, body: RefineEdit, project?: string) =>
    post<RefineExperiment>(scoped('refine/' + encodeURIComponent(id) + '/proposal', project), body),
  refineProbe: (id: string, project?: string) =>
    post<RefineExperiment>(scoped('refine/' + encodeURIComponent(id) + '/probe', project)),
  refineReview: (id: string, body: { approve: boolean; comment?: string }, project?: string) =>
    post<RefineExperiment>(scoped('refine/' + encodeURIComponent(id) + '/review', project), body),
};

export const soloDevError = (err: unknown) => (err instanceof Error ? err.message : '操作失败，请重试');
