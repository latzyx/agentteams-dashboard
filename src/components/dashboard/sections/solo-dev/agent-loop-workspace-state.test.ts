import {describe,expect,it} from 'vitest';
import {deriveLoopState} from './agent-loop-workspace-state';
import {materializationFixture} from '@/lib/solo-dev-materialization.test-fixture';
import {makeOrchestrationFixture} from '@/lib/solo-dev-orchestration.test-fixture';
import type {SoloRequirement} from '@/lib/solo-dev-api';
const r:SoloRequirement={id:'req-1',title:'typed',body:'',source:'dashboard',tags:[],priority:'P1',status:'planned',createdAt:'2027-01-01T00:00:00Z',updatedAt:'2027-01-01T00:00:00Z',matchedSkills:[],healAttempts:0,plan:[],runs:[],timeline:[],delivery:{mode:'local_verified_fixture',state:'draft'}};
describe('authoritative requirement progression',()=>{
 it('delivery beats historical model success for both actual policies, never suggests another freeze',()=>{
  for(const c of [materializationFixture(),makeOrchestrationFixture()]){
   const git=c.toolEvidence!.git,d={...r,status:'done' as const,delivery:{mode:'local_verified_fixture' as const,state:'approved' as const,git,publication:{status:'published' as const,headSha:git.headSha,ref:'refs/heads/solodev-candidates/test/req-1',actor:'bob',at:'2027-01-02T00:00:00Z'}}};
   expect(deriveLoopState(d,c).phase).toBe('done');expect(deriveLoopState(d,c).next).not.toContain('冻结');expect(deriveLoopState(d,c).label).toContain('隔离候选已交付');
   expect(deriveLoopState({...d,delivery:{...d.delivery,publication:{status:'published',headSha:'different'}}},c).phase).toBe('unknown');
  }
 });
 it('handles ready, frozen, approved, and unknown delivery states without guessing an identity',()=>{
  const c=materializationFixture(),git=c.toolEvidence!.git;
  expect(deriveLoopState(r,c).phase).toBe('freeze');
  const awaiting={...r,status:'awaiting_review' as const,delivery:{mode:'local_verified_fixture' as const,state:'awaiting_review' as const,revision:'r',git}};
  expect(deriveLoopState(awaiting,c).owner).toContain('独立具名管理员');
  const approved={...awaiting,status:'approved_for_delivery' as const,delivery:{...awaiting.delivery,state:'approved' as const,reviewer:'bob',publication:{status:'unknown' as const}}};
  expect(deriveLoopState(approved,c).label).toContain('待核对');expect(deriveLoopState(approved,c).owner).toContain('bob');
 });
 it('stops on blocked, denied, or cancel intent',()=>{
  const c=materializationFixture('human');expect(deriveLoopState({...r,status:'needs_human'},c).phase).toBe('blocked');expect(deriveLoopState(r,c,false).phase).toBe('unknown');expect(deriveLoopState(r,null,true,{enabled:false,required:true}).label).toContain('配置未就绪');expect(deriveLoopState(r,null,true,{enabled:false,required:false}).detail).toBe('delivery');expect(deriveLoopState(r,{...c,status:'running',cancelRequested:true}).label).toBe('取消待确认');
 });
});
