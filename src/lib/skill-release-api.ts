import { apiUrl } from './api-base';
import { ApiError, NetworkError } from './api-error';

export const releaseTeamPattern=/^[a-z0-9][a-z0-9.-]{0,252}$/;
export const releaseNamePattern=/^[a-z0-9][a-z0-9-]{0,63}$/;
export const releaseRevisionPattern=/^[a-f0-9]{32}$/;
export const releaseVersionPattern=/^[a-f0-9]{64}$/;
export const releaseUploadLimit=8*1024*1024;
export type ReleaseAction='publish'|'withdraw';
export type ReleaseScan='pending'|'pass'|'warn';
export interface ReleasePermissions {draft:boolean;publish:boolean;withdraw:boolean;download:boolean}
export interface SkillReleaseVersion {
  id:string;sha256:string;createdAt:string;createdBy:string;files:number;bytes:number;scanStatus:ReleaseScan;approvedAt?:string;approvedBy?:string;
}
export interface SkillReleaseEvent {
  id:string;action:'draft'|ReleaseAction;actor:string;role:string;versionId:string;at:string;revision:string;
}
export interface SkillRelease {
  team:string;name:string;revision:string;activeVersionId?:string;updatedAt:string;
  versions:SkillReleaseVersion[];events:SkillReleaseEvent[];
}
export interface SkillReleaseList {team:string;scope:'team';releases:SkillRelease[];permissions:ReleasePermissions}
export interface SkillReleaseDetail {release:SkillRelease;permissions:ReleasePermissions}
export interface SkillReleaseDownloadRecord {traceId:string;team:string;name:string;versionId:string;revision:string;actor:string;role:string;authorizedAt:string;status:'authorized'}
export interface SkillReleaseDownloads {records:SkillReleaseDownloadRecord[];nextCursor?:string}


const displayText=(value:unknown,length=512):value is string=>typeof value==='string'&&value.length>0&&value.length<=length&&!/[\u0000-\u001f]/.test(value);
const date=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const nonnegative=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
const cleanPermission=(p:unknown):ReleasePermissions=>{
  const value=p as Partial<ReleasePermissions>|null;
  if(!value||[value.draft,value.publish,value.withdraw,value.download].some(v=>typeof v!=='boolean'))throw new Error('团队技能发布权限响应无法确认');
  return {draft:value.draft!,publish:value.publish!,withdraw:value.withdraw!,download:value.download!};
};
function cleanRelease(raw:unknown,team:string,name?:string):SkillRelease {
  const value=raw as Partial<SkillRelease>|null;
  if(!value||value.team!==team||typeof value.name!=='string'||!releaseNamePattern.test(value.name)||(name!==undefined&&value.name!==name)
    ||typeof value.revision!=='string'||!releaseRevisionPattern.test(value.revision)||!date(value.updatedAt)
    ||(value.activeVersionId!==undefined&&(typeof value.activeVersionId!=='string'||!releaseVersionPattern.test(value.activeVersionId)))
    ||!Array.isArray(value.versions)||value.versions.length>32||!Array.isArray(value.events)||value.events.length>128)
    throw new Error('团队技能版本或权限范围无法确认');
  const ids=new Set<string>();
  const versions=value.versions.map(version=>{
    if(!version||typeof version.id!=='string'||!releaseVersionPattern.test(version.id)||version.sha256!==version.id||ids.has(version.id)
      ||!date(version.createdAt)||!displayText(version.createdBy)||!nonnegative(version.files)||version.files>256||!nonnegative(version.bytes)||version.bytes>releaseUploadLimit
      ||!['pending','pass','warn'].includes(version.scanStatus)
      ||(version.approvedAt!==undefined&&!date(version.approvedAt))||(version.approvedBy!==undefined&&!displayText(version.approvedBy)))
      throw new Error('技能版本记录格式无法确认');
    ids.add(version.id);
    return {id:version.id,sha256:version.sha256,createdAt:version.createdAt,createdBy:version.createdBy,files:version.files,bytes:version.bytes,scanStatus:version.scanStatus,approvedAt:version.approvedAt,approvedBy:version.approvedBy};
  });
  if(value.activeVersionId) {
    const active=versions.find(v=>v.id===value.activeVersionId);
    if(!active||!active.approvedAt||!active.approvedBy||active.approvedBy===active.createdBy||active.scanStatus==='pending')
      throw new Error('当前发布版本缺少真实双人审核或扫描记录');
  }
  const seenEvents=new Set<string>();
  const events=value.events.map(event=>{
    if(!event||!displayText(event.id,128)||seenEvents.has(event.id)||!['draft','publish','withdraw'].includes(event.action)
      ||!displayText(event.actor)||!displayText(event.role)||!date(event.at)||typeof event.versionId!=='string'||!ids.has(event.versionId)
      ||typeof event.revision!=='string'||!releaseRevisionPattern.test(event.revision))
      throw new Error('技能发布审计记录格式无法确认');
    seenEvents.add(event.id);
    return {id:event.id,action:event.action,actor:event.actor,role:event.role,versionId:event.versionId,at:event.at,revision:event.revision};
  });
  // Explicit projection. Do not pass package content, arbitrary metadata or
  // provider secrets through the browser-facing release control plane.
  return {team,name:value.name,revision:value.revision,activeVersionId:value.activeVersionId,updatedAt:value.updatedAt,versions,events};
}
export function validateSkillReleaseList(raw:unknown,team:string):SkillReleaseList {
  const page=raw as Partial<SkillReleaseList>|null;
  if(!page||page.team!==team||page.scope!=='team'||!Array.isArray(page.releases)||page.releases.length>32)throw new Error('团队发布目录响应范围无法确认');
  const seen=new Set<string>();
  const releases=page.releases.map(release=>{const value=cleanRelease(release,team);if(seen.has(value.name))throw new Error('重复发布名称');seen.add(value.name);return value;});
  return {team,scope:'team',releases,permissions:cleanPermission(page.permissions)};
}
export function validateSkillReleaseDetail(raw:unknown,team:string,name:string):SkillReleaseDetail {
  const page=raw as Partial<SkillReleaseDetail>|null;
  if(!page)throw new Error('技能发布详情无法确认');
  return {release:cleanRelease(page.release,team,name),permissions:cleanPermission(page.permissions)};
}
export function validateSkillReleaseMutation(raw:unknown,team:string,name?:string):{release:SkillRelease} {
  return {release:cleanRelease((raw as {release?:unknown}|null)?.release,team,name)};
}
export function validateSkillReleaseDownloads(raw:unknown,team:string,name:string,limit=20):SkillReleaseDownloads {
  const page=raw as Partial<SkillReleaseDownloads>|null;
  if(!page||!Array.isArray(page.records)||page.records.length>limit||(page.nextCursor!==undefined&&(typeof page.nextCursor!=='string'||page.nextCursor.length>256||!/^[A-Za-z0-9._~=-]+$/.test(page.nextCursor))))throw new Error('下载授权记录范围无法确认');
  const seen=new Set<string>();
  const records=page.records.map(item=>{
    if(!item||item.team!==team||item.name!==name||typeof item.traceId!=='string'||!releaseRevisionPattern.test(item.traceId)||seen.has(item.traceId)
      ||typeof item.versionId!=='string'||!releaseVersionPattern.test(item.versionId)||typeof item.revision!=='string'||!releaseRevisionPattern.test(item.revision)
      ||!displayText(item.actor)||!displayText(item.role)||!date(item.authorizedAt)||item.status!=='authorized')throw new Error('下载授权记录格式无法确认');
    seen.add(item.traceId);
    return {traceId:item.traceId,team,name,versionId:item.versionId,revision:item.revision,actor:item.actor,role:item.role,authorizedAt:item.authorizedAt,status:'authorized' as const};
  });
  return {records,nextCursor:page.nextCursor};
}
export const releaseErrorText=(error:unknown)=>{
  if(error instanceof ApiError) {
    if(error.status===401||error.status===403)return '当前身份没有该团队操作权限，或当前版本不允许本人审核。';
    if(error.status===404||error.status===405)return '该团队/版本不存在，或 Controller 尚未支持技能发布治理。';
    if(error.status===409||error.status===412)return '版本修订冲突、当前发布已变化，或存在需单独迁移的同名旧技能。';
    if(error.status===422)return '技能扫描或发布校验未通过，未确认发布。';
    if(error.status===413)return '技能 ZIP 超出服务端允许大小。';
    if(error.status===503)return '发布存储或扫描服务暂不可用，请核对状态。';
    if(error.status===400)return '请求或技能 ZIP 格式不合法，请检查后重新选择。';
  }
  return '操作回执未确认，请查询原团队和版本；不要自动重发。';
};
const headers={'X-AgentTeams-Dashboard':'1'};
const urlFor=(team:string,path='',revision?:string)=>apiUrl('/api/agentteams/skill-releases'+(path?'/'+path:'')+'?'+new URLSearchParams({team,...(revision?{revision}:{})}));
async function request(url:string,init:RequestInit={}):Promise<Response> {
  let response:Response;
  try {response=await fetch(url,{...init,cache:'no-store',headers:{...headers,...init.headers}});}
  catch(error){if(error instanceof DOMException&&error.name==='AbortError')throw error;throw new NetworkError(url,error);}
  if(!response.ok)throw new ApiError('技能发布接口 HTTP '+response.status,response.status,url);
  return response;
}
export const skillReleaseApi={
  list:async(team:string,signal?:AbortSignal)=>validateSkillReleaseList(await (await request(urlFor(team),{signal})).json(),team),
  detail:async(team:string,name:string,signal?:AbortSignal)=>validateSkillReleaseDetail(await (await request(urlFor(team,encodeURIComponent(name)),{signal})).json(),team,name),
  draft:async(team:string,file:File,revision:string,name?:string)=>{
    const form=new FormData();form.set('file',file);form.set('revision',revision);
    return validateSkillReleaseMutation(await(await request(urlFor(team),{method:'POST',body:form})).json(),team,name);
  },
  action:async(team:string,name:string,action:ReleaseAction,versionId:string,revision:string)=>validateSkillReleaseMutation(await(await request(urlFor(team,encodeURIComponent(name)+'/actions'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,versionId,revision})})).json(),team,name),
  downloads:async(team:string,name:string,cursor?:string,signal?:AbortSignal)=>{
    const url=apiUrl('/api/agentteams/skill-releases/'+encodeURIComponent(name)+'/downloads?'+new URLSearchParams({team,limit:'20',...(cursor?{cursor}:{})}));
    return validateSkillReleaseDownloads(await(await request(url,{signal})).json(),team,name,20);
  },
  download:async(team:string,name:string,versionId:string,revision:string)=>{
    const response=await request(urlFor(team,encodeURIComponent(name)+'/versions/'+versionId+'/download',revision));
    if(!['application/zip','application/octet-stream'].includes((response.headers.get('Content-Type')??'').split(';')[0]))throw new Error('下载响应不是技能 ZIP');
    const digest=response.headers.get('X-AgentTeams-Skill-Digest');
    const trace=response.headers.get('X-AgentTeams-Trace-ID');
    if(digest!==versionId||!releaseVersionPattern.test(digest??''))throw new Error('服务端返回的规范化内容摘要与发布版本不一致');
    const blob=await response.blob();
    if(blob.size===0||blob.size>releaseUploadLimit+65536)throw new Error('技能 ZIP 下载大小无法确认');
    // Digest identifies the normalized content package, not the transport ZIP
    // byte hash. Verify the server's version receipt but do not falsely claim
    // independently verifying ZIP bytes against this digest.
    return {blob,digest,traceId:trace&&releaseRevisionPattern.test(trace)?trace:undefined};
  },
};
