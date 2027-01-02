import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {DeliveryReviewPanel} from './delivery-review-panel';
import {validLocalEvidence} from './verified-project-evidence';
import {useAgentTeamsStore} from '@/lib/agentteams-store';
import {soloDevApi,type SoloRequirement,type SoloDeliveryEvidence} from '@/lib/solo-dev-api';

const rev='a'.repeat(64), base='1'.repeat(40), head='2'.repeat(40), tree='3'.repeat(40);
const make=(state:SoloDeliveryEvidence['state']='draft'):SoloRequirement=>{
 const draft=state==='draft';
 return {id:'req-1',title:'受控 OA SLA 项目',body:'',source:'dashboard',tags:[],priority:'P1',status:draft?'planned':state==='awaiting_review'?'awaiting_review':state==='approved'?'approved_for_delivery':'needs_human',createdAt:'2027-01-02T00:00:00Z',updatedAt:'2027-01-02T00:00:00Z',matchedSkills:[],healAttempts:0,plan:[],runs:[],timeline:[],delivery:{state,mode:'local_verified_fixture',author:'alice',contributors:['alice'],...(!draft?{revision:rev,git:{baseSha:base,headSha:head,baseTreeSha:'4'.repeat(40),treeSha:tree,candidateBranch:'refs/heads/candidate/oa',diffSha256:'e'.repeat(64),configDigest:'f'.repeat(64),changedFiles:['src/oa.py']},verification:{command:'python-stdlib-fixture-v1' as const,verifierSha256:'b'.repeat(64),baseline:{exitCode:1,passed:false,durationMs:120,outputSha256:'c'.repeat(64),total:8,passedCases:3,failedCases:5,failureEntries:12,errorEntries:0,skipped:0,activeCount:7,overdueCount:5},candidate:{exitCode:0,passed:true,durationMs:150,outputSha256:'d'.repeat(64),total:8,passedCases:8,failedCases:0,failureEntries:0,errorEntries:0,skipped:0,activeCount:5,overdueCount:3}},...(state==='approved'?{reviewer:'bob',reviewedAt:'2027-01-02T00:01:00Z'}:{})}:{})}};
};
let value:SoloRequirement;
const query=vi.spyOn(soloDevApi,'requirement'),review=vi.spyOn(soloDevApi,'reviewDelivery'),verify=vi.spyOn(soloDevApi,'verifyLocal'),deliver=vi.spyOn(soloDevApi,'deliverLocal');
const read=()=>structuredClone(value);
function draw(){const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});return render(<QueryClientProvider client={client}><DeliveryReviewPanel req={read()} project="oa-sla"/></QueryClientProvider>);}
beforeEach(()=>{query.mockReset();review.mockReset();verify.mockReset();deliver.mockReset();value=make();query.mockImplementation(async()=>read());useAgentTeamsStore.setState({sessionUser:'bob',sessionMode:'matrix',controllerUrl:'http://controller.test'});});
afterEach(cleanup);
describe('real local Git project evidence flow',()=>{
 it('starts fixed verifier, shows actual before/after, and waits for review',async()=>{
  verify.mockImplementation(async()=>{value=make('awaiting_review');return read();});draw();
  const b=await screen.findByRole('button',{name:'运行固定独立验收'});await waitFor(()=>expect(b).toBeEnabled());fireEvent.click(b);fireEvent.click(screen.getByRole('button',{name:'确认验收'}));
  expect(await screen.findByText(/真实基线失败及候选通过已记录/)).toBeVisible();
  expect(screen.getByText('实际失败')).toBeVisible();expect(screen.getByText('3/8')).toBeVisible();expect(screen.getByText('8/8')).toBeVisible();expect(screen.getByText('实际通过')).toBeVisible();expect(screen.getByText(base)).toBeVisible();
  expect(verify).toHaveBeenCalledExactlyOnceWith('req-1','oa-sla');expect(deliver).not.toHaveBeenCalled();
 });
 it('review does not publish until the reviewer explicitly requests candidate delivery',async()=>{
  value=make('awaiting_review');
  review.mockImplementation(async()=>{value=make('approved');return read();});
  deliver.mockImplementation(async()=>{value.status='done';value.delivery!.publication={status:'published',headSha:head,ref:'refs/heads/solodev-candidates/oa-sla/req-1',actor:'bob',at:'2027-01-02T00:02:00Z'};return read();});draw();
  fireEvent.click(await screen.findByRole('button',{name:'审核通过'}));fireEvent.click(screen.getByRole('button',{name:'确认审核'}));
  expect(await screen.findByText(/候选仍待独立交付/)).toBeVisible();expect(deliver).not.toHaveBeenCalled();
  const b=await screen.findByRole('button',{name:'确认候选交付'});await waitFor(()=>expect(b).toBeEnabled());fireEvent.click(b);fireEvent.click(screen.getByRole('button',{name:'确认交付'}));
  expect(await screen.findByText(/候选引用已写入隔离镜像并独立读回一致/)).toBeVisible();
  expect(screen.getByText('refs/heads/solodev-candidates/oa-sla/req-1')).toBeVisible();expect(deliver).toHaveBeenCalledExactlyOnceWith('req-1','oa-sla',rev);
 });
 it('another named identity cannot deliver the approved review',async()=>{
  value=make('approved');useAgentTeamsStore.setState({sessionUser:'carol'});draw();
  expect(await screen.findByRole('button',{name:'确认候选交付'})).toBeDisabled();expect(deliver).not.toHaveBeenCalled();
 });
 it('uncertain delivery only explicitly reconciles the same revision after readback',async()=>{
  value=make('approved');
  deliver.mockImplementation(async()=>{value.delivery!.publication={status:'unknown'};throw new Error('lost');});
  draw();const b=await screen.findByRole('button',{name:'确认候选交付'});await waitFor(()=>expect(b).toBeEnabled());fireEvent.click(b);fireEvent.click(screen.getByRole('button',{name:'确认交付'}));
  expect(await screen.findByText(/操作未确认或服务端拒绝/)).toBeVisible();
  expect(await screen.findByRole('button',{name:'核对同一候选交付'})).toBeDisabled();expect(deliver).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'刷新证据'}));await waitFor(()=>expect(screen.getByRole('button',{name:'核对同一候选交付'})).toBeEnabled());
  expect(deliver).toHaveBeenCalledTimes(1);
 });
 it('shows a server-configured GitHub source and generic case without inventing OA sample values',async()=>{
  value=make('awaiting_review');const e=value.delivery!;
  e.localCase='github-pytimeparse-decimal-context';e.git!.sourceRepository='https://github.com/wroberts/pytimeparse';e.git!.baseBranch='refs/heads/main';e.git!.license='MIT';e.verification!.suite='github-pytimeparse-decimal-context';
  Object.assign(e.verification!.baseline,{contextPrecision:2,minutes4_1Seconds:250,hours4_1Plus30sSeconds:15030,upstreamTotal:60,upstreamPassed:60,upstreamFailures:0,upstreamErrors:0,upstreamSkipped:0});Object.assign(e.verification!.candidate,{contextPrecision:2,minutes4_1Seconds:246,hours4_1Plus30sSeconds:14790,upstreamTotal:60,upstreamPassed:60,upstreamFailures:0,upstreamErrors:0,upstreamSkipped:0});
  delete e.verification!.baseline.activeCount;delete e.verification!.baseline.overdueCount;delete e.verification!.candidate.activeCount;delete e.verification!.candidate.overdueCount;
  draw();expect(await screen.findByText('https://github.com/wroberts/pytimeparse')).toBeVisible();
  expect(screen.getByText('受控 GitHub 来源')).toBeVisible();expect(screen.getByText('3/8')).toBeVisible();
  expect(screen.queryByText('OA 样例：活跃数')).not.toBeInTheDocument();expect(screen.getByText('246')).toBeVisible();expect(screen.getAllByText('60/60')).toHaveLength(2);expect(screen.getByText('14790')).toBeVisible();
 });
 it('rejects a published ref that disagrees with candidate SHA or success on a green baseline',()=>{
  const e=make('approved').delivery!;
  e.publication={status:'published',headSha:'4'.repeat(40),ref:'refs/heads/solodev-candidates/oa-sla/req-1',actor:'bob',at:'2027-01-02T00:02:00Z'};
  expect(validLocalEvidence(e)).toBe(false);
  delete e.publication;e.verification!.baseline.exitCode=0;e.verification!.baseline.passed=true;expect(validLocalEvidence(e)).toBe(false);
 });
});

import {collaborationApi} from '@/lib/solo-dev-collaboration-api';
import {makeOrchestrationFixture} from '@/lib/solo-dev-orchestration.test-fixture';
describe('V9 independent human decision gate',()=>{
 it('requires an explicit reason when structured reviewer asks changes, and reads exact resolution back',async()=>{
  value=make('awaiting_review');value.delivery!.localCase='github-fixture';
  const c=makeOrchestrationFixture('succeeded','oa-sla','req-1');const collaboration=vi.spyOn(collaborationApi,'view').mockResolvedValue({enabled:true,required:true,collaboration:c});
  value.delivery!.git=structuredClone(c.toolEvidence!.git);value.delivery!.verification=structuredClone(c.toolEvidence!.verification);
  const reason='接受固定参考补丁，已仔细核对实际独立验收证据';
  review.mockImplementation(async(_id,_project,_revision,_decision,resolution)=>{value=make('approved');value.delivery!.localCase='github-fixture';value.delivery!.git=structuredClone(c.toolEvidence!.git);value.delivery!.verification=structuredClone(c.toolEvidence!.verification);value.delivery!.resolution=resolution?.resolution;value.delivery!.resolutionReason=resolution?.resolutionReason;return read();});
  try{draw();const approve=await screen.findByRole('button',{name:'审核通过'});await waitFor(()=>expect(approve).toBeEnabled());fireEvent.click(approve);
  const confirm=screen.getByRole('button',{name:'确认审核'});expect(confirm).toBeDisabled();fireEvent.change(screen.getByLabelText(/独立人工处置依据/),{target:{value:'短'}});expect(confirm).toBeDisabled();fireEvent.change(screen.getByLabelText(/独立人工处置依据/),{target:{value:reason}});expect(confirm).toBeEnabled();fireEvent.click(confirm);
  expect(await screen.findByText(/具名审核处置依据（认可已验证参考修复）/)).toBeVisible();expect(screen.getByText(reason)).toBeVisible();expect(review).toHaveBeenCalledExactlyOnceWith('req-1','oa-sla',rev,'approve',{resolution:'accept_verified_reference',resolutionReason:reason});expect(deliver).not.toHaveBeenCalled();}finally{collaboration.mockRestore();}
 });
 it('never permits verification when the loop reached the correction cap',async()=>{
  value=make();value.delivery!.localCase='github-fixture';const collaboration=vi.spyOn(collaborationApi,'view').mockResolvedValue({enabled:true,required:true,collaboration:makeOrchestrationFixture('needs_review','oa-sla','req-1')});
  try{draw();const button=await screen.findByRole('button',{name:'核对并冻结工具证据'});await waitFor(()=>expect(button).toBeDisabled());expect(screen.getByText(/后台失败、人工阻塞/)).toBeVisible();expect(verify).not.toHaveBeenCalled();}finally{collaboration.mockRestore();}
 });
});
