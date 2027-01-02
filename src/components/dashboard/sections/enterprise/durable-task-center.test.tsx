import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import type { TaskCenterRun,TaskCenterCapacity } from '@/lib/solo-dev-api';
import DurableTaskCenter from './durable-task-center';
import {makeOrchestrationFixture,orchestrationAt} from '@/lib/solo-dev-orchestration.test-fixture';
import type {CollaborationRecord} from '@/lib/solo-dev-collaboration-api';

const dt = '2027-01-02T01:00:00Z';
const initial: TaskCenterRun[] = [
  { id:'run-alpha', requirementId:'req-alpha', project:'', actor:'alice', kind:'solo_dev', status:'running', createdAt:dt, updatedAt:dt, attempt:1, maxAttempts:3, stepsCompleted:2, requirementStatus:'working', cancelRequested:false },
  { id:'run-beta', requirementId:'req-beta', project:'web', actor:'bob', kind:'solo_dev', status:'failed', createdAt:dt, updatedAt:dt, attempt:3, maxAttempts:3, stepsCompleted:2, requirementStatus:'needs_human', cancelRequested:false, error:'synthetic failure', finishedAt:dt },
];
let rows: TaskCenterRun[];
let calls: { path: string; method: string; query: URLSearchParams }[];
let denyList = false;
let denyDetail = false;
let loseCancel = false;
let paged = false;
let collaboration:CollaborationRecord|undefined;let capacityMode:'oss'|'postgresql'='oss';let loseLoopCancel=false;
function apiFixture() {
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://dashboard.test');
    const path = url.pathname.replace(/\/$/, '');
    const method = init.method ?? 'GET';
    const q = url.searchParams;
    calls.push({ path, method, query:q });
    if (path.endsWith('/projects')) return Response.json({ projects: [{ name:'web', team:'web' }], defaultTeam:'default' });
    if(path.endsWith('/task-center/capacity')){if(denyList)return Response.json({error:'access denied'},{status:403});const base:TaskCenterCapacity={storage:capacityMode,globalAdmissionEnforced:capacityMode==='postgresql',limits:{projectActive:16,globalActive:32,globalRunning:4,actorActive:8},asOf:dt,...(capacityMode==='postgresql'?{global:{active:8,running:4},actor:{active:2}}:{}),...(q.has('project')?{project:{active:3,running:1}}:{})};return Response.json(base);}
    if (path.endsWith('/task-center')) {
      if (denyList) return Response.json({error:'access denied'},{status:403});
      const found = rows.filter(r => (!q.has('project') || r.project===q.get('project')) && (!q.has('status') || r.status===q.get('status')) && (!q.has('actor') || r.actor===q.get('actor'))&&(!q.has('kind')||r.kind===q.get('kind')));
      return Response.json({ runs: paged ? found.slice(q.has('cursor') ? 1 : 0, q.has('cursor') ? 2 : 1) : found,
        scope:q.has('project')?'project':'all', storage:capacityMode,globalAdmissionEnforced:capacityMode==='postgresql',
        ...(paged && !q.has('cursor') && found.length>1 ? {nextCursor:'next_1'} : {}) });
    }
    const loop=path.match(/\/solo-dev\/projects\/([^/]+)\/requirements\/([^/]+)\/collaboration(\/cancel)?$/);
    if(loop){if(denyDetail)return Response.json({error:'access denied'},{status:403});const [,project,requirement,cancel]=loop;
      if(!collaboration||collaboration.project!==project||collaboration.requirementId!==requirement)return Response.json({error:'not found'},{status:404});
      if(cancel&&method==='POST'){const body=JSON.parse(String(init.body));if(body.runId!==collaboration.id)return Response.json({error:'foreign run'},{status:404});collaboration.cancelRequested=true;collaboration.cancelledBy='admin';collaboration.cancelRequestedAt=dt;const row=rows.find(r=>r.id===collaboration!.id)!;row.cancelRequested=true;if(loseLoopCancel)throw new TypeError('synthetic lost reply');return Response.json({collaboration});}
      return Response.json({enabled:true,required:true,collaboration});
    }
    const match=path.match(/\/solo-dev\/(?:projects\/([^/]+)\/)?requirements\/([^/]+)\/runs(?:\/([^/]+))?(\/cancel)?$/);
    if (!match) return new Response(null,{status:404});
    const [,project='',req,run,cancel]=match;
    const scoped=rows.filter(r=>r.project===project&&r.requirementId===req);
    if (denyDetail) return Response.json({error:'access denied'},{status:403});
    if (!run) return Response.json({runs:scoped});
    const found=scoped.find(r=>r.id===run);
    if (!found) return new Response(null,{status:404});
    if (cancel && method==='POST') {
      found.cancelRequested=true; found.status='cancelled'; found.finishedAt=dt;
      if (loseCancel) throw new TypeError('synthetic connection dropped');
    }
    return Response.json({run:found});
  }));
}
function show() {
  return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><DurableTaskCenter /></QueryClientProvider>);
}
beforeEach(() => {
  rows=structuredClone(initial); calls=[]; denyList=false; denyDetail=false; loseCancel=false; paged=false;collaboration=undefined;capacityMode='oss';loseLoopCancel=false;
  useAgentTeamsStore.setState({ enterpriseEnabled:true, userLevel:3, sessionUser:'admin', sessionMode:'matrix', controllerUrl:'http://controller.test' });
  window.history.replaceState({},'', '#workbench/tasks/background');
  apiFixture();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({},'', '#'); });

describe('enterprise durable task center', () => {
  it('renders real scope; filters on the server and distinguishes default project from all', async () => {
    show();
    expect(await screen.findByText('run-alpha')).toBeVisible();
    expect(screen.getByText('run-beta')).toBeVisible();
    expect(screen.getByText('服务端未启用全局准入控制')).toBeVisible();
    expect(screen.getByText(/本页 2 条 · 非全局统计/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('项目'),{target:{value:''}});
    fireEvent.change(screen.getByLabelText('运行状态'),{target:{value:'running'}});
    fireEvent.change(screen.getByLabelText('发起人（精确）'),{target:{value:'alice'}});
    fireEvent.click(screen.getByRole('button',{name:'查询'}));
    await waitFor(()=>expect(calls.some(c=>c.query.has('project')&&c.query.get('project')===''&&c.query.get('status')==='running'&&c.query.get('actor')==='alice')).toBe(true));
    expect(await screen.findByText('run-alpha')).toBeVisible();
    expect(screen.queryByText('run-beta')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'重置'}));
    expect(await screen.findByText('run-beta')).toBeVisible();
  });
  it('uses the opaque cursor and resets pagination when filters change', async () => {
    paged=true; show();
    expect(await screen.findByText('run-alpha')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'下一页'}));
    expect(await screen.findByText('run-beta')).toBeVisible();
    expect(calls.some(c=>c.query.get('cursor')==='next_1')).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'上一页'}));
    expect(await screen.findByText('run-alpha')).toBeVisible();
    expect(screen.getByRole('button',{name:'上一页'})).toBeDisabled();
  });
  it('shows actual details and scoped history; closing and reopening restores server run', async () => {
    const first=show();
    fireEvent.click(await screen.findByRole('button',{name:'查看运行 run-beta'}));
    const dialog=await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Trace ID')).toBeVisible();
    expect(within(dialog).getByText(/运行编号不等于 Trace ID/)).toBeVisible();
    expect(await within(dialog).findByRole('region',{name:'工单运行历史'})).toBeVisible();
    expect(within(dialog).getAllByText('synthetic failure').length).toBeGreaterThan(0);
    expect(within(dialog).queryByRole('button',{name:'请求取消运行'})).not.toBeInTheDocument();
    expect(window.location.hash).toContain('project=web');
    first.unmount(); show();
    const after=await screen.findByRole('dialog');
    expect(await within(after).findByText('bob')).toBeVisible();
    expect(calls.some(c=>c.path.endsWith('/projects/web/requirements/req-beta/runs/run-beta'))).toBe(true);
  });
  it('does not replay cancellation after a lost response; reads final server state before showing cancelled', async () => {
    loseCancel=true; show();
    fireEvent.click(await screen.findByRole('button',{name:'查看运行 run-alpha'}));
    const dialog=await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button',{name:'请求取消运行'}));
    const confirm=within(dialog).getByRole('button',{name:'确认取消运行'});
    fireEvent.click(confirm); fireEvent.click(confirm);
    expect(await within(dialog).findByText(/取消回执未确认/)).toBeVisible();
    await waitFor(()=>expect(within(dialog).getAllByText('已取消').length).toBeGreaterThan(0));
    expect(calls.filter(c=>c.method==='POST')).toHaveLength(1);
    expect(calls.find(c=>c.method==='POST')?.path).toContain('/requirements/req-alpha/runs/run-alpha/cancel');
    expect(within(dialog).queryByRole('button',{name:'请求取消运行'})).not.toBeInTheDocument();
  });
  it('never issues requests for members or unauthenticated; stale permissions prevent writes', async () => {
    useAgentTeamsStore.setState({userLevel:2}); const hidden=show();
    expect(screen.getByRole('alert')).toHaveTextContent('企业管理员');
    expect(calls).toHaveLength(0);
    hidden.unmount(); useAgentTeamsStore.setState({userLevel:3});
    denyList=true; show();
    expect(await screen.findByText(/access denied/)).toBeVisible();
    expect(screen.queryByText('run-alpha')).not.toBeInTheDocument();
    expect(calls.filter(c=>c.method==='POST')).toHaveLength(0);
  });
  it('reads permission denial for a deep-linked run without leaking detail or cancel button', async () => {
    denyDetail=true; window.history.replaceState({},'','#workbench/tasks/background?project=&requirement=req-alpha&run=run-alpha');
    show(); const dialog=await screen.findByRole('dialog');
    expect(await within(dialog).findAllByText(/access denied/)).not.toHaveLength(0);
    expect(within(dialog).queryByRole('button',{name:'请求取消运行'})).not.toBeInTheDocument();
  });
  it('separate cached views converge on server cancellation after refresh without extra writes', async () => {
    const first=show();
    const second=show();
    expect(await within(first.container).findByText('run-alpha')).toBeVisible();
    expect(await within(second.container).findByText('run-alpha')).toBeVisible();
    fireEvent.click(within(first.container).getByRole('button',{name:'查看运行 run-alpha'}));
    const dialog=await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('button',{name:'请求取消运行'}));
    fireEvent.click(within(dialog).getByRole('button',{name:'确认取消运行'}));
    await waitFor(()=>expect(within(dialog).getAllByText('已取消').length).toBeGreaterThan(0));
    first.unmount();
    fireEvent.click(within(second.container).getByRole('button',{name:'刷新'}));
    expect(await within(second.container).findByText('已取消')).toBeVisible();
    expect(calls.filter(c=>c.method==='POST')).toHaveLength(1);
  });
  it('pauses cancellation when a previously authorized detail is denied on refresh', async () => {
    show();
    fireEvent.click(await screen.findByRole('button',{name:'查看运行 run-alpha'}));
    const dialog=await screen.findByRole('dialog');
    expect(await within(dialog).findByRole('button',{name:'请求取消运行'})).toBeEnabled();
    denyDetail=true;
    fireEvent.click(within(dialog).getByRole('button',{name:'刷新详情'}));
    expect(await within(dialog).findAllByText(/access denied/)).not.toHaveLength(0);
    expect(within(dialog).queryByRole('button',{name:'请求取消运行'})).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('region',{name:'运行属性'})).not.toBeInTheDocument();
    expect(calls.filter(c=>c.method==='POST')).toHaveLength(0);
  });
  it('preserves empty state and discovers refreshed server changes', async () => {
    rows=[]; show();
    expect(await screen.findByText('当前筛选下暂无后台运行。')).toBeVisible();
    rows=structuredClone(initial);
    fireEvent.click(screen.getByRole('button',{name:'刷新'}));
    expect(await screen.findByText('run-alpha')).toBeVisible();
  });
});
function seedLoop(){
 const c=makeOrchestrationFixture('succeeded','web','req-loop');c.status='running';c.messages=[];c.attempts=[];c.traceEvents=[];c.toolEvidence=undefined;c.reviewVerdict=undefined;c.objective={...c.objective!,accepted:0,rejected:0,failed:0,corrections:0,usedCalls:0,status:'in_progress'};collaboration=c;
 rows.push({id:c.id,requirementId:c.requirementId,project:c.project,actor:c.actor,kind:'solo_dev_collaboration',status:'running',createdAt:orchestrationAt,updatedAt:orchestrationAt,attempt:0,maxAttempts:15,stepsCompleted:0,requirementStatus:'planned',cancelRequested:false});return c;
}
describe('V10 shared Agent Loop task center',()=>{
 it('displays real PG current counters and precise kind filter, scoped deep link',async()=>{
  const loop=seedLoop();capacityMode='postgresql';show();
  const cap=await screen.findByRole('region',{name:'真实后台准入容量'});expect(await within(cap).findByRole('meter',{name:'全局实际运行'})).toHaveAttribute('aria-valuenow','4');expect(within(cap).getByText('全局原子准入已启用')).toBeVisible();
  fireEvent.change(screen.getByLabelText('任务类型'),{target:{value:'solo_dev_collaboration'}});fireEvent.click(screen.getByRole('button',{name:'查询'}));await waitFor(()=>expect(calls.some(c=>c.query.get('kind')==='solo_dev_collaboration')).toBe(true));expect(await screen.findByText(loop.id)).toBeVisible();expect(screen.queryByText('run-alpha')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'查看运行 '+loop.id}));const drawer=await screen.findByRole('dialog',{name:'Agent Loop 运行详情'});expect(await within(drawer).findByText('原发起人')).toBeVisible();expect(window.location.hash).toContain('kind=solo_dev_collaboration');expect(calls.some(c=>c.path.endsWith('/requirements/req-loop/collaboration'))).toBe(true);
 });
 it('OSS counters never pretend global quota or zero; default project count is explicitly scoped',async()=>{
  show();const cap=await screen.findByRole('region',{name:'真实后台准入容量'});expect(await within(cap).findByText(/OSS 仅能按当前项目文档/)).toBeVisible();expect(within(cap).queryByRole('meter',{name:'全局实际运行'})).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('项目'),{target:{value:''}});fireEvent.click(screen.getByRole('button',{name:'查询'}));await waitFor(()=>expect(calls.some(c=>c.path.endsWith('/capacity')&&c.query.has('project')&&c.query.get('project')==='')).toBe(true));expect(await screen.findByRole('meter',{name:'项目活动任务'})).toHaveAttribute('aria-valuenow','3');expect(screen.queryByRole('meter',{name:'我的活动任务'})).not.toBeInTheDocument();
 });
 it('shows cancel pending, then server-confirmed cancellation after refresh without blind re-send',async()=>{
  const loop=seedLoop();show();fireEvent.click(await screen.findByRole('button',{name:'查看运行 '+loop.id}));const drawer=await screen.findByRole('dialog',{name:'Agent Loop 运行详情'});
  fireEvent.click(await within(drawer).findByRole('button',{name:'请求取消 Agent Loop'}));const confirm=await screen.findByRole('dialog',{name:'确认请求取消当前 Agent Loop'});fireEvent.click(within(confirm).getByRole('button',{name:'确认取消请求'}));
  expect(await within(drawer).findByText(/已收到取消请求，等待当前安全检查点/)).toBeVisible();expect(within(drawer).getByText('后台执行中')).toBeVisible();expect(within(drawer).queryByText('已取消')).not.toBeInTheDocument();
  collaboration!.status='cancelled';collaboration!.cancelledAt=dt;collaboration!.objective!.status='cancelled';rows.find(r=>r.id===loop.id)!.status='cancelled';fireEvent.click(within(drawer).getByRole('button',{name:'刷新详情'}));expect(await within(drawer).findByText('已取消', {exact:true})).toBeVisible();expect(calls.filter(c=>c.method==='POST')).toHaveLength(1);
 });
 it('lost cancellation response does not retry and does not display a false terminal result',async()=>{
  const loop=seedLoop();loseLoopCancel=true;show();fireEvent.click(await screen.findByRole('button',{name:'查看运行 '+loop.id}));const drawer=await screen.findByRole('dialog',{name:'Agent Loop 运行详情'});fireEvent.click(await within(drawer).findByRole('button',{name:'请求取消 Agent Loop'}));fireEvent.click(within(await screen.findByRole('dialog',{name:'确认请求取消当前 Agent Loop'})).getByRole('button',{name:'确认取消请求'}));
  expect(await within(drawer).findByText(/取消回执未确认或权限不足/)).toBeVisible();expect(await within(drawer).findByText(/已收到取消请求，等待当前安全检查点/)).toBeVisible();expect(calls.filter(c=>c.method==='POST')).toHaveLength(1);expect(within(drawer).queryByText('已取消')).not.toBeInTheDocument();
 });
});
