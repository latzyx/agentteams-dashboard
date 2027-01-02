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
