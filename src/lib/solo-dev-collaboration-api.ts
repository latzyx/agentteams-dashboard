import { apiUrl } from './api-base';
import { ApiError, NetworkError } from './api-error';
import { projectLocalToolEvidence,projectLocalVerificationRun } from './solo-dev-evidence-validation';
import type { SoloDeliveryEvidence,SoloLocalVerificationRun } from './solo-dev-api';

export const roleOrder = ['planner','developer','reviewer','developer','tester'] as const;
export type CollaborationRole = typeof roleOrder[number];
export type CollaborationStatus = 'queued'|'running'|'succeeded'|'failed'|'needs_review'|'cancelled';
export type EditAction='replace_decimal_sum_with_fraction'|'needs_human';
export type CollaborationPolicy='evidence-first-v1'|'trusted-edit-action-v2';
export type StructuredRoleDecision={action:EditAction}|{action:'inspect_reference_patch'|'escalate';plan:string;risk:string}|{action:'inspect_reference_patch'|'escalate';explanation:string}|{verdict:'approve'|'changes'|'unknown';humanGate:boolean;precisionClaimFalse:boolean;issue:string}|{action:'explain_only'|'escalate';acknowledgedReview:'approve'|'changes'|'unknown';response:string}|{baselineDefectReproduced:boolean;candidateTestsPassed:boolean;upstreamRegressionPassed:boolean;concern:string};
export interface CollaborationMessage {
  role:CollaborationRole;turn:number;model:string;providerModel:string;traceId:string;replyTo?:string;
  content:string;correctionOf?:string;structured?:StructuredRoleDecision;promptSha256:string;outputSha256:string;startedAt:string;finishedAt:string;redacted?:boolean;truncated?:boolean;promptTokens?:number;completionTokens?:number;source:'provider';
}
export interface ReferencePatch {path:string;source:"engineering_reference_candidate"|"model_selected_trusted_recipe";text:string;sha256:string;additions:number;deletions:number}
export interface ToolEvidence {traceId:string;startedAt:string;finishedAt:string;git:NonNullable<SoloDeliveryEvidence['git']>;verification:NonNullable<SoloDeliveryEvidence['verification']>;digest:string;patch?:ReferencePatch}
export interface AttemptIssue {field:string;code:'missing'|'type'|'mismatch'|'unknown'|'invalid_json'|'duplicate'|'length'|'action_contract_invalid';expected?:string;observed?:string}
export const traceEventKinds=['tool_reserved','tool_observed','tool_failed','role_reserved','model_request_attempted','model_response_received','role_validated','retry_scheduled','action_completed','role_skipped','workflow_escalated','workflow_completed','attempt_unknown','cancellation_requested','workflow_cancelled','tool_unknown','tool_result_omitted_capacity','role_result_omitted_capacity','baseline_reserved','baseline_observed','materialization_reserved','materialization_completed','candidate_verification_reserved','materialization_unknown'] as const;
export interface PublicRoleInput {roleTask:string;toolDigest:string;previousAcceptedTraceId?:string;correctionTraceId?:string;correctionFields?:string[]}
export interface TraceEvent {id:string;kind:typeof traceEventKinds[number];traceId:string;parentTraceId?:string;turn?:number;attempt?:number;role?:CollaborationRole|'tool';model?:string;at:string;summary:string;outcome?:string;artifactSha256?:string;promptSha256?:string;durationMs?:number;promptTokens?:number;completionTokens?:number;httpStatus?:number;publicInput?:PublicRoleInput}
export interface RoleAttempt {turn:number;attempt:number;role:CollaborationRole;status:'accepted'|'rejected'|'failed';startedAt:string;finishedAt:string;reason?:string;issues?:AttemptIssue[];traceId?:string;model?:string;parentTraceId?:string;requestAttempted?:boolean;responseReceived?:boolean;durationMs?:number;httpStatus?:number;promptSha256?:string;publicInput?:PublicRoleInput;message?:CollaborationMessage;actionReceipt?:{kind:'inspect_reference_patch'|'explain_only';status:'completed';traceId:string;artifactSha256:string}}
export interface OrchestrationObjective {accepted:number;rejected:number;failed:number;corrections:number;maxAttemptsPerRole:3;maxCalls:15|3;usedCalls:number;deadlineAt:string;skippedTurns?:{turn:4;reason:'review_approve_no_rework'}[];status:'in_progress'|'passed'|'needs_human'|'cancelled'}
export type HumanRating='positive'|'negative'|'neutral';
export interface FactualCheck {key:string;turn:number;expected:string;observed?:string;status:'pass'|'missing'|'contradictory'}
export interface FactualRubric {policyVersion:'pytimeparse-factual-v1';checks:FactualCheck[];passed:number;penalties:number;score:number;qualityStatus:'requires_human_review'|'factual_fields_match'}
export interface MaterializationSource {traceId:string;sourceRepository:string;baseSha:string;baseTreeSha:string;sourcePath:string;sourceSha256:string;startedAt:string;finishedAt:string;baseline:SoloLocalVerificationRun;digest:string}
export interface MaterializationDecision {traceId:string;model:string;action:EditAction;inputSha256:string}
export interface MaterializationReceipt {policy:'pytimeparse-bounded-edit-v2';action:'replace_decimal_sum_with_fraction';inputSha256:string;runId:string;baseSha:string;baseTreeSha:string;headSha:string;treeSha:string;candidateRef:string;diffSha256:string;changedPath:string;beforeSha256:string;afterSha256:string;replacements:number;testsPerformed:false}
export interface MaterializationEvidence {policy:'pytimeparse-bounded-edit-v2';configDigest:string;source?:MaterializationSource;decision?:MaterializationDecision;receipt?:MaterializationReceipt;materializedAt?:string}
export interface CollaborationRecord {
  id:string;project:string;requirementId:string;status:CollaborationStatus;
  actor:string;model:string;operatorArtifactSha256?:string;reviewerModel?:string;reviewerOperatorArtifactSha256?:string;source:'configured_loopback_model';
  createdAt:string;updatedAt:string;messages:CollaborationMessage[];cancelRequested?:boolean;cancelledBy?:string;cancelRequestedAt?:string;cancelledAt?:string;
  failure?:{turn:number;role:CollaborationRole;code:string};error?:string;reviewVerdict?:'approve'|'changes_requested'|'undetermined';trainingExportedAt?:string;
  reward?:{score:number;positive:number;penalties:number;basis:'bounded_role_response_count'};
  factualRubric?:FactualRubric;
  policy?:CollaborationPolicy;materialization?:MaterializationEvidence;toolEvidence?:ToolEvidence;toolFailure?:{code:string};attempts?:RoleAttempt[];objective?:OrchestrationObjective;traceEvents?:TraceEvent[];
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
const knownStatuses=['queued','running','succeeded','failed','needs_review','cancelled'];
const bounded=(s:unknown,max:number):s is string=>typeof s==='string'&&s.length>0&&s.length<=max;
const timestamp=(s:unknown):s is string=>bounded(s,64)&&Number.isFinite(Date.parse(s))&&Date.parse(s)>=Date.UTC(2000,0);
const plain=(s:unknown,max:number):s is string=>bounded(s,max)&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);
function bad():never {throw new Error('服务端协作证据不符合协议，无法确认。');}
function projectDecision(value:unknown,turn:number,policy?:CollaborationPolicy):StructuredRoleDecision {
  const d=value as Record<string,unknown>|null;
  if(!d)bad();
  if(policy==='trusted-edit-action-v2'){if(turn!==1||!['replace_decimal_sum_with_fraction','needs_human'].includes(String(d.action)))bad();return {action:d.action as EditAction};}
  const verdict=(v:unknown):v is 'approve'|'changes'|'unknown'=>v==='approve'||v==='changes'||v==='unknown';
  if(turn===1&&(d.action==='inspect_reference_patch'||d.action==='escalate')&&plain(d.plan,4000)&&plain(d.risk,4000))return {action:d.action,plan:d.plan,risk:d.risk};
  if(turn===2&&(d.action==='inspect_reference_patch'||d.action==='escalate')&&plain(d.explanation,4000))return {action:d.action,explanation:d.explanation};
  if(turn===3&&verdict(d.verdict)&&d.humanGate===true&&d.precisionClaimFalse===true&&plain(d.issue,4000))return {verdict:d.verdict,humanGate:true,precisionClaimFalse:true,issue:d.issue};
  if(turn===4&&(d.action==='explain_only'||d.action==='escalate')&&verdict(d.acknowledgedReview)&&plain(d.response,4000))return {action:d.action,acknowledgedReview:d.acknowledgedReview,response:d.response};
  if(turn===5&&d.baselineDefectReproduced===true&&d.candidateTestsPassed===true&&d.upstreamRegressionPassed===true&&plain(d.concern,4000))return {baselineDefectReproduced:true,candidateTestsPassed:true,upstreamRegressionPassed:true,concern:d.concern};
  bad();
}
function message(m:CollaborationMessage,r:Partial<CollaborationRecord>,turn:number,replyTo:string|undefined,priorFinished?:string,accepted=true):CollaborationMessage {
  if(!Number.isInteger(turn)||turn<1||turn>5||!m||m.turn!==turn||m.role!==(r.policy==='trusted-edit-action-v2'?'developer':roleOrder[turn-1])||m.model!==(m.role==='reviewer'?(r.reviewerModel??r.model):r.model)||m.providerModel!==m.model||!plain(m.providerModel,256)||
      !trace.test(m.traceId)||m.replyTo!==replyTo||(m.correctionOf!==undefined&&!trace.test(m.correctionOf))||!plain(m.content,16000)||!hash.test(m.promptSha256)||!hash.test(m.outputSha256)||!timestamp(m.startedAt)||!timestamp(m.finishedAt)||
      Date.parse(m.finishedAt)<Date.parse(m.startedAt)||(priorFinished!==undefined&&Date.parse(m.startedAt)<Date.parse(priorFinished))||
      (m.redacted!==undefined&&typeof m.redacted!=='boolean')||(m.truncated!==undefined&&typeof m.truncated!=='boolean')||[m.promptTokens,m.completionTokens].some(n=>n!==undefined&&(!Number.isInteger(n)||n<0||n>100000))||m.source!=='provider')bad();
  return {role:m.role,turn:m.turn,model:m.model,providerModel:m.providerModel,traceId:m.traceId,...(m.replyTo?{replyTo:m.replyTo}:{}),content:m.content,...(m.correctionOf?{correctionOf:m.correctionOf}:{}),...(accepted&&m.structured!==undefined?{structured:projectDecision(m.structured,turn,r.policy)}:{}),promptSha256:m.promptSha256,outputSha256:m.outputSha256,startedAt:m.startedAt,finishedAt:m.finishedAt,source:'provider',
      ...(m.redacted!==undefined?{redacted:m.redacted}:{}),...(m.truncated!==undefined?{truncated:m.truncated}:{}),...(m.promptTokens!==undefined?{promptTokens:m.promptTokens}:{}),...(m.completionTokens!==undefined?{completionTokens:m.completionTokens}:{})};
}
function projectPublicInput(raw:unknown):PublicRoleInput {
  const p=raw as Partial<PublicRoleInput>|null;
  if(!p||!plain(p.roleTask,4000)||!hash.test(p.toolDigest??'')||(p.previousAcceptedTraceId!==undefined&&!trace.test(p.previousAcceptedTraceId))||(p.correctionTraceId!==undefined&&!trace.test(p.correctionTraceId))||(p.correctionFields!==undefined&&(!Array.isArray(p.correctionFields)||p.correctionFields.length>32||!p.correctionFields.every(x=>plain(x,120)))))bad();
  return {roleTask:p.roleTask,toolDigest:p.toolDigest!,...(p.previousAcceptedTraceId?{previousAcceptedTraceId:p.previousAcceptedTraceId}:{}),...(p.correctionTraceId?{correctionTraceId:p.correctionTraceId}:{}),...(p.correctionFields?{correctionFields:p.correctionFields.slice()}:{} )};
}
function projectTraceEvents(raw:unknown,r:Partial<CollaborationRecord>):TraceEvent[]|undefined {
  if(raw===undefined)return undefined;
  if(!Array.isArray(raw)||raw.length>128)bad();
  const ids=new Set<string>(),traces=new Set<string>();
  return raw.map((e:TraceEvent)=>{
    if(!e||e.id!==e.traceId+':'+e.kind||ids.has(e.id)||!traceEventKinds.includes(e.kind)||!trace.test(e.traceId)||(e.parentTraceId!==undefined&&(!trace.test(e.parentTraceId)||!traces.has(e.parentTraceId)))||!timestamp(e.at)||Date.parse(e.at)<Date.parse(r.createdAt!)||!plain(e.summary,300)||
      (e.turn!==undefined&&(!Number.isInteger(e.turn)||e.turn<1||e.turn>5))||(e.attempt!==undefined&&(!Number.isInteger(e.attempt)||(!e.turn&&e.role!=='tool')||e.attempt<1||e.attempt>3))||(e.role!==undefined&&(e.role==='tool'?e.turn!==undefined:e.role!==(r.policy==='trusted-edit-action-v2'&&e.turn===1?'developer':roleOrder[(e.turn??0)-1])))||(e.model!==undefined&&(!e.role||e.model!==(e.role==='reviewer'?(r.reviewerModel??r.model):r.model)))||
      (e.outcome!==undefined&&!['reserved','observed','failed','attempted','received','accepted','rejected','retry','completed','skipped','needs_human','unknown','requested','cancelled'].includes(e.outcome))||(e.artifactSha256!==undefined&&!hash.test(e.artifactSha256))||(e.promptSha256!==undefined&&!hash.test(e.promptSha256))||[e.durationMs,e.promptTokens,e.completionTokens].some(n=>n!==undefined&&(!Number.isSafeInteger(n)||n<0))||(e.httpStatus!==undefined&&(!Number.isInteger(e.httpStatus)||e.httpStatus<100||e.httpStatus>599)))bad();
    ids.add(e.id);traces.add(e.traceId);
    return {id:e.id,kind:e.kind,traceId:e.traceId,at:e.at,summary:e.summary,...(e.parentTraceId?{parentTraceId:e.parentTraceId}:{}),...(e.turn!==undefined?{turn:e.turn}:{}),...(e.attempt!==undefined?{attempt:e.attempt}:{}),...(e.role?{role:e.role}:{}),...(e.model?{model:e.model}:{}),...(e.outcome?{outcome:e.outcome}:{}),...(e.artifactSha256?{artifactSha256:e.artifactSha256}:{}),...(e.promptSha256?{promptSha256:e.promptSha256}:{}),...(e.durationMs!==undefined?{durationMs:e.durationMs}:{}),...(e.promptTokens!==undefined?{promptTokens:e.promptTokens}:{}),...(e.completionTokens!==undefined?{completionTokens:e.completionTokens}:{}),...(e.httpStatus!==undefined?{httpStatus:e.httpStatus}:{}),...(e.publicInput?{publicInput:projectPublicInput(e.publicInput)}:{})};
  });
}
function projectToolReceipt(t:ToolEvidence|undefined,patchSource:ReferencePatch['source']):ToolEvidence|undefined {
  let toolEvidence:ToolEvidence|undefined;
  if(t){
    if(!trace.test(t.traceId)||!hash.test(t.digest)||!timestamp(t.startedAt)||!timestamp(t.finishedAt)||Date.parse(t.finishedAt)<Date.parse(t.startedAt))bad();
    const projected=projectLocalToolEvidence(t),patch=t.patch;
    if(patch&&(patch.source!==patchSource||!plain(patch.path,1024)||!projected.git.changedFiles.includes(patch.path)||!plain(patch.text,8192)||new TextEncoder().encode(patch.text).length>8192||patch.sha256!==projected.git.diffSha256||!Number.isSafeInteger(patch.additions)||patch.additions<0||!Number.isSafeInteger(patch.deletions)||patch.deletions<0||!patch.text.startsWith('diff --git ')))bad();
    toolEvidence={traceId:t.traceId,digest:t.digest,startedAt:t.startedAt,finishedAt:t.finishedAt,...projected,...(patch?{patch:{path:patch.path,source:patch.source,text:patch.text,sha256:patch.sha256,additions:patch.additions,deletions:patch.deletions}}:{})};
  }
  return toolEvidence;
}
function projectOrchestration(r:Partial<CollaborationRecord>,messages:CollaborationMessage[]) {
  const toolEvidence=projectToolReceipt(r.toolEvidence,'engineering_reference_candidate');
  const toolFailure=r.toolFailure;
  if(toolFailure&&(!code.test(toolFailure.code)||r.status!=='needs_review'&&r.status!=='failed'))bad();
  const source=r.attempts??[];
  if(!Array.isArray(source)||source.length>15||(source.length>0&&!toolEvidence))bad();
  let turn=1,count=1,priorAccepted:CollaborationMessage|undefined,priorRejected:CollaborationMessage|undefined;
  let rejected=0,failed=0,accepted=0,corrections=0;
  let terminalAttempt=false,skippedRework=false;
  const traces=new Set<string>();
  let previousFinished=toolEvidence?.finishedAt;
  const attempts:RoleAttempt[]=source.map(a=>{
    if(terminalAttempt||!a||!timestamp(a.startedAt)||!timestamp(a.finishedAt)||Date.parse(a.finishedAt)<Date.parse(a.startedAt)||(previousFinished!==undefined&&Date.parse(a.startedAt)<Date.parse(previousFinished))||a.turn!==turn||a.attempt!==count||turn>roleOrder.length||count>3||a.role!==roleOrder[turn-1]||!['accepted','rejected','failed'].includes(a.status)||
      (a.reason!==undefined&&!code.test(a.reason))||(a.status==='accepted'&&(!a.message||!a.message.structured||a.reason||a.issues?.length))||(a.status==='rejected'&&!a.message)||
      (a.status!=='accepted'&&!a.reason))bad();
    const issues=a.issues;
    if(issues!==undefined&&(!Array.isArray(issues)||issues.length>32||!issues.every(i=>!!i&&plain(i.field,120)&&['missing','type','mismatch','unknown','invalid_json','duplicate','length'].includes(i.code)&&(i.expected===undefined||plain(i.expected,2000))&&(i.observed===undefined||plain(i.observed,2000)))))bad();
    const m=a.message?message(a.message,r,turn,priorAccepted?.traceId,previousFinished,a.status==='accepted'):undefined;
    if(m&&(traces.has(m.traceId)||m.correctionOf!==priorRejected?.traceId))bad();
    if(m){traces.add(m.traceId);if(Date.parse(m.startedAt)<Date.parse(a.startedAt)||Date.parse(m.finishedAt)>Date.parse(a.finishedAt))bad();}
    previousFinished=a.finishedAt;
    if(count>1)corrections++;
    if(a.status==='accepted'){
      if(!m||JSON.stringify(m)!==JSON.stringify(messages[accepted]))bad();
      priorAccepted=m;priorRejected=undefined;accepted++;count=1;
      if(m.structured&&'action' in m.structured&&m.structured.action==='escalate')terminalAttempt=true;
      else if(turn===3&&m.structured&&'verdict' in m.structured&&m.structured.verdict==='approve'&&r.reviewVerdict==='approve'){skippedRework=true;turn=5;}
      else turn++;
    }else if(a.status==='rejected'){rejected++;priorRejected=m;count++;if(count>3)terminalAttempt=true;}
    else{failed++;terminalAttempt=true;}
    if((a.traceId!==undefined&&(!trace.test(a.traceId)||(m&&m.traceId!==a.traceId)))||(a.model!==undefined&&a.model!==(a.role==='reviewer'?(r.reviewerModel??r.model):r.model))||(a.parentTraceId!==undefined&&!trace.test(a.parentTraceId))||(a.requestAttempted!==undefined&&typeof a.requestAttempted!=='boolean')||(a.responseReceived!==undefined&&(typeof a.responseReceived!=='boolean'||a.responseReceived&&!a.requestAttempted))||(a.durationMs!==undefined&&(!Number.isSafeInteger(a.durationMs)||a.durationMs<0))||(a.httpStatus!==undefined&&(!Number.isInteger(a.httpStatus)||a.httpStatus<100||a.httpStatus>599))||(a.promptSha256!==undefined&&(!hash.test(a.promptSha256)||(m&&m.promptSha256!==a.promptSha256))))bad();
    const action=a.actionReceipt;
    if(action&&(a.status!=='accepted'||!m?.structured||!('action' in m.structured)||action.kind!==m.structured.action||!['inspect_reference_patch','explain_only'].includes(action.kind)||action.status!=='completed'||!trace.test(action.traceId)||!hash.test(action.artifactSha256)))bad();
    return {turn:a.turn,attempt:a.attempt,role:a.role,status:a.status,startedAt:a.startedAt,finishedAt:a.finishedAt,...(a.traceId?{traceId:a.traceId}:{}),...(a.model?{model:a.model}:{}),...(a.parentTraceId?{parentTraceId:a.parentTraceId}:{}),...(a.requestAttempted!==undefined?{requestAttempted:a.requestAttempted}:{}),...(a.responseReceived!==undefined?{responseReceived:a.responseReceived}:{}),...(a.durationMs!==undefined?{durationMs:a.durationMs}:{}),...(a.httpStatus!==undefined?{httpStatus:a.httpStatus}:{}),...(a.promptSha256?{promptSha256:a.promptSha256}:{}),...(a.publicInput?{publicInput:projectPublicInput(a.publicInput)}:{}),...(action?{actionReceipt:{kind:action.kind,status:action.status,traceId:action.traceId,artifactSha256:action.artifactSha256}}:{}),...(a.reason?{reason:a.reason}:{}),...(issues?{issues:issues.map(i=>({field:i.field,code:i.code,...(i.expected!==undefined?{expected:i.expected}:{}),...(i.observed!==undefined?{observed:i.observed}:{})}))}:{}),...(m?{message:m}:{})};
  });
  if(accepted!==messages.length||messages.some(m=>!m.structured))bad();
  const review=messages.find(m=>m.turn===3)?.structured,dev=messages.find(m=>m.turn===4)?.structured;
  if(dev&&(!review||!('verdict' in review)||!('acknowledgedReview' in dev)||dev.acknowledgedReview!==review.verdict))bad();
  if(review&&'verdict' in review&&r.reviewVerdict!==({approve:'approve',changes:'changes_requested',unknown:'undetermined'} as const)[review.verdict]&&!(r.status==='cancelled'&&r.reviewVerdict===undefined&&messages.at(-1)?.turn===3))bad();
  const o=r.objective;
  if(!o||o.accepted!==accepted||o.rejected!==rejected||o.failed!==failed||o.corrections!==corrections||o.maxAttemptsPerRole!==3||o.maxCalls!==15||o.usedCalls!==source.length||!timestamp(o.deadlineAt)||Date.parse(o.deadlineAt)<=Date.parse(r.createdAt!)||
    (o.skippedTurns!==undefined&&(!Array.isArray(o.skippedTurns)||o.skippedTurns.length!==1||o.skippedTurns[0]?.turn!==4||o.skippedTurns[0]?.reason!=='review_approve_no_rework'))||!!o.skippedTurns!==skippedRework||!['in_progress','passed','needs_human','cancelled'].includes(o.status)||
    (r.status==='succeeded'&&(o.status!=='passed'||(accepted!==(skippedRework?4:5)||terminalAttempt||turn!==6)||!toolEvidence))|| (o.status==='passed'&&r.status!=='succeeded')||
    ((r.status==='failed'||r.status==='needs_review')&&o.status!=='needs_human')||(r.status==='cancelled'&&o.status!=='cancelled')||(o.status==='cancelled'&&r.status!=='cancelled')||((r.status==='queued'||r.status==='running')&&o.status!=='in_progress'))bad();
  const traceEvents=projectTraceEvents(r.traceEvents,r);
  return {policy:'evidence-first-v1' as const,...(traceEvents?{traceEvents}:{}),...(toolEvidence?{toolEvidence}:{}),...(toolFailure?{toolFailure:{code:toolFailure.code}}:{}),attempts,objective:{accepted,rejected,failed,corrections,maxAttemptsPerRole:3 as const,maxCalls:15 as const,usedCalls:o.usedCalls,deadlineAt:o.deadlineAt,...(o.skippedTurns?{skippedTurns:[{turn:4 as const,reason:'review_approve_no_rework' as const}]}:{}),status:o.status}};
}
function matchingBaseline(a:SoloLocalVerificationRun,b:SoloLocalVerificationRun):boolean {
 const {durationMs:_a,outputSha256:_ah,...factsA}=a,{durationMs:_b,outputSha256:_bh,...factsB}=b;
 void _a;void _ah;void _b;void _bh;
 return JSON.stringify(factsA)===JSON.stringify(factsB);
}
function projectMaterialization(r:Partial<CollaborationRecord>,messages:CollaborationMessage[]) {
 const raw=r.materialization,source=raw?.source,decision=raw?.decision,receipt=raw?.receipt;
 const gitSha=/^[a-f0-9]{40}$/;
 const safeRef=(v:unknown):v is string=>plain(v,256)&&/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(v)&&!v.includes('..')&&!v.includes('//')&&!v.endsWith('/');
 if(!raw||raw.policy!=='pytimeparse-bounded-edit-v2'||!hash.test(raw.configDigest)||messages.length>1||r.reviewerModel||r.reviewVerdict)bad();
 let safeSource:MaterializationSource|undefined;
 if(source){if(!trace.test(source.traceId)||!hash.test(source.sourceSha256)||!hash.test(source.digest)||!gitSha.test(source.baseSha)||!gitSha.test(source.baseTreeSha)||source.sourcePath!=='pytimeparse/timeparse.py'||!timestamp(source.startedAt)||!timestamp(source.finishedAt)||Date.parse(source.finishedAt)<Date.parse(source.startedAt)||!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(source.sourceRepository))bad();
 safeSource={traceId:source.traceId,sourceRepository:source.sourceRepository,baseSha:source.baseSha,baseTreeSha:source.baseTreeSha,sourcePath:source.sourcePath,sourceSha256:source.sourceSha256,startedAt:source.startedAt,finishedAt:source.finishedAt,baseline:projectLocalVerificationRun(source.baseline),digest:source.digest};}
 const toolEvidence=projectToolReceipt(r.toolEvidence,'model_selected_trusted_recipe');
 const attemptsRaw=r.attempts??[];
 if(!Array.isArray(attemptsRaw)||attemptsRaw.length>3||(attemptsRaw.length>0&&!safeSource))bad();
 let accepted=0,rejected=0,failed=0,terminal=false,previous:CollaborationMessage|undefined,previousFinished:string|undefined=safeSource?.finishedAt;
 const seen=new Set<string>();
 const attempts:RoleAttempt[]=attemptsRaw.map((a,i)=>{
  if(terminal||!a||a.turn!==1||a.role!=='developer'||a.attempt!==i+1||!['accepted','rejected','failed'].includes(a.status)||!timestamp(a.startedAt)||!timestamp(a.finishedAt)||Date.parse(a.finishedAt)<Date.parse(a.startedAt)||(previousFinished!==undefined&&Date.parse(a.startedAt)<Date.parse(previousFinished))||
    (a.reason!==undefined&&!code.test(a.reason))||(a.status==='accepted'&&(!a.message?.structured||a.reason||a.issues?.length))||(a.status==='rejected'&&!a.message)||(a.status!=='accepted'&&!a.reason))bad();
  const issues=a.issues;
  if(issues!==undefined&&(!Array.isArray(issues)||issues.length>32||!issues.every(x=>!!x&&plain(x.field,120)&&['missing','type','mismatch','unknown','invalid_json','duplicate','length','action_contract_invalid'].includes(x.code)&&(x.expected===undefined||plain(x.expected,2000))&&(x.observed===undefined||plain(x.observed,2000)))))bad();
  const m=a.message?message(a.message,r,1,undefined,previousFinished,a.status==='accepted'):undefined;
  if(m&&(seen.has(m.traceId)||m.correctionOf!==previous?.traceId||Date.parse(m.startedAt)<Date.parse(a.startedAt)||Date.parse(m.finishedAt)>Date.parse(a.finishedAt)))bad();
  if(m)seen.add(m.traceId);previousFinished=a.finishedAt;
  if(a.status==='accepted'){if(!m||JSON.stringify(m)!==JSON.stringify(messages[0]))bad();accepted++;terminal=true;}
  else if(a.status==='rejected'){rejected++;previous=m;}else{failed++;terminal=true;}
  if((a.traceId!==undefined&&(!trace.test(a.traceId)||(m&&m.traceId!==a.traceId)))||(a.model!==undefined&&a.model!==r.model)||(a.parentTraceId!==undefined&&!trace.test(a.parentTraceId))||(a.requestAttempted!==undefined&&typeof a.requestAttempted!=='boolean')||(a.responseReceived!==undefined&&(typeof a.responseReceived!=='boolean'||a.responseReceived&&!a.requestAttempted))||(a.durationMs!==undefined&&(!Number.isSafeInteger(a.durationMs)||a.durationMs<0))||(a.httpStatus!==undefined&&(!Number.isInteger(a.httpStatus)||a.httpStatus<100||a.httpStatus>599))||(a.promptSha256!==undefined&&(!hash.test(a.promptSha256)||(m&&m.promptSha256!==a.promptSha256))))bad();
  const input=a.publicInput?projectPublicInput(a.publicInput):undefined;
  if(input&&input.toolDigest!==safeSource?.digest)bad();
  return {turn:1,attempt:a.attempt,role:'developer',status:a.status,startedAt:a.startedAt,finishedAt:a.finishedAt,...(a.reason?{reason:a.reason}:{}),...(issues?{issues:issues.map(x=>({field:x.field,code:x.code,...(x.expected!==undefined?{expected:x.expected}:{}),...(x.observed!==undefined?{observed:x.observed}:{})}))}:{}),...(m?{message:m}:{}),...(a.traceId?{traceId:a.traceId}:{}),...(a.model?{model:a.model}:{}),...(a.parentTraceId?{parentTraceId:a.parentTraceId}:{}),...(a.requestAttempted!==undefined?{requestAttempted:a.requestAttempted}:{}),...(a.responseReceived!==undefined?{responseReceived:a.responseReceived}:{}),...(a.durationMs!==undefined?{durationMs:a.durationMs}:{}),...(a.httpStatus!==undefined?{httpStatus:a.httpStatus}:{}),...(a.promptSha256?{promptSha256:a.promptSha256}:{}),...(input?{publicInput:input}:{})};
 });
 if(messages.length!==accepted)bad();
 let safeDecision:MaterializationDecision|undefined,safeReceipt:MaterializationReceipt|undefined;
 const selected=messages[0]?.structured;
 if(decision){if(!safeSource||!selected||!('action' in selected)||selected.action!==decision.action||messages[0].traceId!==decision.traceId||decision.model!==r.model||!hash.test(decision.inputSha256)||decision.inputSha256!==messages[0].outputSha256||!['replace_decimal_sum_with_fraction','needs_human'].includes(decision.action))bad();safeDecision={traceId:decision.traceId,model:decision.model,action:decision.action,inputSha256:decision.inputSha256};}
 if(receipt){if(!safeDecision||safeDecision.action!=='replace_decimal_sum_with_fraction'||!safeSource||receipt.policy!==raw.policy||receipt.action!==safeDecision.action||receipt.inputSha256!==safeDecision.inputSha256||receipt.runId!==r.id||receipt.baseSha!==safeSource.baseSha||receipt.baseTreeSha!==safeSource.baseTreeSha||!gitSha.test(receipt.headSha)||receipt.headSha===receipt.baseSha||receipt.headSha==='c28625e5a4786f7f32e777352139a5418168530f'||!gitSha.test(receipt.treeSha)||!safeRef(receipt.candidateRef)||!hash.test(receipt.diffSha256)||receipt.changedPath!==safeSource.sourcePath||receipt.beforeSha256!==safeSource.sourceSha256||!hash.test(receipt.afterSha256)||receipt.afterSha256===receipt.beforeSha256||receipt.replacements!==4||receipt.testsPerformed!==false||!timestamp(raw.materializedAt)||Date.parse(raw.materializedAt)<Date.parse(safeSource.finishedAt))bad();
 safeReceipt={policy:receipt.policy,action:receipt.action,inputSha256:receipt.inputSha256,runId:receipt.runId,baseSha:receipt.baseSha,baseTreeSha:receipt.baseTreeSha,headSha:receipt.headSha,treeSha:receipt.treeSha,candidateRef:receipt.candidateRef,diffSha256:receipt.diffSha256,changedPath:receipt.changedPath,beforeSha256:receipt.beforeSha256,afterSha256:receipt.afterSha256,replacements:receipt.replacements,testsPerformed:false};}
 if(toolEvidence){const g=toolEvidence.git;if(!safeSource||!safeReceipt||g.baseSha!==safeReceipt.baseSha||g.baseTreeSha!==safeReceipt.baseTreeSha||g.headSha!==safeReceipt.headSha||g.treeSha!==safeReceipt.treeSha||g.candidateBranch!==safeReceipt.candidateRef||g.diffSha256!==safeReceipt.diffSha256||g.changedFiles.length!==1||g.changedFiles[0]!==safeReceipt.changedPath||g.configDigest===raw.configDigest||(r.status==='succeeded'&&(!matchingBaseline(toolEvidence.verification.baseline,safeSource.baseline)||!toolEvidence.patch)))bad();}
 if(raw.materializedAt!==undefined&&!safeReceipt)bad();
 const o=r.objective;
 if(!o||o.accepted!==accepted||o.rejected!==rejected||o.failed!==failed||o.corrections!==Math.max(0,attempts.length-1)||o.maxAttemptsPerRole!==3||o.maxCalls!==3||o.usedCalls!==attempts.length||!timestamp(o.deadlineAt)||Date.parse(o.deadlineAt)<=Date.parse(r.createdAt!)||o.skippedTurns!==undefined||!['in_progress','passed','needs_human','cancelled'].includes(o.status)||
  (r.status==='succeeded'&&(o.status!=='passed'||!safeDecision||safeDecision.action!=='replace_decimal_sum_with_fraction'||!safeReceipt||!toolEvidence||!safeSource||safeSource.baseline.passed||!toolEvidence.verification.candidate.passed||accepted!==1))|| (o.status==='passed'&&r.status!=='succeeded')||((r.status==='failed'||r.status==='needs_review')&&o.status!=='needs_human')||(r.status==='cancelled'&&o.status!=='cancelled')||(o.status==='cancelled'&&r.status!=='cancelled')||((r.status==='queued'||r.status==='running')&&o.status!=='in_progress'))bad();
 const toolFailure=r.toolFailure;if(toolFailure&&!code.test(toolFailure.code))bad();
 const traceEvents=projectTraceEvents(r.traceEvents,r);
 return {policy:'trusted-edit-action-v2' as const,materialization:{policy:raw.policy,configDigest:raw.configDigest,...(safeSource?{source:safeSource}:{}),...(safeDecision?{decision:safeDecision}:{}),...(safeReceipt?{receipt:safeReceipt,materializedAt:raw.materializedAt}: {})},...(toolEvidence?{toolEvidence}:{}),...(toolFailure?{toolFailure:{code:toolFailure.code}}:{}),...(traceEvents?{traceEvents}:{}),attempts,objective:{accepted,rejected,failed,corrections:o.corrections,maxAttemptsPerRole:3 as const,maxCalls:3 as const,usedCalls:o.usedCalls,deadlineAt:o.deadlineAt,status:o.status}};
}
function record(raw:unknown,project:string,requirement:string):CollaborationRecord {
  const r=raw as Partial<CollaborationRecord>|null;
  if(!r||!id.test(r.id??'')||r.project!==project||r.requirementId!==requirement||
    !knownStatuses.includes(r.status??'')||r.source!=='configured_loopback_model'||!plain(r.model,256)||!plain(r.actor,256)||
    (r.operatorArtifactSha256!==undefined&&!hash.test(r.operatorArtifactSha256))||(r.reviewerModel!==undefined&&!plain(r.reviewerModel,256))||(r.reviewerOperatorArtifactSha256!==undefined&&(!r.reviewerModel||!hash.test(r.reviewerOperatorArtifactSha256)))||!timestamp(r.createdAt)||!timestamp(r.updatedAt)||
    Date.parse(r.updatedAt)<Date.parse(r.createdAt)||!Array.isArray(r.messages)||r.messages.length>roleOrder.length)bad();
  const messages:CollaborationMessage[]=r.messages.map((m,i)=>message(m,r,r.policy!==undefined?m.turn:i+1,i===0?undefined:r.messages![i-1]?.traceId,r.messages![i-1]?.finishedAt));
  if((r.cancelRequested!==undefined&&typeof r.cancelRequested!=='boolean')||(r.cancelledBy!==undefined&&!plain(r.cancelledBy,256))||(r.cancelRequestedAt!==undefined&&!timestamp(r.cancelRequestedAt))||(r.cancelledAt!==undefined&&!timestamp(r.cancelledAt))||
    (r.cancelRequested&&(!r.cancelledBy||!r.cancelRequestedAt))||(r.status==='cancelled'&&(!r.cancelRequested||!r.cancelledAt))||(r.cancelledAt!==undefined&&(!r.cancelRequested||!r.cancelRequestedAt||Date.parse(r.cancelledAt)<Date.parse(r.cancelRequestedAt)||r.status!=='cancelled')))bad();
  const orchestration=r.policy==='evidence-first-v1'?projectOrchestration(r,messages):r.policy==='trusted-edit-action-v2'?projectMaterialization(r,messages):undefined;
  if(r.policy!==undefined&&!orchestration)bad();
  if(orchestration&&(r.reward||r.factualRubric||r.trainingExportedAt))bad();
  if(new Set(messages.map(m=>m.traceId)).size!==messages.length||(r.status==='succeeded'&&!orchestration&&messages.length!==roleOrder.length))bad();
  const failure=r.failure;
  if(failure&&(!Number.isInteger(failure.turn)||failure.turn<1||failure.turn>roleOrder.length||failure.role!==(r.policy==='trusted-edit-action-v2'?'developer':roleOrder[failure.turn-1])||!code.test(failure.code)))bad();
  if(r.error!==undefined&&!code.test(r.error))bad();
  if(r.reviewVerdict!==undefined&&(!['approve','changes_requested','undetermined'].includes(r.reviewVerdict)||!messages.some(m=>m.turn===3)))bad();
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
    !ratings.every(x=>!!x&&Number.isInteger(x.turn)&&messages.some(m=>m.turn===x.turn)&&['positive','negative','neutral'].includes(x.rating)&&plain(x.actor,256)&&timestamp(x.at))))bad();
  const draft=r.learningDraft;
  if(draft&&(!bounded(draft.id,128)||draft.status!=='draft'||draft.publicationStatus!=='not_published'||!plain(draft.content,32000)||!plain(draft.author,256)||!timestamp(draft.createdAt)||r.status!=='succeeded'))bad();
  return {id:r.id!,project,requirementId:requirement,status:r.status!,source:'configured_loopback_model',actor:r.actor,model:r.model,
    createdAt:r.createdAt,updatedAt:r.updatedAt,messages,...(r.cancelRequested!==undefined?{cancelRequested:r.cancelRequested}:{}),...(r.cancelledBy?{cancelledBy:r.cancelledBy}:{}),...(r.cancelRequestedAt?{cancelRequestedAt:r.cancelRequestedAt}:{}),...(r.cancelledAt?{cancelledAt:r.cancelledAt}:{}),...(r.operatorArtifactSha256?{operatorArtifactSha256:r.operatorArtifactSha256}:{}),...(r.reviewerModel?{reviewerModel:r.reviewerModel}:{}),...(r.reviewerOperatorArtifactSha256?{reviewerOperatorArtifactSha256:r.reviewerOperatorArtifactSha256}:{}),
    ...(orchestration??{}),...(r.reviewVerdict?{reviewVerdict:r.reviewVerdict}:{}),...(r.trainingExportedAt?{trainingExportedAt:r.trainingExportedAt}:{}),...(failure?{failure:{turn:failure.turn,role:failure.role,code:failure.code}}:{}),...(r.error?{error:r.error}:{}),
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
export interface CollaborationAuditExport {schema:'agentteams.solodev.collaboration-audit.v1';project:string;requirementId:string;policy:CollaborationPolicy|'historical-v8';collaboration:CollaborationRecord;delivery:{revision?:string;state:SoloDeliveryEvidence['state'];reviewer?:string;reviewedAt?:string;resolution?:'accept_verified_reference';resolutionReason?:string};exportedAt:string;trainingPerformed:false}
export function validateCollaborationAuditExport(raw:unknown,project:string,requirement:string):CollaborationAuditExport {
  const r=raw as Partial<CollaborationAuditExport>|null;
  if(!r||r.schema!=='agentteams.solodev.collaboration-audit.v1'||r.project!==project||r.requirementId!==requirement||r.trainingPerformed!==false||!timestamp(r.exportedAt)||!r.collaboration||!r.delivery)bad();
  const c=record(r.collaboration,project,requirement),d=r.delivery;
  if(r.policy!==(c.policy??'historical-v8')||!['draft','awaiting_review','approved','rejected','blocked'].includes(d.state)||(d.revision!==undefined&&!hash.test(d.revision))||(d.reviewer!==undefined&&!plain(d.reviewer,256))||(d.reviewedAt!==undefined&&!timestamp(d.reviewedAt))||
    (d.resolution!==undefined&&(d.resolution!=='accept_verified_reference'||!plain(d.resolutionReason,300)||d.resolutionReason.trim().length<12||d.state!=='approved'))||(d.resolutionReason!==undefined&&!d.resolution))bad();
  return {schema:r.schema,project,requirementId:requirement,policy:c.policy??'historical-v8',collaboration:c,delivery:{state:d.state,...(d.revision?{revision:d.revision}:{}),...(d.reviewer?{reviewer:d.reviewer}:{}),...(d.reviewedAt?{reviewedAt:d.reviewedAt}:{}),...(d.resolution?{resolution:d.resolution,resolutionReason:d.resolutionReason}:{} )},exportedAt:r.exportedAt,trainingPerformed:false};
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
  cancel:async(project:string,requirement:string,runId:string)=>{if(!id.test(runId))bad();const result=validateCollaborationReceipt(await request(path(project,requirement,'collaboration/cancel'),{method:'POST',body:JSON.stringify({runId})}),project,requirement).collaboration;if(result.id!==runId)bad();return result;},
  rate:async(project:string,requirement:string,turn:number,rating:HumanRating)=>validateCollaborationReceipt(await request(path(project,requirement,'collaboration/rating'),{method:'POST',body:JSON.stringify({turn,rating})}),project,requirement).collaboration,
  learningDraft:async(project:string,requirement:string)=>validateCollaborationReceipt(await request(path(project,requirement,'collaboration/learning-draft'),{method:'POST',body:JSON.stringify({optIn:true})}),project,requirement).collaboration,
  auditExport:async(project:string,requirement:string)=>validateCollaborationAuditExport(await request(path(project,requirement,'collaboration/audit-export')),project,requirement),
  trainingExport:async(project:string,requirement:string)=>validateTrainingExport(await request(path(project,requirement,'collaboration/training-export'),{method:'POST',body:JSON.stringify({optIn:true})})),
};
