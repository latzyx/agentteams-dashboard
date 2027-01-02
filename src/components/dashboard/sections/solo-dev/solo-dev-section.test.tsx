import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {materializationFixture} from '@/lib/solo-dev-materialization.test-fixture';
import type {CollaborationRecord} from '@/lib/solo-dev-collaboration-api';
import { soloDevApi, type SoloDurableRun } from '@/lib/solo-dev-api';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { SoloDevSection } from './solo-dev-section';

type Call = { url: string; method: string; body?: unknown; key?: string | null };
const calls: Call[] = [];

const configView = {
  config: {
    execLayer: 'git-sandbox', execRoot: 'C:/solodev-rt', execRuntime: 'builtin',
    execAdapter: '', refineAdapter: '', updatedAt: '2027-01-02T01:23:45Z', updatedBy: 'admin',
  },
  effective: {
    execLayer: 'git-sandbox', execRoot: 'C:/solodev-rt', execRuntime: 'builtin',
    sources: {
      execLayer: 'stored', execRoot: 'stored', execRuntime: 'default',
      execAdapter: 'default', refineAdapter: 'default',
    },
    warnings: [] as string[],
  },
  registered: { execAdapters: ['codex'], refineProposers: ['heuristic'] },
  envNames: {
    execLayer: 'AGENTTEAMS_SOLODEV_EXEC',
    execRoot: 'AGENTTEAMS_SOLODEV_EXEC_ROOT',
    execRuntime: 'AGENTTEAMS_SOLODEV_EXEC_RUNTIME',
    execAdapter: 'AGENTTEAMS_SOLODEV_EXEC_ADAPTER',
    refineAdapter: 'AGENTTEAMS_SOLODEV_REFINE_ADAPTER',
  },
};
let configPayload: Record<string, unknown> = {};
let configPutStatus = 200;

type MockRefine = {
  id: string; skillName: string; baseRequirementId: string; status: string;
  createdAt: string; updatedAt: string;
  edit?: Record<string, unknown>;
  evidence?: Record<string, unknown>;
  review?: Record<string, unknown>;
  probeBaseId?: string; probeEditId?: string; note?: string;
};
let refineStore: MockRefine[] = [];
let bindingExecution: Record<string, unknown> | null = null;
let requirementsData: Array<Record<string, unknown>> = [];
let workspaceFiles: Array<Record<string, unknown>> = [];
let projectsData: Array<{ name: string; team: string }> = [];
let durableStore = new Map<string, SoloDurableRun[]>();
let admittedKeys = new Map<string, SoloDurableRun>();
let durableGetStatus = 200;
let workbenchDetailStatus=200;let workbenchCollaboration:CollaborationRecord|null=null;
let durableSubmitStatus = 202;
let loseSubmitReply = false;
let loseCancelReply = false;
let delaySubmit: Promise<void> | null = null;
function runFor(project: string, requirementId: string, id = 'run-fixture'): SoloDurableRun {
  return { id, requirementId, project, status: 'queued', createdAt: req.updatedAt, updatedAt: req.updatedAt,
    attempt: 0, maxAttempts: 3, stepsCompleted: 0, requirementStatus: 'planned', cancelRequested: false };
}
function runScope(project: string, id: string) { return JSON.stringify([project, id]); }


const req = {
  id: 'req-1', title: '为表单增加必填项校验', body: '提交时校验', source: 'demo',
  tags: ['表单', '校验'], priority: 'P0', status: 'done',
  createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:01:00Z',
  skillName: 'solo-form-validation', matchedSkills: [],
  healAttempts: 1, plan: [], runs: [],
  timeline: [{ at: '2027-01-01T00:00:30Z', actor: '回归自修', action: 'done', detail: '检查项全部通过' }],
};

function mockApi() {
  calls.length = 0;
  useAgentTeamsStore.setState({ sessionUser: 'admin', sessionMode: 'matrix', controllerUrl: 'http://controller.test' });
  durableStore = new Map(); admittedKeys = new Map();
  durableGetStatus = 200; workbenchDetailStatus=200;workbenchCollaboration=null; durableSubmitStatus = 202; loseSubmitReply = false; loseCancelReply = false; delaySubmit = null;
  configPayload = { ...configView };
  configPutStatus = 200;
  refineStore = [];
  bindingExecution = null;
  requirementsData = [req];
  workspaceFiles = [{
    path: 'solodev/workspace/example/src/validation.js',
    content: 'export const validate = () => true;',
    updatedAt: req.updatedAt,
  }];
  projectsData = [{ name: 'web', team: 'web' }, { name: 'ops', team: 'ops' }];
  vi.stubGlobal('fetch', vi.fn(async (input: string, options: RequestInit = {}) => {
    const call: Call = {
      url: String(input), method: options.method ?? 'GET',
      body: options.body ? JSON.parse(String(options.body)) : undefined,
      key: new Headers(options.headers).get('Idempotency-Key'),
    };
    calls.push(call);
    const path = call.url;
    if (call.method === 'GET' && path.includes('/overview')) {
      return Response.json({
        team: 'solo-dev-team', stages: [{ id: 'done', label: '技能沉淀', count: 1 }],
        stats: {
          requirements: requirementsData.length, done: 1, skills: 1, learning: 1,
          reuses: 0, heals: 1, needsHuman: 0,
        },
        recentEvents: [], intakeExample: '请为表单增加必填项校验',
      });
    }
    const durableMatch = /\/solo-dev(?:\/projects\/([^/]+))?\/requirements\/([^/]+)\/runs(?:\/([^/]+))?(?:\/(cancel))?\/?$/.exec(path);
    if (durableMatch) {
      const [, named, requirementId, runId, cancel] = durableMatch;
      const project = named ?? '';
      const scope = runScope(project, requirementId);
      const records = durableStore.get(scope) ?? [];
      if (call.method === 'GET') {
        if (durableGetStatus !== 200) return Response.json({ error: '后台运行不可读取' }, { status: durableGetStatus });
        return Response.json(runId ? { run: records.find(r => r.id === runId) } : { runs: records });
      }
      if (cancel && runId) {
        const run = records.find(r => r.id === runId)!;
        run.cancelRequested = true;
        if (loseCancelReply) throw new TypeError('Disconnected');
        return Response.json({ run });
      }
      if (durableSubmitStatus !== 202) return Response.json({ error: '后台提交不允许' }, { status: durableSubmitStatus });
      const key = scope + '/' + call.key;
      let run = admittedKeys.get(key);
      if (!run) {
        run = runFor(project, requirementId, 'run-' + String(admittedKeys.size + 1));
        durableStore.set(scope, [run, ...records]); admittedKeys.set(key, run);
      }
      if (delaySubmit) await delaySubmit;
      if (loseSubmitReply) throw new TypeError('Disconnected');
      return Response.json({ run }, { status: 202 });
    }
    if(call.method==='GET'&&/\/requirements\/[^/]+\/collaboration\/?$/.test(path)&&workbenchCollaboration)return Response.json({enabled:true,required:true,collaboration:workbenchCollaboration});
    const detailMatch = /\/requirements\/([^/]+)\/?$/.exec(path);
    if (call.method === 'GET' && detailMatch && workbenchDetailStatus!==200) return Response.json({error:'forbidden'},{status:workbenchDetailStatus});
    if (call.method === 'GET' && detailMatch) return Response.json(requirementsData.find(r=>r.id===detailMatch[1])??{}, {status:requirementsData.some(r=>r.id===detailMatch[1])?200:404});
    if (call.method === 'GET' && path.includes('/requirements')) return Response.json({ requirements: requirementsData });
    if (call.method === 'GET' && path.includes('/skills')) {
      return Response.json({ skills: [{ name: 'solo-form-validation', version: 2, path: 'teams/solo-dev-team/skills/solo-form-validation/SKILL.md', description: '校验流程', cue: '表单校验场景', tags: ['表单'], steps: ['实现校验'], lessons: ['提示定位到字段'], reuseCount: 0, createdAt: req.createdAt, updatedAt: req.updatedAt }] });
    }
    if (call.method === 'GET' && path.includes('/learning')) return Response.json({ learning: [] });
    if (call.method === 'GET' && path.includes('/workspace')) return Response.json({ files: workspaceFiles });
    if (path.includes('/binding')) {
      if (call.method === 'POST') {
        const body = (call.body ?? {}) as { repo?: unknown; baseBranch?: string };
        return Response.json({ execution: { layer: 'git-sandbox', source: body.repo, baseBranch: body.baseBranch } });
      }
      return Response.json({ execution: bindingExecution });
    }
    if (path.includes('/refine')) {
      const actionMatch = path.match(/\/refine\/([^/]+)\/(proposal|probe|review)\/?$/);
      if (actionMatch) {
        const exp = refineStore.find((e) => e.id === actionMatch[1]);
        if (exp && actionMatch[2] === 'proposal') {
          exp.edit = { skillName: exp.skillName, ...(call.body as Record<string, unknown>) };
        }
        if (exp && actionMatch[2] === 'probe') {
          exp.status = 'awaiting_review';
          exp.probeBaseId = 'req-probe-base';
          exp.probeEditId = 'req-probe-edit';
          exp.evidence = {
            base: { status: 'done', healAttempts: 0, merged: true, checksPassed: 3, checksTotal: 3 },
            probe: { status: 'done', healAttempts: 0, merged: true, checksPassed: 4, checksTotal: 4 },
            verdict: 'improved', note: '探针完成',
          };
        }
        if (exp && actionMatch[2] === 'review') {
          const body = (call.body ?? {}) as { approve?: boolean; comment?: string };
          exp.status = body.approve ? 'adopted' : 'rejected';
          exp.review = { approved: !!body.approve, by: 'admin', comment: body.comment, at: req.updatedAt };
        }
        return Response.json(exp ?? {});
      }
      if (call.method === 'GET') return Response.json({ experiments: refineStore });
      const body = (call.body ?? {}) as { requirementId: string; skillName?: string };
      const exp: MockRefine = {
        id: 'refine-1', skillName: body.skillName || 'solo-form-validation',
        baseRequirementId: body.requirementId, status: 'proposed',
        createdAt: req.createdAt, updatedAt: req.updatedAt,
      };
      refineStore.unshift(exp);
      return Response.json(exp);
    }
    if (call.method === 'POST' && path.includes('/feedback')) return Response.json({ id: 'learn-1', requirementId: 'req-1', skillName: 'solo-form-validation', kind: 'feedback', rating: 2, summary: '修正提示', appliedToSkill: true, at: req.updatedAt });
    if (call.method === 'POST' && path.includes('/intake')) return Response.json({ ...req, id: 'req-2', source: 'im', status: 'planned' });
    if (call.method === 'POST' && path.includes('/requirements')) return Response.json({ ...req, id: 'req-new', status: 'planned' });
    if (call.method === 'POST' && path.includes('/step')) return Response.json({ ...requirementsData[0], status: 'working' });
    if (path.includes('/solo-dev/config')) {
      if (call.method === 'PUT') {
        if (configPutStatus !== 200) {
          return Response.json({ error: '一人团队运行配置已被并发修改，请刷新后重试' }, { status: configPutStatus });
        }
        const body = (call.body ?? {}) as Record<string, string>;
        return Response.json({
          ...configView,
          config: { ...configView.config, ...body, updatedAt: '2027-01-02T02:00:00Z' },
        });
      }
      return Response.json(configPayload);
    }
    if (call.method === 'GET' && path.includes('/solo-dev/projects')) {
      return Response.json({ projects: projectsData, defaultTeam: 'solo-dev-team' });
    }
    return Response.json({});
  }));
}

function view() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}><SoloDevSection /></QueryClientProvider>);
}

async function selectTab(name: RegExp) {
  fireEvent.click(await screen.findByRole('button', { name }));
}

function clickGlobalConfig() {
  fireEvent.click(screen.getByRole('button', { name: /运行配置（全局）/ }));
}

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
beforeAll(() => { HTMLElement.prototype.scrollIntoView = vi.fn(); });
afterAll(() => {
  if (originalScrollIntoView) HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
});
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); localStorage.clear(); useAgentTeamsStore.setState({ sessionUser: null, sessionMode: null }); vi.unstubAllGlobals(); });

describe('一人开发团队页面', () => {
  it('默认进入工单清单：阶段筛选、搜索与清除筛选', async () => {
    mockApi();
    view();
    expect(await screen.findByText('工单清单 (1)')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '阶段筛选' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '工单 为表单增加必填项校验' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('搜索工单'), { target: { value: '不存在的关键字' } });
    expect(screen.getByText('没有符合当前搜索或筛选条件的工单')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    expect(screen.getByRole('button', { name: '工单 为表单增加必填项校验' })).toBeInTheDocument();

    const filters = screen.getByRole('group', { name: '阶段筛选' });
    fireEvent.click(within(filters).getByRole('button', { name: /待人工 0/ }));
    expect(screen.getByText('没有符合当前搜索或筛选条件的工单')).toBeInTheDocument();
    fireEvent.click(within(filters).getByRole('button', { name: /流程结束 1/ }));
    expect(screen.getByRole('button', { name: '工单 为表单增加必填项校验' })).toBeInTheDocument();
  });

  it('工单多时分页、切换每页条数并按优先级排序', async () => {
    mockApi();
    requirementsData = Array.from({ length: 25 }, (_, index) => {
      const n = String(index + 1).padStart(2, '0');
      return {
        ...req,
        id: `req-${n}`,
        title: `工单 T${n}`,
        priority: index === 0 ? 'P0' : 'P1',
        createdAt: `2027-01-${n}T00:00:00Z`,
        updatedAt: `2027-01-${n}T00:00:00Z`,
      };
    });
    view();
    expect(await screen.findByText('工单清单 (25)')).toBeInTheDocument();
    expect(await screen.findByText('共 25 个工单 · 第 1 / 2 页')).toBeInTheDocument();
    // 默认按更新时间倒序：最新的 T25 在第一页，最早的 T01 在第二页
    expect(screen.getByRole('button', { name: '工单 工单 T25' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '工单 工单 T01' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByText('共 25 个工单 · 第 2 / 2 页')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '工单 工单 T01' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('每页条数'), { target: { value: '10' } });
    expect(screen.getByText('共 25 个工单 · 第 1 / 3 页')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('排序方式'), { target: { value: 'priority' } });
    const rows = screen.getAllByRole('button', { name: /^工单 工单 T/ });
    expect(rows[0]).toHaveAccessibleName('工单 工单 T01');
  });

  it('通过对话框提交新工单', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    fireEvent.click(screen.getByRole('button', { name: /提交工单/ }));
    fireEvent.change(await screen.findByLabelText('工单标题'), { target: { value: '为列表增加筛选' } });
    fireEvent.change(screen.getByLabelText('工单标签'), { target: { value: '列表, 筛选' } });
    fireEvent.click(screen.getByRole('button', { name: /接单拆解/ }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && /\/solo-dev\/requirements\/?$/.test(c.url));
      expect(post?.body).toMatchObject({
        title: '为列表增加筛选', priority: 'P1', tags: ['列表', '筛选'],
      });
    });
  });

  it('技能沉淀、设置页 IM 接单与跳转环境页', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    await selectTab(/^技能/);
    expect(await screen.findByText('solo-form-validation')).toBeInTheDocument();
    expect(screen.getByText(/提示定位到字段/)).toBeInTheDocument();

    await selectTab(/^设置/);
    expect(await screen.findByText('系统信息')).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('IM 消息内容'), { target: { value: '请为表单增加校验提示' } });
    fireEvent.click(screen.getByRole('button', { name: /从 IM 文本生成需求/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/intake'))).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /前往环境与发布/ }));
    expect(await screen.findByText('工单环境流水线')).toBeInTheDocument();
  });

  it('多系统：侧栏系统列表可直接切换并按路径寻址整页刷新', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/overview/'))).toBe(true);
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/'))).toBe(false);

    const systems = screen.getByRole('navigation', { name: '系统列表' });
    expect(within(systems).getByRole('button', { name: '系统 默认系统' })).toBeInTheDocument();
    expect(within(systems).getByRole('button', { name: '系统 web' })).toBeInTheDocument();
    expect(within(systems).getByRole('button', { name: '系统 ops' })).toBeInTheDocument();

    fireEvent.click(within(systems).getByRole('button', { name: '系统 web' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/overview/'))).toBe(true),
    );
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/requirements/'))).toBe(true);
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/skills/'))).toBe(true);
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/binding/'))).toBe(true);
    await selectTab(/^精炼实验/);
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/refine/'))).toBe(true),
    );
  });

  it('新建系统：说明默认云盘工作区，非法系统名不发请求', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    fireEvent.click(screen.getByRole('button', { name: /新建系统/ }));
    expect(await screen.findByText(/每个系统默认使用云盘工作区（无需 Git）/)).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('系统名称'), { target: { value: 'DEMO' } });
    fireEvent.change(screen.getByLabelText('工单标题'), { target: { value: '为示例系统增加健康检查页' } });
    fireEvent.click(screen.getByRole('button', { name: /创建系统并接入工单/ }));
    expect(await screen.findByText(/系统名不合法/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('系统名称'), { target: { value: 'demo-app' } });
    fireEvent.click(screen.getByRole('button', { name: /创建系统并接入工单/ }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.url.includes('/solo-dev/projects/demo-app/requirements/'))).toBe(true),
    );
  });

  it('工单详情：环境流水线、交互记录、反馈校验与返回', async () => {
    mockApi();
    requirementsData=[{...req,delivery:{state:'approved',mode:'embedded_demo',revision:'a'.repeat(64),author:'alice',reviewer:'bob',reviewedAt:req.updatedAt,files:[{path:'example.js',sha256:'b'.repeat(64)}],checks:[{name:'静态检查',ok:true}]}}];
    view();
    await screen.findByText('工单清单 (1)');
    const row = await screen.findByRole('button', { name: '工单 为表单增加必填项校验' });
    expect(screen.queryByRole('heading', { name: '为表单增加必填项校验' })).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(await screen.findByRole('heading', { name: '为表单增加必填项校验' })).toBeInTheDocument();
    expect(screen.getAllByText('环境与发布').length).toBeGreaterThan(0);
    expect(screen.getByText('云盘工作区（无需 Git）')).toBeInTheDocument();
    expect(screen.getByText('需求与计划')).toBeInTheDocument();
    expect(screen.getByText('执行与验证')).toBeInTheDocument();
    expect(screen.getByText('证据审核')).toBeInTheDocument();
    expect(screen.getAllByText('流程结束')[0]).toBeInTheDocument();
    expect(screen.getByText('工单操作流水（1）')).toBeInTheDocument();
    expect(screen.getByText('检查项全部通过')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '工单操作' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '工单属性' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: '2 分' }));
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    expect(await screen.findByText(/评分 ≤ 3 时请填写纠正意见/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/feedback'))).toBe(false);
    fireEvent.change(screen.getByLabelText('纠正或评价'), { target: { value: '修正：提示要定位到字段' } });
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/feedback'))).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /返回工单清单/ }));
    await waitFor(() => expect(screen.getByText('工单清单 (1)')).toBeInTheDocument());
  });

  it('待入沙箱工单的动作按钮为「获取环境到沙箱」并推进状态', async () => {
    mockApi();
    configPayload = { ...configView, effective: { ...configView.effective, execLayer: 'embedded' } };
    requirementsData = [{ ...req, status: 'planned', timeline: [], session: undefined }];
    view();
    await screen.findByText('工单清单 (1)');
    fireEvent.click(await screen.findByRole('button', { name: '工单 为表单增加必填项校验' }));
    expect(await screen.findByRole('button', { name: '开始执行（同步单步）' })).toBeInTheDocument();
    expect(screen.getByText(/计划已记录，下一步准备执行环境/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '开始执行（同步单步）' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '开始执行（同步单步）' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/requirements/req-1/step'))).toBe(true));
  });

  it('具名 Git 试点深链默认完整工作台，旧侧滑可返回并隐藏权限撤销后的内容',async()=>{
    mockApi();const project='pytimeparse-edit-pilot';projectsData=[{name:project,team:project}];
    workbenchCollaboration=materializationFixture('success',project,'req-1');
    requirementsData=[{...req,status:'planned',delivery:{mode:'local_verified_fixture',state:'draft',localCase:'github-pytimeparse-typed-materialization-v2'}}];
    window.history.replaceState(null,'',`/#workbench/solo-dev?project=${project}&ticket=req-1`);
    view();expect(await screen.findByRole('region',{name:'一人团队独立工作台'})).toBeVisible();expect(await screen.findByRole('heading',{name:req.title})).toBeVisible();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'使用侧滑详情'}));
    expect(await screen.findByRole('dialog')).toBeVisible();expect(window.location.hash).toContain('view=drawer');
    fireEvent.click(screen.getByRole('button',{name:'展开工作台'}));expect(await screen.findByRole('region',{name:'一人团队独立工作台'})).toBeVisible();expect(window.location.hash).toContain('view=workspace');
    workbenchDetailStatus=403;fireEvent.click(screen.getByRole('button',{name:'刷新当前工作台'}));
    expect(await screen.findByText('工单访问失效，未展示之前记录。')).toBeVisible();expect(screen.queryByRole('heading',{name:req.title})).not.toBeInTheDocument();
  });

  it('可信编辑已形成候选但证据未冻结：阶段不误称未开始，实际操作流水使用可读名称', async () => {
    mockApi();
    requirementsData=[{...req,status:'planned',delivery:{mode:'local_verified_fixture',state:'draft',localCase:'github-pytimeparse-typed-materialization-v2'},timeline:[{at:req.updatedAt,actor:'system',action:'trusted_materialization_completed',detail:'新 Git 候选及真实独立测试已保存；未发布'}]}];
    view();await screen.findByText('工单清单 (1)');
    fireEvent.click(await screen.findByRole('button',{name:'工单 为表单增加必填项校验'}));
    expect(await screen.findByText('证据冻结与交付阶段')).toBeInTheDocument();
    expect(screen.getByText(/实际 Agent Loop 运行、代码候选和独立测试以上方真实回执为准/)).toBeInTheDocument();
    expect(screen.getByText('新候选及独立测试已取得')).toBeInTheDocument();
    expect(screen.queryByText(/并不代表已开始生成代码/)).not.toBeInTheDocument();
  });

  it('环境页：默认云盘工作区、阶段流水线计数可点击筛选', async () => {
    mockApi();
    requirementsData = [
      req,
      { ...req, id: 'req-uat', title: 'UAT 待验收工单', status: 'delivered', updatedAt: '2027-01-01T03:00:00Z' },
      { ...req, id: 'req-dev', title: '沙箱中的工单', status: 'working', updatedAt: '2027-01-01T02:00:00Z' },
    ];
    view();
    await screen.findByText('工单清单 (3)');
    await selectTab(/^环境/);
    expect(await screen.findByText('默认环境')).toBeInTheDocument();
    expect(screen.getAllByText('云盘工作区').length).toBeGreaterThan(0);
    expect(screen.getByText('无需 Git')).toBeInTheDocument();
    expect(screen.getByText('enterprise/solo-dev.json')).toBeInTheDocument();
    expect(await screen.findByText(/1 个 · 最近更新/)).toBeInTheDocument();
    expect(await screen.findByText('未连接 · 使用云盘工作区')).toBeInTheDocument();
    expect(screen.getByText(/默认存放在云盘工作区（无需 Git）/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '筛选 审核 / 历史交付 工单' }));
    expect(await screen.findByText('工单清单 (3)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '工单 UAT 待验收工单' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '工单 为表单增加必填项校验' })).not.toBeInTheDocument();
  });

  it('环境页：绑定 Git 仓库对话框校验并保存绑定', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    await selectTab(/^环境/);
    expect(await screen.findByText('Git 仓库（可选）')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /连接 Git 仓库/ }));
    fireEvent.change(await screen.findByLabelText('仓库地址'), { target: { value: 'https://git.local/new.git' } });
    fireEvent.change(screen.getByLabelText('基线分支'), { target: { value: 'develop' } });
    fireEvent.click(screen.getByRole('button', { name: /保存绑定/ }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.url.includes('/solo-dev/binding'));
      expect(post?.body).toEqual({ repo: { kind: 'remote', url: 'https://git.local/new.git' }, baseBranch: 'develop' });
    });
    expect((await screen.findAllByText(/https:\/\/git.local\/new.git/)).length).toBeGreaterThan(0);
  });

  it('环境页：未启用 git-sandbox 时提示并跳转运行配置，零值时间不显示', async () => {
    mockApi();
    bindingExecution = null;
    configPayload = {
      ...configView,
      config: {},
      effective: {
        ...configView.effective,
        execLayer: 'embedded',
        execRoot: '',
        warnings: [],
      },
    };
    view();
    await screen.findByText('工单清单 (1)');
    await selectTab(/^环境/);
    expect(await screen.findByText('启用 git-sandbox 执行层')).toBeInTheDocument();
    expect(await screen.findByText(/Git 沙箱未启用/)).toBeInTheDocument();
    expect((await screen.findAllByText(/当前全局执行层/)).length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole('button', { name: /前往运行配置（全局）/ }));
    expect(await screen.findByText('尚未在后台保存过配置')).toBeInTheDocument();
    expect(screen.getByText('当前生效值（全局，对所有系统生效）')).toBeInTheDocument();
  });

  it('技能精炼实验：保留历史读取，不在证据不足时开放写操作', async () => {
    mockApi();
    view();
    await selectTab(/^精炼实验/);
    expect(await screen.findByText('技能精炼实验（0）')).toBeInTheDocument();
    expect(screen.getByText(/尚无独立 A\/B 业务验收证据/)).toBeInTheDocument();
    expect(screen.getByLabelText('精炼基线工单')).toBeDisabled();
    expect(screen.getByRole('button',{name:/创建精炼实验/})).toBeDisabled();
    expect(calls.some(c=>c.method==='POST'&&c.url.includes('/refine'))).toBe(false);
  });

  it('运行配置：展示生效来源与环境变量名，保存后 PUT 五字段并刷新视图', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    await clickGlobalConfig();
    expect(await screen.findByText('C:/solodev-rt')).toBeInTheDocument();
    expect(screen.getAllByText('后台已配置').length).toBeGreaterThan(0);
    expect(screen.getByText('AGENTTEAMS_SOLODEV_EXEC_RUNTIME')).toBeInTheDocument();
    expect(screen.getByLabelText('执行层')).toHaveValue('git-sandbox');
    expect(screen.getByLabelText('运行时')).toHaveValue('builtin');
    expect(screen.getByLabelText('git-sandbox 根目录')).toHaveValue('C:/solodev-rt');
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/config'))).toBe(true);
    expect(screen.getByRole('button', { name: /保存并热生效/ })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('执行层'), { target: { value: 'embedded' } });
    fireEvent.change(screen.getByLabelText('技能精炼提案器'), { target: { value: 'heuristic' } });
    expect(screen.getByText('有未保存修改')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /保存并热生效/ }));
    await waitFor(() => {
      const put = calls.find((c) => c.method === 'PUT' && c.url.includes('/solo-dev/config'));
      expect(put?.body).toEqual({
        execLayer: 'embedded', execRoot: 'C:/solodev-rt', execRuntime: 'builtin',
        execAdapter: '', refineAdapter: 'heuristic',
      });
    });
    await waitFor(() => expect(screen.getByLabelText('执行层')).toHaveValue('embedded'));
    expect(screen.getByLabelText('技能精炼提案器')).toHaveValue('heuristic');
  });

  it('看板视图：按阶段分列展示工单，快捷操作必须先读取详情', async () => {
    mockApi();
    requirementsData = [
      { ...req, id: 'req-plan', title: '待入沙箱工单', status: 'planned', timeline: [] },
      { ...req, id: 'req-done', title: '已沉淀工单', status: 'done' },
    ];
    view();
    await screen.findByText('工单清单 (2)');
    fireEvent.click(screen.getByRole('button', { name: '看板' }));
    const board = await screen.findByRole('region', { name: '工单看板' });
    expect(within(board).getByText('待分析 / 开发')).toBeInTheDocument();
    expect(within(board).getByText('执行 / 验证')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '工单 待入沙箱工单' })).toBeInTheDocument();
    expect(screen.queryByText('共 2 个工单')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '查看执行状态 待入沙箱工单' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByText('服务端暂无后台运行记录。')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/requirements/req-plan/step'))).toBe(false);
  });

  it('运行配置：展示降级告警，harness 缺适配器提交前提示，409 显示并发冲突', async () => {
    mockApi();
    configPayload = {
      ...configView,
      config: {},
      effective: {
        ...configView.effective,
        execLayer: 'embedded',
        sources: { ...configView.effective.sources, execLayer: 'env', execRuntime: 'default' },
        warnings: ['harness 运行时仅在 git-sandbox 执行层下生效，当前执行层为 embedded，已回退 builtin'],
      },
      registered: { execAdapters: [], refineProposers: [] },
    };
    view();
    await screen.findByText('工单清单 (1)');
    await clickGlobalConfig();
    expect(
      await screen.findByText('harness 运行时仅在 git-sandbox 执行层下生效，当前执行层为 embedded，已回退 builtin'),
    ).toBeInTheDocument();
    expect(screen.getByText('环境变量')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('运行时'), { target: { value: 'harness' } });
    expect(screen.getByText(/当前没有已注册的 harness 适配器；/)).toBeInTheDocument();

    configPutStatus = 409;
    fireEvent.click(screen.getByRole('button', { name: /保存并热生效/ }));
    expect(await screen.findByText(/一人团队运行配置已被并发修改，请刷新后重试/)).toBeInTheDocument();
  });
});

describe('soloDevApi', () => {
  it('throws ApiError on upstream failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: '需求标题不能为空' }, { status: 400 })));
    await expect(soloDevApi.create({ title: '' })).rejects.toThrow('需求标题不能为空');
    vi.unstubAllGlobals();
  });
});

describe('持久化后台运行：服务端状态恢复与幂等操作', () => {
  async function openPlanned(external = false) {
    if (!external) configPayload = { ...configView, effective: { ...configView.effective, execLayer: 'embedded' } };
    requirementsData = [{ ...req, status: 'planned', timeline: [] }];
    const ui = view();
    fireEvent.click(await screen.findByRole('button', { name: '工单 为表单增加必填项校验' }));
    await screen.findByText('服务端暂无后台运行记录。');
    if (!external) await waitFor(() => expect(screen.getByRole('button', { name: '提交后台运行' })).toBeEnabled());
    return ui;
  }
  const submissions = () => calls.filter(c => c.method === 'POST' && /\/runs\/?$/.test(c.url));
  it('提交回执丢失后关闭页面并重新打开，使用同一幂等编号恢复唯一后台任务', async () => {
    mockApi();
    const ui = await openPlanned();
    loseSubmitReply = true;
    fireEvent.click(screen.getByRole('button', { name: '提交后台运行' }));
    await screen.findByText(/提交回执未确认/);
    expect(submissions()).toHaveLength(1);
    const firstKey = submissions()[0].key;
    expect(firstKey).toMatch(/^run-intent-/);
    expect(window.location.hash).toContain('ticket=req-1');
    ui.unmount();
    loseSubmitReply = false;
    view();
    // New QueryClient and no selected ticket state; restore only from URL + server.
    expect(await screen.findByText('run-1')).toBeInTheDocument();
    expect(await screen.findByText(/尚有提交编号等待确认/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '使用原编号重新获取回执' }));
    await waitFor(() => expect(submissions()).toHaveLength(2));
    expect(submissions()[1].key).toBe(firstKey);
    expect(admittedKeys.size).toBe(1);
    await waitFor(() => expect(screen.queryByText(/尚有提交编号等待确认/)).not.toBeInTheDocument());
    expect(screen.getByText('等待执行')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '开始执行（同步单步）' })).toBeDisabled();
  });

  it('重复点击仅发送一次请求，切换项目后晚到回执不污染另一项目', async () => {
    mockApi();
    const ui = await openPlanned();
    let resolveSubmit!: () => void;
    delaySubmit = new Promise<void>(resolve => { resolveSubmit = resolve; });
    const submit = screen.getByRole('button', { name: '提交后台运行' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(submissions()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '关闭详情' }));
    fireEvent.click(screen.getByRole('button', { name: '系统 web' }));
    fireEvent.click(await screen.findByRole('button', { name: '工单 为表单增加必填项校验' }));
    expect(await screen.findByText('服务端暂无后台运行记录。')).toBeInTheDocument();
    resolveSubmit();
    await waitFor(() => expect(screen.getByRole('button', { name: '提交后台运行' })).toBeEnabled());
    expect(screen.queryByText('run-1')).not.toBeInTheDocument();
    expect(window.location.hash).toContain('project=web');
    expect(submissions()).toHaveLength(1);
    expect(submissions()[0].url).not.toContain('/projects/web/');
    ui.unmount();
    view();
    expect(await screen.findByText('服务端暂无后台运行记录。')).toBeInTheDocument();
    expect(window.location.hash).toContain('project=web');
  });

  it('取消回执丢失只能查询同一运行，服务端确认后才显示已取消', async () => {
    mockApi();
    await openPlanned();
    fireEvent.click(screen.getByRole('button', { name: '提交后台运行' }));
    expect(await screen.findByText('run-1')).toBeInTheDocument();
    loseCancelReply = true;
    fireEvent.click(await screen.findByRole('button', { name: '取消运行 run-1' }));
    expect(await screen.findByText(/取消回执未确认/)).toBeInTheDocument();
    expect(await screen.findByText('已请求取消，等待后台确认')).toBeInTheDocument();
    expect(screen.queryByText('已取消')).not.toBeInTheDocument();
    const run = durableStore.get(runScope('', 'req-1'))![0];
    run.status = 'cancelled'; run.finishedAt = req.updatedAt;
    fireEvent.click(screen.getByRole('button', { name: '刷新后台运行' }));
    expect(await screen.findByText('已取消')).toBeInTheDocument();
    expect(calls.filter(c => c.method === 'POST' && c.url.includes('/cancel'))).toHaveLength(1);
  });

  it('服务端完成仅表示内嵌闭环和技能草稿，不声称共享技能已发布', async () => {
    mockApi();
    await openPlanned();
    fireEvent.click(screen.getByRole('button', { name: '提交后台运行' }));
    expect(await screen.findByText('run-1')).toBeInTheDocument();
    const run = durableStore.get(runScope('', 'req-1'))![0];
    run.status = 'succeeded'; run.requirementStatus = 'done'; run.skillPublicationPending = true;
    await waitFor(() => expect(screen.getByRole('button', { name: '刷新后台运行' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '刷新后台运行' }));
    expect(await screen.findByText('技能草稿已持久化，尚未发布共享技能库。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交后台运行' })).not.toBeInTheDocument();
  });

  it('全局启用外部运行但项目未绑定时，不提交后台或同步运行', async () => {
    mockApi();
    await openPlanned(true);
    expect(await screen.findByText(/请先绑定项目运行环境/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交后台运行' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '外部流转（证据协议待完善）' })).toBeDisabled();
    expect(submissions()).toHaveLength(0);
  });

  it('权限拒绝不自动回退同步提交，也不伪造成功', async () => {
    mockApi();
    await openPlanned();
    durableSubmitStatus = 403;
    fireEvent.click(screen.getByRole('button', { name: '提交后台运行' }));
    expect(await screen.findByText(/后台提交被拒绝/)).toBeInTheDocument();
    expect(submissions()).toHaveLength(1);
    expect(admittedKeys.size).toBe(0);
    expect(screen.queryByText(/尚有提交编号等待确认/)).not.toBeInTheDocument();
    expect(calls.some(c => c.method === 'POST' && /\/(step|run)\/?$/.test(c.url))).toBe(false);
  });

  it('旧 Controller 返回 404 时提示升级，不转入旧同步运行', async () => {
    mockApi();
    requirementsData = [{ ...req, status: 'planned' }];
    durableGetStatus = 404;
    view();
    fireEvent.click(await screen.findByRole('button', { name: '工单 为表单增加必填项校验' }));
    expect(await screen.findByText(/Controller 已升级支持后台运行接口/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交后台运行' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '开始执行（同步单步）' })).toBeDisabled();
    expect(submissions()).toHaveLength(0);
  });

  it('待人工核对和无权限读取会阻止重复提交', async () => {
    mockApi();
    requirementsData = [{ ...req, status: 'planned' }];
    durableStore.set(runScope('', 'req-1'), [{ ...runFor('', 'req-1'), status: 'needs_review' }]);
    view();
    fireEvent.click(await screen.findByRole('button', { name: '工单 为表单增加必填项校验' }));
    expect(await screen.findByText(/存在待人工核对的运行/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交后台运行' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '开始执行（同步单步）' })).toBeDisabled();
    durableGetStatus = 403;
    fireEvent.click(screen.getByRole('button', { name: '刷新后台运行' }));
    expect(await screen.findByText(/无法确认后台运行状态/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '提交后台运行' })).toBeDisabled();
    expect(submissions()).toHaveLength(0);
  });
});
