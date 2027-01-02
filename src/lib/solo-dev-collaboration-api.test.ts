import {describe,expect,it} from 'vitest';
import {roleOrder,validateCollaborationReceipt,validateCollaborationView,validateTrainingExport} from './solo-dev-collaboration-api';
const at='2027-01-02T00:00:00Z';
const project='pytimeparse-pilot',requirement='req-1';
const messages=roleOrder.map((role,i)=>({role,turn:i+1,model:'qwen-local',providerModel:'qwen-local',traceId:String(i+1).repeat(32),...(i?{replyTo:String(i).repeat(32)}:{}),source:'provider',content:'actual public answer '+i,promptSha256:'a'.repeat(64),outputSha256:'b'.repeat(64),startedAt:at,finishedAt:at,promptTokens:100,completionTokens:20}));
const model={id:'run-'+'a'.repeat(32),project,requirementId:requirement,source:'configured_loopback_model',actor:'admin',status:'succeeded',model:'qwen-local',operatorArtifactSha256:'c'.repeat(64),createdAt:at,updatedAt:at,messages,reviewVerdict:'changes_requested',reward:{score:3,positive:4,penalties:1,basis:'bounded_role_response_count'}};
describe('collaboration wire projection',()=>{
 it('preserves actual bounded turns, previous trace, token counts and advice, removes extra hidden fields',()=>{
  const raw={...model,secret:'hidden-token',messages:messages.map(m=>({...m,reasoning:'hidden-chain',credentials:{token:'sensitive'}}))};
  const r=validateCollaborationView({enabled:true,required:true,collaboration:raw},project,requirement);
  expect(r.collaboration?.messages).toHaveLength(5);expect(r.collaboration?.reviewVerdict).toBe('changes_requested');
  expect(r.collaboration?.messages[3].replyTo).toBe(messages[2].traceId);
  expect(r.collaboration?.messages[0].promptTokens).toBe(100);
  expect(JSON.stringify(r)).not.toMatch(/hidden-chain|hidden-token|credentials|sensitive/);
 });
 it('does not confuse disabled and required or create fake empty dialogue',()=>{
  expect(validateCollaborationView({enabled:false,required:true,collaboration:null},project,requirement)).toEqual({enabled:false,required:true,collaboration:null});
  expect(()=>validateCollaborationView({enabled:true,collaboration:null},project,requirement)).toThrow();
 });
 it('rejects wrong scope, fake provider turn or missing reply linkage',()=>{
  expect(()=>validateCollaborationReceipt({collaboration:{...model,project:'other'}},project,requirement)).toThrow();
  expect(()=>validateCollaborationReceipt({collaboration:{...model,messages:[...messages.slice(0,4),{...messages[4],source:'fixture'}]}},project,requirement)).toThrow();
  expect(()=>validateCollaborationReceipt({collaboration:{...model,messages:[...messages.slice(0,4),{...messages[4],replyTo:'f'.repeat(32)}]}},project,requirement)).toThrow();
 });
 it('accepts actual distinct configured reviewer model only on reviewer turn',()=>{
  const two={...model,reviewerModel:'qwen-reviewer',reviewerOperatorArtifactSha256:'d'.repeat(64),messages:messages.map(m=>m.role==='reviewer'?{...m,model:'qwen-reviewer',providerModel:'qwen-reviewer'}:m)};
  expect(validateCollaborationReceipt({collaboration:two},project,requirement).collaboration.messages[2].providerModel).toBe('qwen-reviewer');
  expect(()=>validateCollaborationReceipt({collaboration:{...two,messages:messages}},project,requirement)).toThrow();
 });
 it('exports only scoped public examples and forbids a fabricated trained flag',()=>{
  const r={schema:'agentteams.solodev.training-example.v1',model:'qwen-local',examples:roleOrder.map((role,i)=>({role,model:'qwen-local',instruction:'public fixed instruction',response:'public reply',outputSha256:'a'.repeat(64),label:'unrated_requires_review',userId:'private-'+i})),score:3,trainingPerformed:false,screeningRequired:true};
  expect(JSON.stringify(validateTrainingExport(r))).not.toContain('private-');
  expect(()=>validateTrainingExport({...r,trainingPerformed:true})).toThrow();
 });
});

import {makeOrchestrationFixture} from './solo-dev-orchestration.test-fixture';
import {validateCollaborationAuditExport} from './solo-dev-collaboration-api';
describe('V9 evidence-first projection',()=>{
 it('keeps actual tool evidence, rejected attempts, corrected trace lineage and accepted structured decisions as distinct records',()=>{
  const c=makeOrchestrationFixture();const r=validateCollaborationReceipt({collaboration:c},project,requirement).collaboration;
  expect(r.toolEvidence?.verification.baseline.passedCases).toBe(3);expect(r.toolEvidence?.verification.candidate.passedCases).toBe(8);expect(r.messages).toHaveLength(5);expect(r.attempts).toHaveLength(6);expect(r.attempts?.[0].status).toBe('rejected');expect(r.messages[0].correctionOf).toBe(r.attempts?.[0].message?.traceId);expect(r.objective?.corrections).toBe(1);
 });
 it('readably exposes exhausted attempts without fake accepted replies or completion',()=>{
  const c=makeOrchestrationFixture('needs_review');const r=validateCollaborationReceipt({collaboration:c},project,requirement).collaboration;
  expect(r.attempts).toHaveLength(3);expect(r.messages).toHaveLength(0);expect(r.objective?.status).toBe('needs_human');
  expect(()=>validateCollaborationReceipt({collaboration:{...c,status:'succeeded'}},project,requirement)).toThrow();
 });
 it('rejects counterfeit attempts, different reviewer response, scope, or inconsistent objective gate',()=>{
  const c=makeOrchestrationFixture();
  const mutated=structuredClone(c);mutated.attempts![1].message!.correctionOf='a'.repeat(32);expect(()=>validateCollaborationReceipt({collaboration:mutated},project,requirement)).toThrow();
  const bad=structuredClone(c);bad.messages[3].structured={action:'explain_only',acknowledgedReview:'approve',response:'wrong'};bad.attempts![4].message=bad.messages[3];expect(()=>validateCollaborationReceipt({collaboration:bad},project,requirement)).toThrow();
  expect(()=>validateCollaborationReceipt({collaboration:{...c,objective:{...c.objective,corrections:8}}},project,requirement)).toThrow();
  expect(()=>validateCollaborationReceipt({collaboration:{...c,toolEvidence:undefined}},project,requirement)).toThrow();
 });
 it('strips private internals from tool, attempt, and read-only audit export; disallows fabricated training',()=>{
  const c=makeOrchestrationFixture();const r={schema:'agentteams.solodev.collaboration-audit.v1',project,requirementId:requirement,policy:'evidence-first-v1',collaboration:{...c,toolEvidence:{...c.toolEvidence!,private:'secret-xyz',git:{...c.toolEvidence!.git,path:'secret-xyz'}},attempts:c.attempts!.map(a=>({...a,hidden:'secret-xyz',message:{...a.message!,reasoning:'secret-xyz'}}))},delivery:{state:'awaiting_review',hidden:'secret-xyz'},exportedAt:at,trainingPerformed:false};
  const audit=validateCollaborationAuditExport(r,project,requirement);expect(audit.trainingPerformed).toBe(false);expect(JSON.stringify(audit)).not.toContain('secret-xyz');
  expect(()=>validateCollaborationAuditExport({...r,trainingPerformed:true},project,requirement)).toThrow();expect(()=>validateCollaborationAuditExport(r,'foreign',requirement)).toThrow();
 });
});

it('V9 accepted reviewer can conditionally skip developer-response turn without a fabricated reply',()=>{
 const c=makeOrchestrationFixture();c.messages[2].structured={verdict:'approve',humanGate:true,precisionClaimFalse:true,issue:'No further changes'};c.messages[4].replyTo=c.messages[2].traceId;c.messages.splice(3,1);c.attempts!.splice(4,1);c.attempts![5-1].message=c.messages[3];c.reviewVerdict='approve';c.objective={...c.objective!,accepted:4,usedCalls:5,skippedTurns:[{turn:4,reason:'review_approve_no_rework'}]};
 c.ratings=[{turn:5,rating:'positive',actor:'bob',at}];const parsed=validateCollaborationReceipt({collaboration:c},project,requirement).collaboration;
 expect(parsed.messages.map(m=>m.turn)).toEqual([1,2,3,5]);expect(parsed.ratings?.[0].turn).toBe(5);expect(parsed.objective?.skippedTurns?.[0].turn).toBe(4);
});
it('V9 explicit planner escalation ends the loop after a valid decision, not a failed attempt',()=>{
 const c=makeOrchestrationFixture();c.messages[0].structured={action:'escalate',plan:'Inspect human escalation',risk:'Could not safely proceed'};c.messages=c.messages.slice(0,1);c.attempts=c.attempts!.slice(0,2);c.attempts[1].message=c.messages[0];c.status='needs_review';c.reviewVerdict=undefined;c.objective={...c.objective!,accepted:1,usedCalls:2,status:'needs_human'};
 const parsed=validateCollaborationReceipt({collaboration:c},project,requirement).collaboration;expect(parsed.objective?.accepted).toBe(1);expect(parsed.messages).toHaveLength(1);expect(parsed.objective?.failed).toBe(0);
});
it('retains V8 historical operational audit without offering new model training',()=>{
 const audit=validateCollaborationAuditExport({schema:'agentteams.solodev.collaboration-audit.v1',project,requirementId:requirement,policy:'historical-v8',collaboration:model,delivery:{state:'approved'},exportedAt:at,trainingPerformed:false},project,requirement);
 expect(audit.policy).toBe('historical-v8');expect(audit.collaboration.messages).toHaveLength(5);expect(audit.trainingPerformed).toBe(false);
});

import {collaborationApi} from './solo-dev-collaboration-api';
import {vi} from 'vitest';
function stoppingRecord(status:'queued'|'running'|'cancelled',pending=false){
 const c=makeOrchestrationFixture();c.status=status;c.messages=[];c.attempts=[];c.traceEvents=[];c.toolEvidence=undefined;c.reviewVerdict=undefined;c.objective={...c.objective!,accepted:0,rejected:0,failed:0,corrections:0,usedCalls:0,status:status==='cancelled'?'cancelled':'in_progress'};
 if(status==='cancelled'||pending){c.cancelRequested=true;c.cancelledBy='admin';c.cancelRequestedAt=at;c.cancelledAt=status==='cancelled'?at:undefined;const trace=c.id.slice(4);c.traceEvents=[{id:trace+':cancellation_requested',kind:'cancellation_requested',traceId:trace,at,summary:'Actual cancellation request',outcome:'requested'},...(status==='cancelled'?[{id:trace+':workflow_cancelled',kind:'workflow_cancelled' as const,traceId:trace,at,summary:'Actual cancellation checkpoint',outcome:'cancelled'}]:[])];}
 return c;
}
describe('V10 cancellation proof contract',()=>{
 it('distinguishes pending active operation from a terminal cancellation',()=>{
  const pending=validateCollaborationReceipt({collaboration:stoppingRecord('running',true)},project,requirement).collaboration;expect(pending.status).toBe('running');expect(pending.cancelRequested).toBe(true);expect(pending.cancelledAt).toBeUndefined();
  const terminal=validateCollaborationReceipt({collaboration:stoppingRecord('cancelled')},project,requirement).collaboration;expect(terminal.objective?.status).toBe('cancelled');expect(terminal.traceEvents?.at(-1)?.kind).toBe('workflow_cancelled');
  expect(()=>validateCollaborationReceipt({collaboration:{...terminal,cancelRequested:false}},project,requirement)).toThrow();expect(()=>validateCollaborationReceipt({collaboration:{...pending,cancelledAt:at}},project,requirement)).toThrow();
 });
 it('posts only exact run ID and rejects foreign run cancellation response',async()=>{
  const c=stoppingRecord('cancelled'),fetchMock=vi.fn().mockResolvedValue(Response.json({collaboration:c}));vi.stubGlobal('fetch',fetchMock);
  try{await expect(collaborationApi.cancel(project,requirement,c.id)).resolves.toMatchObject({id:c.id,status:'cancelled'});expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({runId:c.id});
  await expect(collaborationApi.cancel(project,requirement,'run-'+'f'.repeat(32))).rejects.toThrow();}finally{vi.unstubAllGlobals();}
 });
});
it('V10 preserves actual late-arriving earlier request timestamps during concurrent cancellation and does not invent reviewer handoff',()=>{
 const c=makeOrchestrationFixture();c.status='cancelled';c.cancelRequested=true;c.cancelledBy='admin';c.cancelRequestedAt='2027-01-02T00:00:02Z';c.cancelledAt='2027-01-02T00:00:04Z';c.updatedAt=c.cancelledAt;
 c.messages=c.messages.slice(0,3);c.attempts=c.attempts!.slice(0,4);c.reviewVerdict=undefined;c.objective={...c.objective!,accepted:3,usedCalls:4,status:'cancelled'};
 const last=c.attempts[3].message!.traceId,cancelTrace='c'.repeat(32);c.traceEvents=c.traceEvents!.filter(e=>!e.turn||e.turn<=3);const insert=c.traceEvents.findIndex(e=>e.kind==='model_request_attempted'&&e.traceId===last);c.traceEvents.splice(insert,0,{id:cancelTrace+':cancellation_requested',kind:'cancellation_requested',traceId:cancelTrace,parentTraceId:last,at:c.cancelRequestedAt,summary:'Cancellation persisted during live call',outcome:'requested'});c.traceEvents.push({id:last+':workflow_cancelled',kind:'workflow_cancelled',traceId:last,at:c.cancelledAt,summary:'Safe checkpoint stopped',outcome:'cancelled'});
 const val=validateCollaborationReceipt({collaboration:c},project,requirement).collaboration;expect(val.status).toBe('cancelled');expect(val.messages).toHaveLength(3);expect(val.reviewVerdict).toBeUndefined();expect(val.objective?.skippedTurns).toBeUndefined();expect(val.traceEvents?.find(e=>e.kind==='cancellation_requested')).toBeTruthy();
});

import {materializationFixture} from './solo-dev-materialization.test-fixture';
describe('V11 typed actual materialization projection',()=>{
 const proj='pytimeparse-edit-pilot';
 it('separates actual original baseline, selected action, deterministic Git receipt and independent candidate proof',()=>{
  const c=materializationFixture();const v=validateCollaborationReceipt({collaboration:c},proj,requirement).collaboration;expect(v.messages).toHaveLength(1);expect(v.materialization?.source?.baseline.passedCases).toBe(3);expect(v.materialization?.decision?.action).toBe('replace_decimal_sum_with_fraction');expect(v.materialization?.receipt?.testsPerformed).toBe(false);expect(v.materialization?.receipt?.headSha).toBe(v.toolEvidence?.git.headSha);expect(v.toolEvidence?.verification.candidate.passedCases).toBe(8);expect(v.toolEvidence?.patch?.source).toBe('model_selected_trusted_recipe');expect(v.objective?.maxCalls).toBe(3);
 });
 it('never invents code if model chooses needs human, or if only baseline is available',()=>{
  const human=validateCollaborationReceipt({collaboration:materializationFixture('human')},proj,requirement).collaboration;expect(human.status).toBe('needs_review');expect(human.materialization?.decision?.action).toBe('needs_human');expect(human.materialization?.receipt).toBeUndefined();expect(human.toolEvidence).toBeUndefined();
  const baseline=validateCollaborationReceipt({collaboration:materializationFixture('baseline')},proj,requirement).collaboration;expect(baseline.messages).toHaveLength(0);expect(baseline.materialization?.source?.baseline).toBeDefined();expect(baseline.materialization?.decision).toBeUndefined();
 });
 it('keeps a real generated but blocked candidate visible without fabricating missing diff or review success',()=>{
  const c=materializationFixture();c.status='needs_review';c.objective!.status='needs_human';c.error='materialized_diff_unavailable';delete c.toolEvidence!.patch;c.toolEvidence!.verification.baseline.passedCases=2;c.toolEvidence!.verification.baseline.failedCases=6;
  const v=validateCollaborationReceipt({collaboration:c},proj,requirement).collaboration;expect(v.status).toBe('needs_review');expect(v.materialization?.receipt?.headSha).toBeDefined();expect(v.toolEvidence?.patch).toBeUndefined();
 });
 it('rejects mismatched input/commit/source and false claims of tests during materialization; strips unknown secret paths',()=>{
  const c=materializationFixture(),clone=()=>structuredClone(c);let changed=clone();changed.materialization!.receipt!.headSha='0'.repeat(40);expect(()=>validateCollaborationReceipt({collaboration:changed},proj,requirement)).toThrow();changed=clone();changed.materialization!.receipt!.inputSha256='0'.repeat(64);expect(()=>validateCollaborationReceipt({collaboration:changed},proj,requirement)).toThrow();changed=clone();changed.toolEvidence=undefined;expect(()=>validateCollaborationReceipt({collaboration:changed},proj,requirement)).toThrow();
  const raw={...c,materialization:{...c.materialization!,receipt:{...c.materialization!.receipt!,repoPath:'/private/secret'}}};expect(JSON.stringify(validateCollaborationReceipt({collaboration:raw},proj,requirement))).not.toContain('/private/secret');
 });
});
