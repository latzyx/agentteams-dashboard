import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {AgentLoopWorkspace} from './agent-loop-workspace';
import {materializationFixture} from '@/lib/solo-dev-materialization.test-fixture';
import {makeOrchestrationFixture} from '@/lib/solo-dev-orchestration.test-fixture';
import {collaborationApi,type CollaborationRecord} from '@/lib/solo-dev-collaboration-api';
import {soloDevApi,type SoloRequirement} from '@/lib/solo-dev-api';
import {useAgentTeamsStore} from '@/lib/agentteams-store';
const at='2027-01-02T00:00:00Z',c=materializationFixture();
function completed(record:CollaborationRecord=c):SoloRequirement{
 const git=record.toolEvidence!.git;return {id:record.requirementId,title:'修复公开项目精度问题',body:'复现精度并核对独立测试',source:'dashboard',tags:[],priority:'P1',status:'done',createdAt:at,updatedAt:at,matchedSkills:[],healAttempts:0,plan:[],runs:[],timeline:[{at,actor:'bob',action:'local_candidate_published',detail:'实际隔离镜像回执'}],delivery:{mode:'local_verified_fixture',localCase:record.policy==='trusted-edit-action-v2'?'github-pytimeparse-typed-materialization-v2':'github-pytimeparse-decimal-context',state:'approved',revision:'a'.repeat(64),author:'alice',reviewer:'bob',reviewedAt:at,git,verification:record.toolEvidence!.verification,publication:{status:'published',ref:`refs/heads/solodev-candidates/${record.project}/${record.requirementId}`,headSha:git.headSha,actor:'bob',at}}};
}
const q=vi.spyOn(collaborationApi,'view'),reqq=vi.spyOn(soloDevApi,'requirement');
const back=vi.fn(),drawer=vi.fn(),refresh=vi.fn();
function draw(record=c){
 const req=completed(record);q.mockResolvedValue({enabled:true,required:true,collaboration:record});reqq.mockResolvedValue(req);
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 return render(<QueryClientProvider client={client}><AgentLoopWorkspace req={req} project={record.project} onBack={back} onDrawer={drawer} onRefresh={refresh}/></QueryClientProvider>);
}
beforeEach(()=>{q.mockReset();reqq.mockReset();back.mockReset();drawer.mockReset();refresh.mockReset();useAgentTeamsStore.setState({sessionUser:'bob',sessionMode:'matrix',controllerUrl:'http://controller.test'});});
afterEach(cleanup);
describe('V15 one selected actual workspace detail',()=>{
 it('positions sticky desktop navigation below the measured summary and adjusts when it wraps',async()=>{
  let height=212;
  const original=HTMLElement.prototype.getBoundingClientRect;
  // eslint-disable-next-line no-unused-vars -- TypeScript's explicit this parameter is used by the mock.
  const rect=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockImplementation(function(this:HTMLElement){
   if(this.tagName==='HEADER')return {x:0,y:0,top:0,left:0,right:800,bottom:height,width:800,height,toJSON:()=>({})};
   return original.call(this);
  });
  try{draw();const nav=await screen.findByRole('navigation',{name:'工作台详情导航'});expect(nav.style.getPropertyValue('--loop-nav-offset')).toBe('224px');
   height=286;fireEvent(window,new Event('resize'));expect(nav.style.getPropertyValue('--loop-nav-offset')).toBe('298px');
   expect(screen.getByRole('tab',{name:'执行过程'})).toBeVisible();expect(screen.getByRole('tab',{name:'代码与测试'})).toBeInTheDocument();
  }finally{rect.mockRestore();}
 });
 it('uses published parent receipt instead of stale model next step and swaps one visible detail',async()=>{
  draw();
  expect(await screen.findByText('隔离候选已交付',{exact:true})).toBeVisible();
  expect(screen.queryByText(/下一步冻结证据/)).not.toBeInTheDocument();
  const nav=await screen.findByRole('navigation',{name:'受信编辑实际步骤'});
  expect(nav).toBeVisible();expect(screen.getByRole('heading',{name:'4 · 独立候选测试及审核'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:/模型选择动作/}));
  expect(screen.getByRole('heading',{name:'2 · 实际模型选择有界动作'})).toBeVisible();expect(screen.queryByRole('heading',{name:'4 · 独立候选测试及审核'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab',{name:'代码与测试'}));expect(await screen.findByText('实际受信规则产物')).toBeVisible();expect(screen.queryByRole('navigation',{name:'受信编辑实际步骤'})).not.toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole('tab',{name:'代码与测试'}),{key:'ArrowRight'});expect(await screen.findByRole('region',{name:'Controller 实际调用链'})).toBeVisible();expect(screen.queryByText('实际受信规则产物')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab',{name:'审核与交付'}));expect(await screen.findByText('候选引用已写入并读回')).toBeVisible();expect(screen.queryByRole('region',{name:'Controller 实际调用链'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab',{name:'工单记录'}));expect(await screen.findByText('隔离候选已交付并读回')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'使用侧滑详情'}));expect(drawer).toHaveBeenCalledOnce();fireEvent.click(screen.getByRole('button',{name:'返回工单清单'}));expect(back).toHaveBeenCalledOnce();
 });
 it('preserves V9 actual role selection and does not invent a typed edit',async()=>{
  const old=makeOrchestrationFixture();draw(old);
  expect(await screen.findByText('隔离候选已交付',{exact:true})).toBeVisible();expect(await screen.findByRole('navigation',{name:'Agent Loop 实际阶段'})).toBeVisible();
  expect(screen.queryByRole('navigation',{name:'受信编辑实际步骤'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab',{name:'实际调用链'}).closest('button')!);
  await waitFor(()=>expect(screen.getByRole('region',{name:'Controller 实际调用链'})).toBeVisible());
 });
});
