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
      return Response.json({ skills: [{ name: 'solo-form-validation', version: 2, path: 'teams/solo-dev-team/skills/solo-form-validation/SKILL.md', description: '校验流程', tags: ['表单'], steps: ['实现校验'], lessons: ['提示定位到字段'], reuseCount: 0, createdAt: req.createdAt, updatedAt: req.updatedAt }] });
    }
    if (call.method === 'GET' && path.includes('/learning')) return Response.json({ learning: [] });
    if (call.method === 'GET' && path.includes('/workspace')) return Response.json({ files: [] });
    if (path.includes('/binding')) {
      if (call.method === 'POST') {
        const body = (call.body ?? {}) as { repo?: unknown; baseBranch?: string };
        return Response.json({ execution: { layer: 'git-sandbox', source: body.repo, baseBranch: body.baseBranch } });
      }
      return Response.json({
        execution: path.includes('/projects/web/')
          ? null
          : { layer: 'git-sandbox', source: { kind: 'remote', url: 'https://git.local/demo.git' }, baseBranch: 'main' },
      });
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
    // 项目列表（精确 URL；projects/<name>/… 会被上面的分支先接住）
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

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('一人开发团队页面', () => {
  it('展示闭环统计与需求详情，并能提交学习反馈', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    fireEvent.click(screen.getByRole('button', { name: '工单 为表单增加必填项校验' }));
    expect(await screen.findByRole('heading', { name: '为表单增加必填项校验' })).toBeInTheDocument();
    expect(screen.getByText('交互记录（1）')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('满意度评分'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('纠正或评价'), { target: { value: '修正：提示要定位到字段' } });
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    await waitFor(() => expect(calls.some(c => c.method === 'POST' && c.url.includes('/feedback'))).toBe(true));
  });

  it('支持技能沉淀与 IM 文本接单', async () => {
    mockApi();
    view();
    await screen.findByText('工单清单 (1)');
    expect(await screen.findByText('solo-form-validation')).toBeInTheDocument();
    expect(screen.getByText(/提示定位到字段/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('IM 消息内容'), { target: { value: '请为表单增加校验提示' } });
    fireEvent.click(screen.getByRole('button', { name: '从 IM 文本生成需求' }));
    await waitFor(() => expect(calls.some(c => c.method === 'POST' && c.url.includes('/intake'))).toBe(true));
  });

  it('多项目：切换器列出项目，切换后按路径寻址整页刷新', async () => {
    mockApi();
    view();
    // 默认系统走旧路径，不带 /projects/；系统列表列出默认系统与已有项目
    await screen.findAllByText('为表单增加必填项校验');
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/overview/'))).toBe(true);
    // 命名项目寻址不应出现在默认页（/solo-dev/projects/ 仅为项目列表本身）
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/'))).toBe(false);

    expect(screen.getByRole('button', { name: '系统 默认系统' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '系统 web' }));
    await waitFor(() =>
      expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/overview/'))).toBe(true),
    );
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/requirements/'))).toBe(true);
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/skills/'))).toBe(true);
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/binding/'))).toBe(true);
  });

  it('工单清单为列表，点击进入详情查看交互记录并可返回', async () => {
    mockApi();
    view();
    const row = await screen.findByRole('button', { name: '工单 为表单增加必填项校验' });
    expect(screen.getByText('工单清单 (1)')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '为表单增加必填项校验' })).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(await screen.findByRole('heading', { name: '为表单增加必填项校验' })).toBeInTheDocument();
    expect(screen.getByText('交互记录（1）')).toBeInTheDocument();
    expect(screen.getByText('检查项全部通过')).toBeInTheDocument();
    expect(screen.queryByText('执行 / 回归 / 自修记录')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /返回工单清单/ }));
    await waitFor(() => expect(screen.getByText('工单清单 (1)')).toBeInTheDocument());
    expect(screen.queryByRole('heading', { name: '为表单增加必填项校验' })).not.toBeInTheDocument();
  });

  it('系统运行环境：展示独立 Git 仓库绑定并可提交绑定', async () => {
    mockApi();
    view();
    expect(await screen.findByText(/运行环境与 Git 仓库（默认系统）/)).toBeInTheDocument();
    expect(await screen.findByText(/https:\/\/git.local\/demo.git/)).toBeInTheDocument();
    expect(screen.getByText('基线分支')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /修改仓库绑定/ }));
    fireEvent.change(screen.getByLabelText('仓库地址'), { target: { value: 'https://git.local/new.git' } });
    fireEvent.change(screen.getByLabelText('基线分支'), { target: { value: 'develop' } });
    fireEvent.click(screen.getByRole('button', { name: /保存绑定/ }));
    await waitFor(() => {
      const post = calls.find(c => c.method === 'POST' && c.url.includes('/solo-dev/binding'));
      expect(post?.body).toEqual({ repo: { kind: 'remote', url: 'https://git.local/new.git' }, baseBranch: 'develop' });
    });
  });


  it('多项目：作为新项目提交首条需求自动建档，非法项目名不发请求', async () => {
    mockApi();
    view();
    await screen.findAllByText('为表单增加必填项校验');

    fireEvent.click(screen.getByRole('button', { name: /新建系统/ }));
    fireEvent.change(screen.getByLabelText('系统名称'), { target: { value: 'DEMO' } });
    fireEvent.change(screen.getByLabelText('工单标题'), { target: { value: '为示例系统增加健康检查页' } });
    fireEvent.click(screen.getByRole('button', { name: /创建系统并接入工单/ }));
    // 客户端先按 ^[a-z][a-z0-9-]{2,63}$ 校验，不合法不发请求
    expect(calls.some(c => c.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('系统名称'), { target: { value: 'demo-app' } });
    fireEvent.click(screen.getByRole('button', { name: /创建系统并接入工单/ }));
    await waitFor(() =>
      expect(calls.some(c => c.method === 'POST' && c.url.includes('/solo-dev/projects/demo-app/requirements/'))).toBe(true),
    );
  });

  it('运行配置：展示生效来源与环境变量名，保存后 PUT 五字段并刷新视图', async () => {
    mockApi();
    view();
    await screen.findAllByText('为表单增加必填项校验');
    fireEvent.mouseDown(screen.getByRole('tab', { name: '运行配置（全局）' }), { button: 0 });
    expect(await screen.findByText('C:/solodev-rt')).toBeInTheDocument();
    expect(screen.getAllByText('后台已配置').length).toBeGreaterThan(0);
    expect(screen.getByText('AGENTTEAMS_SOLODEV_EXEC_RUNTIME')).toBeInTheDocument();
    expect(screen.getByLabelText('执行层')).toHaveValue('git-sandbox');
    expect(screen.getByLabelText('运行时')).toHaveValue('builtin');
    expect(screen.getByLabelText('git-sandbox 根目录')).toHaveValue('C:/solodev-rt');
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/config'))).toBe(true);

    fireEvent.change(screen.getByLabelText('执行层'), { target: { value: 'embedded' } });
    fireEvent.change(screen.getByLabelText('技能精炼提案器'), { target: { value: 'heuristic' } });
    fireEvent.click(screen.getByRole('button', { name: /保存并热生效/ }));
    await waitFor(() => {
      const put = calls.find(c => c.method === 'PUT' && c.url.includes('/solo-dev/config'));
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
    await screen.findAllByText('为表单增加必填项校验');
    fireEvent.mouseDown(screen.getByRole('tab', { name: '运行配置（全局）' }), { button: 0 });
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
