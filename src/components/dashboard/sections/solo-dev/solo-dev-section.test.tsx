import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { soloDevApi } from '@/lib/solo-dev-api';
import { SoloDevSection } from './solo-dev-section';

type Call = { url: string; method: string; body?: unknown };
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

const req = {
  id: 'req-1', title: '为表单增加必填项校验', body: '提交时校验', source: 'demo',
  tags: ['表单', '校验'], priority: 'P0', status: 'done',
  createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:01:00Z',
  skillName: 'solo-form-validation', matchedSkills: [],
  healAttempts: 1, plan: [], runs: [],
  timeline: [{ at: '2027-01-01T00:00:30Z', actor: '回归自修', action: '交付', detail: '检查项全部通过' }],
};

function mockApi() {
  calls.length = 0;
  configPayload = { ...configView };
  configPutStatus = 200;
  refineStore = [];
  bindingExecution = {
    layer: 'git-sandbox',
    source: { kind: 'remote', url: 'https://git.local/demo.git' },
    baseBranch: 'main',
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, options: RequestInit = {}) => {
    const call: Call = {
      url: String(input), method: options.method ?? 'GET',
      body: options.body ? JSON.parse(String(options.body)) : undefined,
    };
    calls.push(call);
    const path = call.url;
    if (call.method === 'GET' && path.includes('/overview')) {
      return Response.json({
        team: 'solo-dev-team', stages: [{ id: 'done', label: '技能沉淀', count: 1 }],
        stats: { requirements: 1, done: 1, skills: 1, learning: 1, reuses: 0, heals: 1, needsHuman: 0 },
        recentEvents: [], intakeExample: '请为表单增加必填项校验',
      });
    }
    if (call.method === 'GET' && path.includes('/requirements')) return Response.json({ requirements: [req] });
    if (call.method === 'GET' && path.includes('/skills')) {
      return Response.json({ skills: [{ name: 'solo-form-validation', version: 2, path: 'teams/solo-dev-team/skills/solo-form-validation/SKILL.md', description: '校验流程', cue: '表单校验场景', tags: ['表单'], steps: ['实现校验'], lessons: ['提示定位到字段'], reuseCount: 0, createdAt: req.createdAt, updatedAt: req.updatedAt }] });
    }
    if (call.method === 'GET' && path.includes('/learning')) return Response.json({ learning: [] });
    if (call.method === 'GET' && path.includes('/workspace')) return Response.json({ files: [] });
    if (path.includes('/binding')) {
      if (call.method === 'POST') {
        const body = (call.body ?? {}) as { repo?: unknown; baseBranch?: string };
        return Response.json({ execution: { layer: 'git-sandbox', source: body.repo, baseBranch: body.baseBranch } });
      }
      return Response.json({ execution: path.includes('/projects/') ? null : bindingExecution });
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
      return Response.json({ projects: [{ name: 'web', team: 'web' }], defaultTeam: 'solo-dev-team' });
    }
    return Response.json({});
  }));
}

function view() {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={cache}><SoloDevSection /></QueryClientProvider>);
}

async function selectTab(name: RegExp) {
  fireEvent.mouseDown(await screen.findByRole('tab', { name }), { button: 0 });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('一人开发团队页面', () => {
  it('概览展示统计与流程，工单清单为表格并可点进详情提交反馈', async () => {
    mockApi();
    view();
    expect(await screen.findByText('自动化流程')).toBeInTheDocument();
    expect(screen.getByText('工单总数')).toBeInTheDocument();
    await selectTab(/工单 \(1\)/);
    expect(await screen.findByText('工单清单 (1)')).toBeInTheDocument();
    await selectTab(/技能 \(1\)/);
    expect(await screen.findByText('solo-form-validation')).toBeInTheDocument();
    expect(screen.getByText(/表单校验场景/)).toBeInTheDocument();

    await selectTab(/工单 \(1\)/);
    fireEvent.click(await screen.findByRole('button', { name: '工单 为表单增加必填项校验' }));
    expect(await screen.findByRole('heading', { name: '为表单增加必填项校验' })).toBeInTheDocument();
    // 低分必须写纠正意见
    fireEvent.click(screen.getByRole('radio', { name: '2 分' }));
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    expect(await screen.findByText(/评分 ≤ 3 时请填写纠正意见/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST' && c.url.includes('/feedback'))).toBe(false);

    fireEvent.change(screen.getByLabelText('纠正或评价'), { target: { value: '修正：提示要定位到字段' } });
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/feedback'))).toBe(true));
  });

  it('工单清单支持搜索与状态筛选', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    await selectTab(/工单 \(1\)/);
    await screen.findByText('工单清单 (1)');
    fireEvent.change(screen.getByLabelText('搜索工单'), { target: { value: '不存在的关键字' } });
    expect(screen.getByText('没有符合当前搜索 / 筛选条件的工单。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
    expect(screen.getByRole('button', { name: '工单 为表单增加必填项校验' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /待人工 0/ }));
    expect(screen.getByText('没有符合当前搜索 / 筛选条件的工单。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /已沉淀 1/ }));
    expect(screen.getByRole('button', { name: '工单 为表单增加必填项校验' })).toBeInTheDocument();
  });

  it('通过对话框提交新工单', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    await selectTab(/工单 \(1\)/);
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

  it('技能沉淀、自我学习与设置页 IM 接单', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    await selectTab(/技能 \(1\)/);
    expect(await screen.findByText('solo-form-validation')).toBeInTheDocument();
    expect(screen.getByText(/提示定位到字段/)).toBeInTheDocument();
    await selectTab(/设置/);
    fireEvent.change(await screen.findByLabelText('IM 消息内容'), { target: { value: '请为表单增加校验提示' } });
    fireEvent.click(screen.getByRole('button', { name: /从 IM 文本生成需求/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/intake'))).toBe(true));
  });

  it('多系统：系统列表切换后按路径寻址整页刷新', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/overview/'))).toBe(true);
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/'))).toBe(false);

    expect(await screen.findByRole('button', { name: '系统 默认系统' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '系统 web' }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/overview/'))).toBe(true),
    );
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/requirements/'))).toBe(true);
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/skills/'))).toBe(true);
    expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/binding/'))).toBe(true);
    await selectTab(/精炼实验/);
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/refine/'))).toBe(true),
    );
  });

  it('新建系统：提交首条工单自动建档，非法系统名不发请求', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    fireEvent.click(screen.getByRole('button', { name: /新建系统/ }));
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

  it('工单详情展示交互记录与侧栏，并可返回工单清单', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    await selectTab(/工单 \(1\)/);
    const row = await screen.findByRole('button', { name: '工单 为表单增加必填项校验' });
    expect(screen.queryByRole('heading', { name: '为表单增加必填项校验' })).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(await screen.findByRole('heading', { name: '为表单增加必填项校验' })).toBeInTheDocument();
    expect(screen.getByText('交互记录（1）')).toBeInTheDocument();
    expect(screen.getByText('检查项全部通过')).toBeInTheDocument();
    expect(screen.queryByText('执行 / 回归 / 自修记录')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '工单操作' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '工单属性' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /返回工单清单/ }));
    await waitFor(() => expect(screen.getByText('工单清单 (1)')).toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: '为表单增加必填项校验' })).not.toBeInTheDocument();
  });

  it('设置页展示独立 Git 仓库连接并通过对话框保存绑定', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    await selectTab(/设置/);
    expect(await screen.findByText('Git 仓库与运行环境')).toBeInTheDocument();
    expect((await screen.findAllByText(/https:\/\/git.local\/demo.git/)).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '修改绑定' }));
    fireEvent.change(await screen.findByLabelText('仓库地址'), { target: { value: 'https://git.local/new.git' } });
    fireEvent.change(screen.getByLabelText('基线分支'), { target: { value: 'develop' } });
    fireEvent.click(screen.getByRole('button', { name: /保存绑定/ }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.url.includes('/solo-dev/binding'));
      expect(post?.body).toEqual({ repo: { kind: 'remote', url: 'https://git.local/new.git' }, baseBranch: 'develop' });
    });
  });

  it('设置页：全局未启用 git-sandbox 时提示并可跳到运行配置，零值时间不显示', async () => {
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
    await screen.findByText('自动化流程');
    await selectTab(/设置/);
    expect(await screen.findByText('尚未连接独立 Git 仓库')).toBeInTheDocument();
    expect(await screen.findByText(/连接独立 Git 仓库需要先启用 git-sandbox 执行层/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /前往运行配置（全局）/ }));
    expect(await screen.findByText('尚未在后台保存过配置')).toBeInTheDocument();
    expect(screen.getByText('当前生效值（全局，对所有系统生效）')).toBeInTheDocument();
  });

  it('技能精炼实验：创建、提交候选编辑、跑探针、人工采纳', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    await selectTab(/精炼实验/);
    expect(await screen.findByText('技能精炼实验（0）')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('精炼基线工单')).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText('精炼基线工单'), { target: { value: 'req-1' } });
    fireEvent.click(screen.getByRole('button', { name: /创建精炼实验/ }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && /\/solo-dev\/refine\/?$/.test(c.url));
      expect(post?.body).toEqual({ requirementId: 'req-1', skillName: 'solo-form-validation' });
    });
    expect(await screen.findByText('refine-1')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('候选经验教训'), { target: { value: '错误提示应定位到具体字段' } });
    fireEvent.click(screen.getByRole('button', { name: /提交候选编辑/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/refine/refine-1/proposal'))).toBe(true));

    fireEvent.click(await screen.findByRole('button', { name: /运行探针对比/ }));
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.includes('/refine/refine-1/probe'))).toBe(true));
    expect(await screen.findByText('优于基线')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('审核意见'), { target: { value: '证据充分，采纳' } });
    fireEvent.click(screen.getByRole('button', { name: /采纳并回写技能/ }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.url.includes('/refine/refine-1/review'));
      expect(post?.body).toEqual({ approve: true, comment: '证据充分，采纳' });
    });
    expect((await screen.findAllByText('已采纳')).length).toBeGreaterThan(0);
  });

  it('运行配置：展示生效来源与环境变量名，保存后 PUT 五字段并刷新视图', async () => {
    mockApi();
    view();
    await screen.findByText('自动化流程');
    await selectTab(/运行配置（全局）/);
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
    await screen.findByText('自动化流程');
    await selectTab(/运行配置（全局）/);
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
