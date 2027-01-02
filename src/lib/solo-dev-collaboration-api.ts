import { apiUrl } from './api-base';
import { ApiError, NetworkError } from './api-error';

export const roleOrder = ['planner','developer','reviewer','developer','tester'] as const;
export type CollaborationRole = typeof roleOrder[number];
export type CollaborationStatus = 'queued'|'running'|'succeeded'|'failed'|'needs_review';
export interface CollaborationMessage {
  role:CollaborationRole;turn:number;model:string;providerModel:string;traceId:string;replyTo?:string;
  content:string;promptSha256:string;outputSha256:string;startedAt:string;finishedAt:string;redacted?:boolean;truncated?:boolean;promptTokens?:number;completionTokens?:number;source:'provider';
}
export type HumanRating='positive'|'negative'|'neutral';
export interface FactualCheck {key:string;turn:number;expected:string;observed?:string;status:'pass'|'missing'|'contradictory'}
export interface FactualRubric {policyVersion:'pytimeparse-factual-v1';checks:FactualCheck[];passed:number;penalties:number;score:number;qualityStatus:'requires_human_review'|'factual_fields_match'}
export interface CollaborationRecord {
  id:string;project:string;requirementId:string;status:CollaborationStatus;
  actor:string;model:string;operatorArtifactSha256?:string;reviewerModel?:string;reviewerOperatorArtifactSha256?:string;source:'configured_loopback_model';
  createdAt:string;updatedAt:string;messages:CollaborationMessage[];
  failure?:{turn:number;role:CollaborationRole;code:string};error?:string;reviewVerdict?:'approve'|'changes_requested'|'undetermined';trainingExportedAt?:string;
  reward?:{score:number;positive:number;penalties:number;basis:'bounded_role_response_count'};
  factualRubric?:FactualRubric;
  ratings?:{turn:number;rating:HumanRating;actor:string;at:string}[];
  learningDraft?:{id:string;status:'draft';content:string;publicationStatus:'not_published';author:string;createdAt:string};
}
export interface CollaborationView {enabled:boolean;required:boolean;collaboration:CollaborationRecord|null}
export interface TrainingExport {
  schema:'agentteams.solodev.training-example.v1'; model:string;
  examples:{role:CollaborationRole;model:string;instruction:string;response:string;outputSha256:string;label:'negative_or_incomplete'|'factual_fields_match_requires_review'|'unrated_requires_review';humanRating?:HumanRating}[];
  score:number;trainingPerformed:false;screeningRequired:true;
}

const hash=/^[a-f0-9]{64}$/;
const trace=/^[a-f0-9]{32}$/;
const id=/^run-[a-f0-9]{32}$/;
const code=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const projectPattern=/^[a-z][a-z0-9-]{2,63}$/;
const reqPattern=/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const knownStatuses=['queued','running','succeeded','failed','needs_review'];
const bounded=(s:unknown,max:number):s is string=>typeof s==='string'&&s.length>0&&s.length<=max;
const timestamp=(s:unknown):s is string=>bounded(s,64)&&Number.isFinite(Date.parse(s))&&Date.parse(s)>=Date.UTC(2000,0);
const plain=(s:unknown,max:number):s is string=>bounded(s,max)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);
function bad():never {throw new Error('服务端协作证据不符合协议，无法确认。');}
function record(raw:unknown,project:string,requirement:string):CollaborationRecord {
  const r=raw as Partial<CollaborationRecord>|null;
  if(!r||!id.test(r.id??'')||r.project!==project||r.requirementId!==requirement||
    !knownStatuses.includes(r.status??'')||r.source!=='configured_loopback_model'||!plain(r.model,256)||!plain(r.actor,256)||
    (r.operatorArtifactSha256!==undefined&&!hash.test(r.operatorArtifactSha256))||(r.reviewerModel!==undefined&&!plain(r.reviewerModel,256))||(r.reviewerOperatorArtifactSha256!==undefined&&(!r.reviewerModel||!hash.test(r.reviewerOperatorArtifactSha256)))||!timestamp(r.createdAt)||!timestamp(r.updatedAt)||
    Date.parse(r.updatedAt)<Date.parse(r.createdAt)||!Array.isArray(r.messages)||r.messages.length>roleOrder.length)bad();
  const messages:CollaborationMessage[]=r.messages.map((m,i)=>{
    if(!m||m.turn!==i+1||m.role!==roleOrder[i]||m.model!==(m.role==='reviewer'?(r.reviewerModel??r.model):r.model)||m.providerModel!==m.model||!plain(m.providerModel,256)||
      !trace.test(m.traceId)||m.replyTo!==(i===0?undefined:r.messages![i-1]?.traceId)||!plain(m.content,16000)||
      !hash.test(m.promptSha256)||!hash.test(m.outputSha256)||!timestamp(m.startedAt)||!timestamp(m.finishedAt)||
      Date.parse(m.finishedAt)<Date.parse(m.startedAt)||(i>0&&Date.parse(m.startedAt)<Date.parse(r.messages![i-1].finishedAt))||
      (m.redacted!==undefined&&typeof m.redacted!=='boolean')||(m.truncated!==undefined&&typeof m.truncated!=='boolean')||[m.promptTokens,m.completionTokens].some(n=>n!==undefined&&(!Number.isInteger(n)||n<0||n>100000))||m.source!=='provider')bad();
    return {role:m.role,turn:m.turn,model:m.model,providerModel:m.providerModel,traceId:m.traceId,...(m.replyTo?{replyTo:m.replyTo}:{}),
      content:m.content,promptSha256:m.promptSha256,outputSha256:m.outputSha256,startedAt:m.startedAt,finishedAt:m.finishedAt,source:'provider',
      ...(m.redacted!==undefined?{redacted:m.redacted}:{}),...(m.truncated!==undefined?{truncated:m.truncated}:{}),...(m.promptTokens!==undefined?{promptTokens:m.promptTokens}:{}),...(m.completionTokens!==undefined?{completionTokens:m.completionTokens}:{})};
  });
  if(new Set(messages.map(m=>m.traceId)).size!==messages.length||(r.status==='succeeded'&&messages.length!==roleOrder.length))bad();
  const failure=r.failure;
  if(failure&&(!Number.isInteger(failure.turn)||failure.turn<1||failure.turn>roleOrder.length||failure.role!==roleOrder[failure.turn-1]||!code.test(failure.code)))bad();
  if(r.error!==undefined&&!code.test(r.error))bad();
  if(r.reviewVerdict!==undefined&&(!['approve','changes_requested','undetermined'].includes(r.reviewVerdict)||messages.length<3))bad();
  if(r.trainingExportedAt!==undefined&&(!timestamp(r.trainingExportedAt)||!r.learningDraft))bad();
  const reward=r.reward;
  if(reward&&(reward.basis!=='bounded_role_response_count'||!Number.isInteger(reward.positive)||reward.positive<0||reward.positive>5||
    !Number.isInteger(reward.penalties)||reward.penalties<0||reward.penalties>5||reward.score!==reward.positive-reward.penalties||reward.positive>messages.length))bad();
  const rubric=r.factualRubric;
  if(rubric&&(!rubric||rubric.policyVersion!=='pytimeparse-factual-v1'||!Array.isArray(rubric.checks)||rubric.checks.length!==7||
    !rubric.checks.every(c=>!!c&&code.test(c.key)&&Number.isInteger(c.turn)&&c.turn>=1&&c.turn<=5&&plain(c.expected,800)&&(c.observed===undefined||plain(c.observed,2000))&&['pass','missing','contradictory'].includes(c.status))||
    new Set(rubric.checks.map(c=>c.key)).size!==rubric.checks.length||!Number.isInteger(rubric.passed)||rubric.passed!==rubric.checks.filter(c=>c.status==='pass').length||
    !Number.isInteger(rubric.penalties)||rubric.penalties<0||rubric.penalties>rubric.checks.length||!Number.isInteger(rubric.score)||rubric.score!==rubric.passed-rubric.penalties||
    !['requires_human_review','factual_fields_match'].includes(rubric.qualityStatus)||(rubric.qualityStatus==='factual_fields_match'&&rubric.passed!==rubric.checks.length)))bad();
  const ratings=r.ratings;
  if(ratings!==undefined&&(!Array.isArray(ratings)||ratings.length>5||new Set(ratings.map(x=>x?.turn)).size!==ratings.length||
    !ratings.every(x=>!!x&&Number.isInteger(x.turn)&&x.turn>=1&&x.turn<=messages.length&&['positive','negative','neutral'].includes(x.rating)&&plain(x.actor,256)&&timestamp(x.at))))bad();
  const draft=r.learningDraft;
  if(draft&&(!bounded(draft.id,128)||draft.status!=='draft'||draft.publicationStatus!=='not_published'||!plain(draft.content,32000)||!plain(draft.author,256)||!timestamp(draft.createdAt)||r.status!=='succeeded'))bad();
  return {id:r.id!,project,requirementId:requirement,status:r.status!,source:'configured_loopback_model',actor:r.actor,model:r.model,
    createdAt:r.createdAt,updatedAt:r.updatedAt,messages,...(r.operatorArtifactSha256?{operatorArtifactSha256:r.operatorArtifactSha256}:{}),...(r.reviewerModel?{reviewerModel:r.reviewerModel}:{}),...(r.reviewerOperatorArtifactSha256?{reviewerOperatorArtifactSha256:r.reviewerOperatorArtifactSha256}:{}),
    ...(r.reviewVerdict?{reviewVerdict:r.reviewVerdict}:{}),...(r.trainingExportedAt?{trainingExportedAt:r.trainingExportedAt}:{}),...(failure?{failure:{turn:failure.turn,role:failure.role,code:failure.code}}:{}),...(r.error?{error:r.error}:{}),
    ...(reward?{reward:{score:reward.score,positive:reward.positive,penalties:reward.penalties,basis:'bounded_role_response_count'}}:{}),
    ...(rubric?{factualRubric:{policyVersion:rubric.policyVersion,checks:rubric.checks.map(c=>({key:c.key,turn:c.turn,expected:c.expected,...(c.observed!==undefined?{observed:c.observed}:{}),status:c.status})),passed:rubric.passed,penalties:rubric.penalties,score:rubric.score,qualityStatus:rubric.qualityStatus}}:{}),...(ratings?{ratings:ratings.map(x=>({turn:x.turn,rating:x.rating,actor:x.actor,at:x.at}))}:{}),...(draft?{learningDraft:{id:draft.id,status:'draft',content:draft.content,publicationStatus:'not_published',author:draft.author,createdAt:draft.createdAt}}:{})};
}
export function validateCollaborationView(raw:unknown,project:string,requirement:string):CollaborationView {
  const r=raw as Partial<CollaborationView>|null;
  if(!r||typeof r.enabled!=='boolean'||typeof r.required!=='boolean'||!(r.collaboration===null||typeof r.collaboration==='object'&&!!r.collaboration))bad();
  return {enabled:r.enabled,required:r.required,collaboration:r.collaboration===null?null:record(r.collaboration,project,requirement)};
}
export function validateCollaborationReceipt(raw:unknown,project:string,requirement:string):{collaboration:CollaborationRecord} {
  const r=raw as {collaboration?:unknown}|null;
  if(!r||!r.collaboration)bad();
  return {collaboration:record(r.collaboration,project,requirement)};
}
export function validateTrainingExport(raw:unknown):TrainingExport {
  const r=raw as Partial<TrainingExport>|null;
  if(!r||r.schema!=='agentteams.solodev.training-example.v1'||r.trainingPerformed!==false||r.screeningRequired!==true||!plain(r.model,256)||!Number.isInteger(r.score)||
    r.score!< -5||r.score!>5||!Array.isArray(r.examples)||r.examples.length!==roleOrder.length)bad();
  const examples=r.examples.map((x,i)=>{
    if(!x||x.role!==roleOrder[i]||!plain(x.model,256)||!plain(x.instruction,16000)||!plain(x.response,16000)||!hash.test(x.outputSha256)||!['negative_or_incomplete','factual_fields_match_requires_review','unrated_requires_review'].includes(x.label)||(x.humanRating!==undefined&&!['positive','negative','neutral'].includes(x.humanRating)))bad();
    return {role:x.role,model:x.model,instruction:x.instruction,response:x.response,outputSha256:x.outputSha256,label:x.label,...(x.humanRating?{humanRating:x.humanRating}:{})};
  });
  return {schema:'agentteams.solodev.training-example.v1',model:r.model,examples,score:r.score!,trainingPerformed:false,screeningRequired:true};
}
function path(project:string,requirement:string,suffix:string) {
  if(!projectPattern.test(project)||!reqPattern.test(requirement))throw new Error('协作需要明确的项目及工单编号。');
  return apiUrl('/api/agentteams/enterprise/solo-dev/projects/'+encodeURIComponent(project)+'/requirements/'+encodeURIComponent(requirement)+'/'+suffix);
}
async function request(url:string,init?:RequestInit):Promise<unknown>{
  let response:Response;
  try {response=await fetch(url,{...init,cache:'no-store',headers:{'X-AgentTeams-Dashboard':'1','Content-Type':'application/json',...init?.headers}});}
  catch(error){if(error instanceof DOMException&&error.name==='AbortError')throw error;throw new NetworkError(url,error);}
  if(!response.ok)throw new ApiError('协作请求失败（HTTP '+response.status+'）',response.status,url);
  try{return await response.json();}catch{bad();}
}
export const collaborationApi={
  view:async(project:string,requirement:string,signal?:AbortSignal)=>validateCollaborationView(await request(path(project,requirement,'collaboration'),{signal}),project,requirement),
  start:async(project:string,requirement:string,key:string)=>validateCollaborationReceipt(await request(path(project,requirement,'collaborations'),{method:'POST',headers:{'Idempotency-Key':key}}),project,requirement).collaboration,
  rate:async(project:string,requirement:string,turn:number,rating:HumanRating)=>validateCollaborationReceipt(await request(path(project,requirement,'collaboration/rating'),{method:'POST',body:JSON.stringify({turn,rating})}),project,requirement).collaboration,
  learningDraft:async(project:string,requirement:string)=>validateCollaborationReceipt(await request(path(project,requirement,'collaboration/learning-draft'),{method:'POST',body:JSON.stringify({optIn:true})}),project,requirement).collaboration,
  trainingExport:async(project:string,requirement:string)=>validateTrainingExport(await request(path(project,requirement,'collaboration/training-export'),{method:'POST',body:JSON.stringify({optIn:true})})),
};
