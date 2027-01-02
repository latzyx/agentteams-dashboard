import '@testing-library/jest-dom/vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {ModelCollaborationPanel} from './model-collaboration-panel';
import {collaborationApi,roleOrder,type CollaborationRecord,type CollaborationView} from '@/lib/solo-dev-collaboration-api';
import type {SoloRequirement} from '@/lib/solo-dev-api';
import {ApiError} from '@/lib/api-error';
import {useAgentTeamsStore} from '@/lib/agentteams-store';
const at='2027-01-02T00:00:00Z',project='pytimeparse-pilot';
const req:SoloRequirement={id:'req-1',title:'pytimeparse',body:'',status:'planned',source:'dashboard',priority:'P1',tags:[],createdAt:at,updatedAt:at,matchedSkills:[],healAttempts:0,plan:[],runs:[],timeline:[],delivery:{state:'draft',mode:'local_verified_fixture',localCase:'github-pytimeparse-decimal-context'}};
const messages=roleOrder.map((role,i)=>({role,turn:i+1,source:'provider' as const,model:'qwen',providerModel:'qwen',traceId:String(i+1).repeat(32),...(i?{replyTo:String(i).repeat(32)}:{}),content:'public actual model reply '+i,promptSha256:'a'.repeat(64),outputSha256:'b'.repeat(64),startedAt:at,finishedAt:at}));
const model:CollaborationRecord={id:'run-'+'a'.repeat(32),project,requirementId:req.id,actor:'alice',source:'configured_loopback_model',status:'succeeded',model:'qwen',operatorArtifactSha256:'c'.repeat(64),createdAt:at,updatedAt:at,messages,reviewVerdict:'changes_requested',reward:{score:3,positive:4,penalties:1,basis:'bounded_role_response_count'}};
let value:CollaborationView;
const view=vi.spyOn(collaborationApi,'view'),start=vi.spyOn(collaborationApi,'start'),draft=vi.spyOn(collaborationApi,'learningDraft'),rate=vi.spyOn(collaborationApi,'rate'),exp=vi.spyOn(collaborationApi,'trainingExport');
function draw(item=req){const c=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});return render(<QueryClientProvider client={c}><ModelCollaborationPanel req={item} project={project}/></QueryClientProvider>);}
beforeEach(()=>{value={enabled:true,required:true,collaboration:null};view.mockReset();start.mockReset();draft.mockReset();rate.mockReset();exp.mockReset();view.mockImplementation(async()=>structuredClone(value));useAgentTeamsStore.setState({sessionUser:'bob',sessionMode:'matrix',controllerUrl:'http://controller.test'});});
afterEach(cleanup);
describe('model collaboration workbench',()=>{
 it('starts stable server run and reloads actual receipt, without placeholder dialogue',async()=>{
  start.mockImplementation(async()=>{value.collaboration={...model,status:'queued',messages:[],reward:{score:0,positive:0,penalties:0,basis:'bounded_role_response_count'},reviewVerdict:undefined};return value.collaboration;});
  draw();fireEvent.click(await screen.findByRole('button',{name:'启动真实角色协作'}));
  expect(await screen.findByText(/受理同一后台会话编号/)).toBeVisible();expect(screen.getByText(/尚未收到实际模型输出/)).toBeVisible();
  expect(start).toHaveBeenCalledExactlyOnceWith(project,req.id,'collaboration-first-pytimeparse-pilot-req-1');
 });
 it('shows actual reply lineage and reviewer advice, never a human approval',async()=>{
  value.collaboration=structuredClone(model);draw();
  expect(await screen.findByText('public actual model reply 4')).toBeVisible();expect(screen.getByText('同一模型标识 · 独立角色会话')).toBeVisible();
  expect(screen.getByText('模型提出修改意见')).toBeVisible();expect(screen.getByText(/不评价答案正确性/)).toBeVisible();
  expect(screen.queryByRole('button',{name:'启动真实角色协作'})).not.toBeInTheDocument();
 });
 it('hides cached provider output after authorization loss',async()=>{
  value.collaboration=structuredClone(model);draw();expect(await screen.findByText('public actual model reply 0')).toBeVisible();
  view.mockRejectedValue(new ApiError('forbidden',403,'/collaboration'));fireEvent.click(screen.getByRole('button',{name:'刷新协作记录'}));
  expect(await screen.findByText(/已隐藏此前读取/)).toBeVisible();expect(screen.queryByText('public actual model reply 0')).not.toBeInTheDocument();
 });
 it('requires original named review and explicit opt-in to create draft/export',async()=>{
  value.collaboration=structuredClone(model);const delivered={...req,status:'done' as const,delivery:{...req.delivery!,state:'approved' as const,reviewer:'bob',publication:{status:'published' as const}}};
  draft.mockImplementation(async()=>{value.collaboration!.learningDraft={id:'skill-id',status:'draft',content:'review lesson draft',publicationStatus:'not_published',author:'bob',createdAt:at};return value.collaboration!;});
  exp.mockResolvedValue({schema:'agentteams.solodev.training-example.v1',model:'qwen',examples:messages.map(m=>({role:m.role,model:m.model,instruction:'public',response:m.content,outputSha256:m.outputSha256,label:'unrated_requires_review' as const})),score:3,trainingPerformed:false,screeningRequired:true});
  draw(delivered);const b=await screen.findByRole('button',{name:'沉淀学习草稿'});await waitFor(()=>expect(b).toBeEnabled());
  fireEvent.click(b);expect(draft).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认仅保存草稿'}));expect(await screen.findByText('review lesson draft')).toBeVisible();
  const e=await screen.findByRole('button',{name:'导出脱敏训练样本'});await waitFor(()=>expect(e).toBeEnabled());fireEvent.click(e);expect(exp).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'确认只导出样本'}));
  expect(await screen.findByText(/trainingPerformed: false/)).toBeVisible();expect(screen.getByRole('button',{name:'下载 JSON 样本'})).toBeVisible();
 });
 it('reports distinct model aliases but never asserts weights if artifact evidence missing',async()=>{
  value.collaboration={...model,reviewerModel:'reviewer-local',messages:messages.map(m=>m.role==='reviewer'?{...m,model:'reviewer-local',providerModel:'reviewer-local'}:m)};
  draw();expect(await screen.findByText('不同模型标识 · 权重未独立证明')).toBeVisible();expect(screen.getByText(/实际模型：reviewer-local/)).toBeVisible();
 });
 it('shows independently declared distinct weight digests and per-turn provider identities',async()=>{
  value.collaboration={...model,reviewerModel:'reviewer-local',reviewerOperatorArtifactSha256:'d'.repeat(64),messages:messages.map(m=>m.role==='reviewer'?{...m,model:'reviewer-local',providerModel:'reviewer-local'}:m)};
  draw();expect(await screen.findByText('不同模型标识 · 声明权重不同')).toBeVisible();expect(screen.getByText('d'.repeat(64))).toBeVisible();
 });
 it('shows actual objective factual checks independently of completion score',async()=>{
  value.collaboration={...model,factualRubric:{policyVersion:'pytimeparse-factual-v1',checks:Array.from({length:7},(_,i)=>({key:'rule-'+i,turn:3,expected:'expected field',...(i===0?{observed:'expected field',status:'pass' as const}:{status:'missing' as const})})),passed:1,penalties:6,score:-5,qualityStatus:'requires_human_review'}};
  draw();expect(await screen.findByRole('region',{name:'固定事实质量核对'})).toBeVisible();expect(screen.getByText('必须人工核对')).toBeVisible();expect(screen.getAllByText('未给出必要事实')).toHaveLength(6);
 });
 it('requires explicit human rating and independently reads the same immutable annotation',async()=>{
  value.collaboration=structuredClone(model);const delivered={...req,status:'done' as const,delivery:{...req.delivery!,state:'approved' as const,reviewer:'bob',publication:{status:'published' as const}}};
  rate.mockImplementation(async(_project,_req,turn,rating)=>{value.collaboration!.ratings=[{turn,rating,actor:'bob',at}];return value.collaboration!;});
  draw(delivered);const buttons=await screen.findAllByRole('button',{name:'负向样本'});fireEvent.click(buttons[0]);expect(rate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'确认标注'}));expect(await screen.findByText(/人工样本标注已独立读回确认/)).toBeVisible();expect(screen.getByText(/人工标注：负向样本/)).toBeVisible();
  expect(rate).toHaveBeenCalledExactlyOnceWith(project,req.id,1,'negative');expect(screen.getAllByRole('button',{name:'负向样本'})).toHaveLength(4);
 });
 it('shows failure without fabricated turns or unsafe retries',async()=>{
  value.collaboration={...model,status:'failed',messages:messages.slice(0,1),reviewVerdict:undefined,learningDraft:undefined,failure:{turn:2,role:'developer',code:'provider_unavailable'},reward:{score:0,positive:1,penalties:1,basis:'bounded_role_response_count'}};
  draw();expect(await screen.findByText(/provider_unavailable/)).toBeVisible();expect(screen.queryByText('public actual model reply 1')).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'启动真实角色协作'})).not.toBeInTheDocument();
 });
});
