import type { SoloDeliveryEvidence, SoloLocalVerificationRun } from './solo-dev-api';

const digest=/^[a-f0-9]{64}$/;
const gitObject=/^[a-f0-9]{40}$/;
const safeRef=/^refs\/heads\/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,254}$/;
const validRef=(s:string)=>typeof s==='string'&&safeRef.test(s)&&!s.includes('..')&&!s.includes('//')&&!s.endsWith('/');
const validSourceRef=(s:string)=>validRef(s)||(typeof s==='string'&&s.startsWith('refs/tags/')&&validRef('refs/heads/'+s.slice(10)));
const validRun=(r:SoloLocalVerificationRun|undefined)=>!!r&&Number.isInteger(r.exitCode)&&r.exitCode>=0&&r.exitCode<=255&&
  typeof r.passed==='boolean'&&r.passed===(r.exitCode===0)&&digest.test(r.outputSha256)&&Number.isFinite(r.durationMs)&&r.durationMs>=0&&
  [r.total,r.passedCases,r.failedCases,r.failureEntries,r.errorEntries,r.skipped].every(n=>Number.isInteger(n)&&n>=0)&&r.total>0&&r.passedCases+r.failedCases+r.skipped===r.total&&r.passed===(r.failedCases===0)&&
  (r.activeCount===undefined||(Number.isInteger(r.activeCount)&&r.activeCount>=0))&&(r.overdueCount===undefined||(Number.isInteger(r.overdueCount)&&r.overdueCount>=0))&&
  (r.upstreamTotal===undefined||(Number.isInteger(r.upstreamTotal)&&r.upstreamTotal>0&&[r.upstreamPassed,r.upstreamFailures,r.upstreamErrors,r.upstreamSkipped].every(n=>typeof n==='number'&&Number.isInteger(n)&&n>=0)&&(r.upstreamPassed??-1)+(r.upstreamFailures??-1)+(r.upstreamErrors??-1)+(r.upstreamSkipped??-1)===r.upstreamTotal))&&
  [r.contextPrecision,r.minutes4_1Seconds,r.hours4_1Plus30sSeconds].every(n=>n===undefined||(Number.isFinite(n)&&n>=0))&&
  (r.sample===undefined||(Array.isArray(r.sample)&&r.sample.length<=16&&r.sample.every(x=>typeof x.label==='string'&&x.label.length>0&&x.label.length<=120&&((typeof x.value==='number'&&Number.isFinite(x.value))||(typeof x.value==='string'&&x.value.length<=200)))));

export function validLocalEvidence(evidence:SoloDeliveryEvidence):boolean {
  if(evidence.mode!=='local_verified_fixture'||(evidence.localCase!==undefined&&(typeof evidence.localCase!=='string'||!evidence.localCase||evidence.localCase.length>120)))return false;
  const {git,verification,publication}=evidence;
  if(git&&(!gitObject.test(git.baseSha)||!gitObject.test(git.headSha)||!gitObject.test(git.treeSha)||!gitObject.test(git.baseTreeSha)||!digest.test(git.diffSha256)||!digest.test(git.configDigest)||!validRef(git.candidateBranch)||!Array.isArray(git.changedFiles)||!git.changedFiles.length||git.changedFiles.length>64||!git.changedFiles.every(f=>typeof f==='string'&&f.length>0&&f.length<=1024)||
    (git.sourceRepository!==undefined&&!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(git.sourceRepository))||(git.baseBranch!==undefined&&!validSourceRef(git.baseBranch))||(git.license!==undefined&&(typeof git.license!=='string'||git.license.length>80||!git.license))))return false;
  if(verification&&(!validRun(verification.baseline)||!validRun(verification.candidate)||!digest.test(verification.verifierSha256)||verification.command!=='python-stdlib-fixture-v1'||(verification.suite!==undefined&&(typeof verification.suite!=='string'||!verification.suite||verification.suite.length>120))))return false;
  if(publication&&(!['published','pending','unknown'].includes(publication.status)||
    (publication.ref!==undefined&&!validRef(publication.ref))||(publication.headSha!==undefined&&!gitObject.test(publication.headSha))||
    (publication.at!==undefined&&!Number.isFinite(Date.parse(publication.at)))))return false;
  if(['awaiting_review','approved','rejected'].includes(evidence.state)&&(!git||!verification||git.baseSha===git.headSha||
    verification.baseline.passed||!verification.candidate.passed))return false;
  if(publication?.status==='published'&&(!git||evidence.state!=='approved'||publication.headSha!==git.headSha||!publication.ref||!publication.actor||publication.actor!==evidence.reviewer||!publication.at))return false;
  return true;
}

export function projectLocalVerificationRun(r:SoloLocalVerificationRun):SoloLocalVerificationRun {
  if(!validRun(r))throw new Error('服务端测试证据不符合协议，无法确认。');
  return {exitCode:r.exitCode,passed:r.passed,outputSha256:r.outputSha256,durationMs:r.durationMs,total:r.total,passedCases:r.passedCases,failedCases:r.failedCases,failureEntries:r.failureEntries,errorEntries:r.errorEntries,skipped:r.skipped,
    ...(r.activeCount!==undefined?{activeCount:r.activeCount}:{}),...(r.overdueCount!==undefined?{overdueCount:r.overdueCount}:{}),...(r.contextPrecision!==undefined?{contextPrecision:r.contextPrecision}:{}),...(r.minutes4_1Seconds!==undefined?{minutes4_1Seconds:r.minutes4_1Seconds}:{}),...(r.hours4_1Plus30sSeconds!==undefined?{hours4_1Plus30sSeconds:r.hours4_1Plus30sSeconds}:{}),
    ...(r.upstreamTotal!==undefined?{upstreamTotal:r.upstreamTotal,upstreamPassed:r.upstreamPassed,upstreamFailures:r.upstreamFailures,upstreamErrors:r.upstreamErrors,upstreamSkipped:r.upstreamSkipped}:{}),...(r.sample?{sample:r.sample.map(x=>({label:x.label,value:x.value}))}:{})};
}
/** Project only the existing receipt's public Git and verification evidence fields. */
export function projectLocalToolEvidence(raw:unknown):{git:NonNullable<SoloDeliveryEvidence['git']>;verification:NonNullable<SoloDeliveryEvidence['verification']>} {
  const v=raw as Pick<SoloDeliveryEvidence,'git'|'verification'>|null;
  if(!v?.git||!v.verification||!validLocalEvidence({mode:'local_verified_fixture',state:'draft',git:v.git,verification:v.verification}))throw new Error('服务端工具证据不符合协议，无法确认。');
  const {git:g,verification:t}=v;
  return {git:{baseSha:g.baseSha,baseTreeSha:g.baseTreeSha,headSha:g.headSha,treeSha:g.treeSha,candidateBranch:g.candidateBranch,changedFiles:g.changedFiles.slice(),diffSha256:g.diffSha256,configDigest:g.configDigest,...(g.sourceRepository?{sourceRepository:g.sourceRepository}:{}),...(g.baseBranch?{baseBranch:g.baseBranch}:{}),...(g.license?{license:g.license}:{})},verification:{baseline:projectLocalVerificationRun(t.baseline),candidate:projectLocalVerificationRun(t.candidate),verifierSha256:t.verifierSha256,command:t.command,...(t.suite?{suite:t.suite}:{})}};
}
