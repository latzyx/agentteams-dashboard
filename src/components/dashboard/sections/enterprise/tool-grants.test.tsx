import '@testing-library/jest-dom/vitest';
import { act,cleanup,fireEvent,render,screen,within } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { beforeEach,afterEach,it,expect,vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { utcDay } from '@/lib/mcp-governance-api';
import ToolGrants from './tool-grants';

const trace='a'.repeat(32),day=utcDay();
let policy:{server:string;worker:string;tools:string[];revision:string}|null;
let calls:{path:string;method:string;body?:{revision:string;tools:string[]};query:URLSearchParams}[];
let lose=false,deny=false, auditDisabled=false,scanLimited=false,readbackMissing=false;
function mockApi() {
  vi.stubGlobal('fetch',vi.fn(async(input:string,init:RequestInit={})=>{
    const url=new URL(input,'http://dashboard.test'),path=url.pathname.replace(/\/$/,'');const method=init.method??'GET';
    const body=init.body?JSON.parse(String(init.body)):undefined;
    calls.push({path,method,body,query:url.searchParams});
    if (deny) return Response.json({error:'denied'},{status:403});
    if (path.endsWith('/resources')) return Response.json({teams:[],workers:[{name:'worker-1',published:true}],targets:{'mcp-one':'mcp'},wecom:false});
    if (path.endsWith('/mcp/audit')) {
      if (auditDisabled) return Response.json({error:'old version'},{status:404});
      if (scanLimited&&!url.searchParams.has('cursor')) return Response.json({day,storage:'oss',scope:'mcp_platform',records:[],scanLimited:true,nextCursor:'later'});
      return Response.json({day,storage:'oss',scope:'mcp_platform',records:[{traceId:trace,startedAt:day+'T01:00:00Z',action:'revoke',status:'pending',actor:'admin',role:'admin',server:'mcp-one',worker:'worker-1',reason:'unavailable',secret:'do-not-display'}]});
    }
    if(path.endsWith('/mcp-one/tools'))return Response.json(['read','write']);
    if(path.endsWith('/mcp'))return Response.json(policy?[policy]:[]);
    if(path.endsWith('/mcp-one/worker-1')&&method==='PUT'){
      if(body.revision!==(policy?.revision??''))return Response.json({error:'conflict token'},{status:409,headers:{'X-AgentTeams-Trace-ID':trace,'X-AgentTeams-Audit-Status':'persisted'}});
      policy=readbackMissing?null:{server:'mcp-one',worker:'worker-1',tools:body.tools,revision:'rev-next'};
      if(lose)throw new TypeError('synthetic lost reply');
      return Response.json({ok:true},{headers:{'X-AgentTeams-Trace-ID':trace,'X-AgentTeams-Audit-Status':'pending'}});
    }
    return new Response(null,{status:404});
  }));
}
function setup() {
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const wrapper=render(<QueryClientProvider client={client}><ToolGrants/></QueryClientProvider>);
  return {client,...wrapper};
}
beforeEach(()=>{
  useAgentTeamsStore.setState({sessionUser:'admin',sessionMode:'matrix',controllerUrl:'http://controller.test',userLevel:3,enterpriseEnabled:true});
  policy={server:'mcp-one',worker:'worker-1',tools:['read'],revision:'rev1'};
  calls=[];lose=false;deny=false;auditDisabled=false;scanLimited=false;readbackMissing=false;mockApi();
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('captures policy revision and confirms revoke only after independent empty record readback; real audit tab links receipt',async()=>{
  setup();
  fireEvent.click(await screen.findByRole('button',{name:'撤销'}));
  fireEvent.click(await screen.findByRole('button',{name:'确认撤销'}));
  expect(await screen.findByText(/独立读回一致/)).toBeVisible();
  expect(screen.getByText(/审计回执：待核对/)).toBeVisible();
  expect(calls.find(c=>c.method==='PUT')?.body).toEqual({revision:'rev1',tools:[]});
  expect(calls.filter(c=>c.path.endsWith('/mcp')&&c.method==='GET').length).toBeGreaterThanOrEqual(2);
  fireEvent.click(screen.getByRole('button',{name:'查询该审计回执'}));
  expect(await screen.findByRole('dialog',{name:'MCP 审计详情'})).toBeVisible();
  expect(within(screen.getByRole('dialog')).getByText(/终态未确认/)).toBeVisible();
  expect(calls.some(c=>c.query.get('traceId')===trace)).toBe(true);
  expect(screen.queryByText('do-not-display')).not.toBeInTheDocument();
});
it('blocks stale modal snapshot on server refresh and never overwrites another version',async()=>{
  const {client}=setup();
  fireEvent.click(await screen.findByRole('button',{name:'调整'}));
  fireEvent.click(await screen.findByRole('checkbox',{name:'write'}));
  expect(screen.getByRole('button',{name:'保存授权'})).toBeEnabled();
  policy={...policy!,tools:['read','write'],revision:'rev-external'};
  await act(async()=>{await client.invalidateQueries({queryKey:['mcp-governance']});});
  expect(await screen.findByText(/策略已被修改/)).toBeVisible();
  expect(screen.getByRole('button',{name:'保存授权'})).toBeDisabled();
  expect(calls.filter(c=>c.method==='PUT')).toHaveLength(0);
});
it('does not replay a lost response and reports independent current state without inventing its cause',async()=>{
  lose=true;setup();
  fireEvent.click(await screen.findByRole('button',{name:'撤销'}));
  fireEvent.click(await screen.findByRole('button',{name:'确认撤销'}));
  expect(await screen.findByText(/不证明该请求的因果/)).toBeVisible();
  expect(calls.filter(c=>c.method==='PUT')).toHaveLength(1);
});
it('missing exact empty policy record is not confirmation of a revoke',async()=>{
  readbackMissing=true;setup();
  fireEvent.click(await screen.findByRole('button',{name:'撤销'}));
  fireEvent.click(await screen.findByRole('button',{name:'确认撤销'}));
  expect(await screen.findByText(/授权状态待核对/)).toBeVisible();
  expect(screen.getByRole('button',{name:'确认撤销'})).toBeDisabled();
  expect(calls.filter(c=>c.method==='PUT')).toHaveLength(1);
});
it('handles stale server revision conflict without automatic retry or any overwrite',async()=>{
  setup();
  fireEvent.click(await screen.findByRole('button',{name:'撤销'}));
  policy={...policy!,revision:'rev-conflict',tools:['read','write']};
  fireEvent.click(await screen.findByRole('button',{name:'确认撤销'}));
  expect(await screen.findByText(/策略版本冲突/)).toBeVisible();
  expect(policy.tools).toEqual(['read','write']);
  expect(calls.find(c=>c.method==='PUT')?.body?.revision).toBe('rev1');
  expect(calls.filter(c=>c.method==='PUT')).toHaveLength(1);
});
it('deny non-admin without fetching and hide existing policy on permission rejection',async()=>{
  useAgentTeamsStore.setState({userLevel:2});const hidden=setup();
  expect(screen.getByRole('alert')).toHaveTextContent('企业管理员');
  expect(calls).toHaveLength(0);
  hidden.unmount();useAgentTeamsStore.setState({userLevel:3});setup();
  expect(await screen.findByText('rev1')).toBeVisible();
  deny=true;fireEvent.click(screen.getByRole('button',{name:'刷新'}));
  expect(await screen.findByText(/权限已失效/)).toBeVisible();
  expect(screen.queryByText('rev1')).not.toBeInTheDocument();
});
it('bounded scanning permits next page even when empty and never reports no events',async()=>{
  scanLimited=true;setup();
  fireEvent.mouseDown(screen.getByRole('tab',{name:'调用与授权审计'}),{button:0,ctrlKey:false});
  expect(await screen.findByText(/本次已达到服务端扫描边界/)).toBeVisible();
  expect(screen.queryByText(/暂无审计记录/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'下一页'}));
  expect(await screen.findByText(trace)).toBeVisible();
  expect(calls.some(c=>c.query.get('cursor')==='later')).toBe(true);
});
it('old Controller MCP audit 404 is not a fabricated empty list',async()=>{
  auditDisabled=true;setup();
  fireEvent.mouseDown(screen.getByRole('tab',{name:'调用与授权审计'}),{button:0,ctrlKey:false});
  expect(await screen.findByText(/未启用平台 MCP 审计/)).toBeVisible();
  expect(screen.queryByText(/暂无审计记录/)).not.toBeInTheDocument();
});
