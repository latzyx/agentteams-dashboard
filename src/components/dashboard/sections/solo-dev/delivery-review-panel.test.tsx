import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {DeliveryReviewPanel} from './delivery-review-panel';
import {useAgentTeamsStore} from '@/lib/agentteams-store';
import {ApiError} from '@/lib/api-error';
import {collaborationApi} from '@/lib/solo-dev-collaboration-api';
import {materializationFixture} from '@/lib/solo-dev-materialization.test-fixture';
import {soloDevApi,type SoloRequirement} from '@/lib/solo-dev-api';

const rev='a'.repeat(64);
const make=():SoloRequirement=>({id:'req-1',title:'测试',body:'',source:'dashboard',tags:[],priority:'P1',status:'awaiting_review',createdAt:'2027-01-02T00:00:00Z',updatedAt:'2027-01-02T00:00:00Z',matchedSkills:[],healAttempts:0,plan:[],runs:[],timeline:[],delivery:{state:'awaiting_review',mode:'embedded_demo',revision:rev,author:'alice',contributors:['carol'],files:[{path:'src/test.js',sha256:'b'.repeat(64)}],checks:[{name:'静态标记',ok:true}]}});
let value:SoloRequirement;
const query=vi.spyOn(soloDevApi,'requirement');
const review=vi.spyOn(soloDevApi,'reviewDelivery');
function draw(item=make(),project="alpha") {
 const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
 return render(<QueryClientProvider client={client}><DeliveryReviewPanel project={project} req={item}/></QueryClientProvider>);
}
beforeEach(()=>{
 value=make();query.mockReset();review.mockReset();
 useAgentTeamsStore.setState({sessionUser:'bob',sessionMode:'matrix',controllerUrl:'http://controller.test'});
 query.mockImplementation(async()=>structuredClone(value));
});
afterEach(()=>cleanup());
describe('SoloDev delivery review',()=>{
 it('binds readback to frozen revision and does not claim deployment',async()=>{
  review.mockImplementation(async()=>{
   value.status='done'; Object.assign(value.delivery!,{state:'approved',reviewer:'bob',reviewedAt:'2027-01-02T00:01:00Z'});return structuredClone(value);
  });
  draw(); const button=await screen.findByRole('button',{name:'审核通过'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  fireEvent.click(screen.getByRole('button',{name:'确认审核'}));
  expect(await screen.findByText(/独立审核通过且服务器读回一致/)).toBeInTheDocument();
  expect(review).toHaveBeenCalledExactlyOnceWith('req-1','alpha',rev,'approve');
  expect(query.mock.calls.filter(c=>c[0]==='req-1'&&c[1]==='alpha').length).toBeGreaterThanOrEqual(2);
 });
 it('author or contributor cannot review',async()=>{
  useAgentTeamsStore.setState({sessionUser:'carol'});draw();
  expect(await screen.findByRole('button',{name:'审核通过'})).toBeDisabled();
  expect(review).not.toHaveBeenCalled();
 });
 it('unknown result never sends again without explicit refresh',async()=>{
  review.mockRejectedValue(new Error('lost reply'));draw();
  const button=await screen.findByRole('button',{name:'驳回证据'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  fireEvent.click(screen.getByRole('button',{name:'确认审核'}));
  expect(await screen.findByText(/操作未确认或服务端拒绝/)).toBeInTheDocument();
  expect(button).toBeDisabled();expect(review).toHaveBeenCalledTimes(1);
 });
 it('rejection closes the same frozen evidence without automatic rework',async()=>{
  review.mockImplementation(async()=>{
   value.status='needs_human';Object.assign(value.delivery!,{state:'rejected',reviewer:'bob',reviewedAt:'2027-01-02T00:01:00Z'});return structuredClone(value);
  });
  draw();const button=await screen.findByRole('button',{name:'驳回证据'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  fireEvent.click(screen.getByRole('button',{name:'确认审核'}));
  expect(await screen.findByText(/独立驳回且服务器读回一致/)).toBeInTheDocument();
  expect(review).toHaveBeenCalledExactlyOnceWith('req-1','alpha',rev,'reject');
 });
 it('mismatched independent readback does not present approval',async()=>{
  review.mockImplementation(async()=>{
   const receipt=structuredClone(value);receipt.status='done';
   Object.assign(receipt.delivery!,{state:'approved',reviewer:'bob',reviewedAt:'2027-01-02T00:01:00Z'});return receipt;
  });
  draw();const button=await screen.findByRole('button',{name:'审核通过'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  fireEvent.click(screen.getByRole('button',{name:'确认审核'}));
  expect(await screen.findByText(/操作未确认或服务端拒绝/)).toBeInTheDocument();
  expect(screen.queryByText(/独立审核通过且服务器读回一致/)).not.toBeInTheDocument();
  expect(review).toHaveBeenCalledTimes(1);
 });
 it('historical done without evidence is not an approval',async()=>{
  value.status='done';delete value.delivery;draw();
  expect(await screen.findByText(/没有版本化交付证据/)).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'审核通过'})).not.toBeInTheDocument();
 });
 it('hides previously read evidence when current authorization is denied',async()=>{
  draw();expect(await screen.findByText('src/test.js')).toBeInTheDocument();
  query.mockRejectedValue(new ApiError('forbidden',403,'/requirement'));
  fireEvent.click(screen.getByRole('button',{name:'刷新证据'}));
  expect(await screen.findByText(/已隐藏此前读取的证据/)).toBeInTheDocument();
  expect(screen.queryByText('src/test.js')).not.toBeInTheDocument();
 });
 it('mismatched hash or invalid data fails closed',async()=>{
  value.delivery!.files![0].sha256='invalid';draw();
  expect(await screen.findByText(/证据读取失败/)).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'审核通过'})).not.toBeInTheDocument();
 });
});

describe('V11 real typed candidate review gate',()=>{
 const view=vi.spyOn(collaborationApi,'view');
 const verify=vi.spyOn(soloDevApi,'verifyLocal');
 beforeEach(()=>{view.mockReset();verify.mockReset();});
 it('never permits typed project verification when model is disabled or has no candidate evidence',async()=>{
  const item={...make(),status:'planned' as const,delivery:{mode:'local_verified_fixture' as const,state:'draft' as const,localCase:'github-pytimeparse-typed-materialization-v2'}};
  value=item;view.mockResolvedValue({enabled:false,required:false,collaboration:null});draw(item,'pytimeparse-edit-pilot');
  expect(await screen.findByRole('button',{name:'运行固定独立验收'})).toBeDisabled();expect(verify).not.toHaveBeenCalled();
 });
 it('permits independent named review of exact generated candidate only; no fake model-review resolution needed',async()=>{
  const c=materializationFixture(),t=c.toolEvidence!;
  const item={...make(),delivery:{mode:'local_verified_fixture' as const,state:'awaiting_review' as const,localCase:'github-pytimeparse-typed-materialization-v2',revision:rev,author:'alice',git:t.git,verification:t.verification}};
  value=item;view.mockResolvedValue({enabled:true,required:true,collaboration:c});
  review.mockImplementation(async()=>{value.status='approved_for_delivery';Object.assign(value.delivery!,{state:'approved',reviewer:'bob',reviewedAt:'2027-01-02T00:01:00Z',publication:{status:'pending'}});return structuredClone(value);});
  draw(item,c.project);const button=await screen.findByRole('button',{name:'审核通过'});await waitFor(()=>expect(button).toBeEnabled());fireEvent.click(button);
  const confirm=screen.getByRole('button',{name:'确认审核'});expect(confirm).toBeEnabled();fireEvent.click(confirm);
  expect(await screen.findByText(/独立审核通过且服务器读回一致/)).toBeVisible();expect(review).toHaveBeenCalledExactlyOnceWith('req-1',c.project,rev,'approve');
 });
});
