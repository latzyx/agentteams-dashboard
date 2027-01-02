import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { soloDevApi } from '@/lib/solo-dev-api';
import { SoloDevSection } from './solo-dev-section';

type Call = { url: string; method: string; body?: unknown };
const calls: Call[] = [];

const req = {
  id: 'req-1', title: '为表单增加必填项校验', body: '提交时校验', source: 'demo',
  tags: ['表单', '校验'], priority: 'P0', status: 'done',
  createdAt: '2027-01-01T00:00:00Z', updatedAt: '2027-01-01T00:01:00Z',
  skillName: 'solo-form-validation', matchedSkills: [],
  healAttempts: 1, plan: [], runs: [], timeline: [],
};

function mockApi() {
  calls.length = 0;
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
    if (call.method === 'POST' && path.includes('/feedback')) return Response.json({ id: 'learn-1', requirementId: 'req-1', skillName: 'solo-form-validation', kind: 'feedback', rating: 2, summary: '修正提示', appliedToSkill: true, at: req.updatedAt });
    if (call.method === 'POST' && path.includes('/intake')) return Response.json({ ...req, id: 'req-2', source: 'im', status: 'planned' });
    if (call.method === 'POST' && path.includes('/requirements')) return Response.json({ ...req, id: 'req-new', status: 'planned' });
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
    expect((await screen.findAllByText('为表单增加必填项校验')).length).toBeGreaterThan(0);
    expect(screen.getByRole('tab', { name: /技能沉淀/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('满意度评分'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('纠正或评价'), { target: { value: '修正：提示要定位到字段' } });
    fireEvent.click(screen.getByRole('button', { name: '提交反馈' }));
    await waitFor(() => expect(calls.some(c => c.method === 'POST' && c.url.includes('/feedback'))).toBe(true));
  });

  it('支持技能沉淀与 IM 文本接单', async () => {
    mockApi();
    view();
    await screen.findByText('需求闭环 (1)');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /技能沉淀/ }), { button: 0 });
    expect(await screen.findByText('solo-form-validation')).toBeInTheDocument();
    expect(screen.getByText(/提示定位到字段/)).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'IM 接入与示例系统' }), { button: 0 });
    fireEvent.change(screen.getByLabelText('IM 消息内容'), { target: { value: '请为表单增加校验提示' } });
    fireEvent.click(screen.getByRole('button', { name: '从 IM 文本生成需求' }));
    await waitFor(() => expect(calls.some(c => c.method === 'POST' && c.url.includes('/intake'))).toBe(true));
  });

  it('多项目：切换器列出项目，切换后按路径寻址整页刷新', async () => {
    mockApi();
    view();
    // 默认项目走旧路径，不带 /projects/
    await screen.findAllByText('为表单增加必填项校验');
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/overview/'))).toBe(true);
    // 命名项目寻址不应出现在默认页（/solo-dev/projects/ 仅为项目列表本身）
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/'))).toBe(false);

    fireEvent.change(screen.getByLabelText('项目'), { target: { value: 'web' } });
    await waitFor(() =>
      expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/overview/'))).toBe(true),
    );
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/requirements/'))).toBe(true);
    expect(calls.some(c => c.method === 'GET' && c.url.includes('/solo-dev/projects/web/skills/'))).toBe(true);
  });

  it('多项目：作为新项目提交首条需求自动建档，非法项目名不发请求', async () => {
    mockApi();
    view();
    await screen.findAllByText('为表单增加必填项校验');

    fireEvent.click(screen.getByRole('button', { name: '作为新项目提交…' }));
    fireEvent.change(screen.getByLabelText('新项目名称'), { target: { value: 'DEMO' } });
    fireEvent.change(screen.getByLabelText('需求标题'), { target: { value: '为示例系统增加健康检查页' } });
    fireEvent.click(screen.getByRole('button', { name: '创建项目并接单' }));
    // 客户端先按 ^[a-z][a-z0-9-]{2,63}$ 校验，不合法不发请求
    expect(calls.some(c => c.method === 'POST')).toBe(false);

    fireEvent.change(screen.getByLabelText('新项目名称'), { target: { value: 'demo-app' } });
    fireEvent.click(screen.getByRole('button', { name: '创建项目并接单' }));
    await waitFor(() =>
      expect(calls.some(c => c.method === 'POST' && c.url.includes('/solo-dev/projects/demo-app/requirements/'))).toBe(true),
    );
  });
});

describe('soloDevApi', () => {
  it('throws ApiError on upstream failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: '需求标题不能为空' }, { status: 400 })));
    await expect(soloDevApi.create({ title: '' })).rejects.toThrow('需求标题不能为空');
    vi.unstubAllGlobals();
  });
});
