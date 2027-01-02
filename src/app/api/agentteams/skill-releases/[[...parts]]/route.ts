import { NextRequest } from 'next/server';
import { getSessionFromRequest } from '@/lib/dashboard-session';
import { isStatelessAuthMode } from '@/lib/static-mode';
import { readServerIdentity } from '@/lib/server-auth';
import { sameSite } from '@/lib/enterprise-server';
import { getDefaultControllerUrl, getAuthToken } from '../../proxy-helper';
import { releaseTeamPattern,releaseNamePattern,releaseRevisionPattern,releaseVersionPattern,releaseUploadLimit,validateSkillReleaseList,validateSkillReleaseDetail,validateSkillReleaseMutation,validateSkillReleaseDownloads } from '@/lib/skill-release-api';

const noStore={'Cache-Control':'no-store'};
class TooLarge extends Error {}
async function readBody(request:Request,limit:number) {
  if(Number(request.headers.get('content-length'))>limit)throw new TooLarge();
  const reader=request.body?.getReader();if(!reader)return new Uint8Array();
  const chunks:Uint8Array[]=[];let size=0;
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){void reader.cancel().catch(()=>{});throw new TooLarge();}chunks.push(value);}
  } finally {reader.releaseLock();}
  const output=new Uint8Array(size);let offset=0;for(const chunk of chunks){output.set(chunk,offset);offset+=chunk.byteLength;}return output;
}
function fail(status:number,text:string){return Response.json({error:text},{status,headers:noStore});}

async function handle(request:NextRequest,{params}:{params:Promise<{parts?:string[]}>}) {
  const parts=(await params).parts??[];
  const method=request.method;
  const [name,kind,version,tail]=parts;
  const list=parts.length===0;
  const detail=method==='GET'&&parts.length===1&&releaseNamePattern.test(name);
  const action=method==='POST'&&parts.length===2&&releaseNamePattern.test(name)&&kind==='actions';
  const receipts=method==='GET'&&parts.length===2&&releaseNamePattern.test(name)&&kind==='downloads';
  const download=method==='GET'&&parts.length===4&&releaseNamePattern.test(name)&&kind==='versions'&&releaseVersionPattern.test(version)&&tail==='download';
  if(!list&&!detail&&!action&&!download&&!receipts)return fail(404,'不支持的技能发布路径');
  if(request.headers.get('x-agentteams-dashboard')!=='1'||!sameSite(request))return fail(403,'需要 Dashboard 同源请求');
  const session=getSessionFromRequest(request);
  const stateless=isStatelessAuthMode();
  const identity=stateless?readServerIdentity(request):session;
  if(!identity)return fail(401,'请先登录');
  if(action&&identity.level!==3)return fail(403,'发布及撤销需要管理员权限');
  const token=stateless?(/^Bearer (\S+)$/i.exec(request.headers.get('authorization')??'')?.[1]):session?.credential.kind==='sa'?await getAuthToken():session?.credential.token;
  if(!token)return fail(403,'没有 Controller 凭据');
  const team=request.nextUrl.searchParams.get('team');
  const revision=request.nextUrl.searchParams.get('revision');
  if(!team||!releaseTeamPattern.test(team)||request.nextUrl.searchParams.getAll('team').length!==1)return fail(400,'必须指定合法团队');
  if(download&&(!revision||!releaseRevisionPattern.test(revision)||request.nextUrl.searchParams.getAll('revision').length!==1))return fail(400,'下载需要当前发布修订号');

  const query=new URLSearchParams({team,...(download&&revision?{revision}:{})});
  if(receipts){
    const limit=request.nextUrl.searchParams.get('limit')??'20',cursor=request.nextUrl.searchParams.get('cursor');
    if(!/^\d{1,3}$/.test(limit)||Number(limit)<1||Number(limit)>100||(cursor&&(!/^[A-Za-z0-9._~=-]+$/.test(cursor)||cursor.length>256)))return fail(400,'下载回执分页参数无效');
    query.set('limit',limit);if(cursor)query.set('cursor',cursor);
  }
  const path='/api/v1/skill-releases'+(parts.length?'/'+parts.map(encodeURIComponent).join('/'):'')+'?'+query;
  const headers=new Headers({authorization:'Bearer '+token});
  let body:BodyInit|undefined;
  try {
    if(method==='POST'){
      const contentType=request.headers.get('content-type')??'';
      if(list){
        // Preserve the exact multipart boundary; cap the body including a
        // bounded form overhead. Controller independently validates ZIP bytes.
        if(!/^multipart\/form-data;\s*boundary=/i.test(contentType)||contentType.length>512)return fail(400,'必须上传技能 ZIP multipart');
        body=await readBody(request,releaseUploadLimit+65536);headers.set('content-type',contentType);
      }else{
        if(!contentType.startsWith('application/json'))return fail(400,'必须提供 JSON 操作参数');
        const payload=JSON.parse(new TextDecoder().decode(await readBody(request,16384)));
        if(!payload||!['publish','withdraw'].includes(payload.action)||typeof payload.versionId!=='string'||!releaseVersionPattern.test(payload.versionId)||typeof payload.revision!=='string'||!releaseRevisionPattern.test(payload.revision))return fail(400,'发布操作或版本参数不合法');
        body=JSON.stringify({action:payload.action,versionId:payload.versionId,revision:payload.revision});headers.set('content-type','application/json');
      }
    }
  }catch(error){return fail(error instanceof TooLarge?413:400,error instanceof TooLarge?'技能请求超限':'技能请求格式无法确认');}
  try {
    // Fixed deployment Controller, one attempt only: no request-controlled
    // target, no transport retries on writes, and no redirect to another host.
    const upstream=await fetch(getDefaultControllerUrl().replace(/\/$/,'')+path,{method,headers,body,cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(method==='POST'?120000:35000)])});
    if(!upstream.ok)return fail(upstream.status,'Controller 技能发布请求 HTTP '+upstream.status);
    if(download){
      const type=(upstream.headers.get('content-type')??'').split(';')[0];
      if(!['application/zip','application/octet-stream'].includes(type)||Number(upstream.headers.get('content-length'))>releaseUploadLimit+65536||!upstream.body)return fail(502,'Controller 技能包响应无法确认');
      const digest=upstream.headers.get('x-agentteams-skill-digest');
      const trace=upstream.headers.get('x-agentteams-trace-id');
      if(digest!==version||!releaseVersionPattern.test(digest??''))return fail(502,'发布内容摘要无法确认');
      let bytes=0;const bounded=upstream.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,stream){bytes+=chunk.byteLength;if(bytes>releaseUploadLimit+65536){stream.error(new TooLarge());return;}stream.enqueue(chunk);}}));
      return new Response(bounded,{status:200,headers:{...noStore,'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+name+'-'+version.slice(0,12)+'.zip"','X-AgentTeams-Skill-Digest':digest,...(trace&&releaseRevisionPattern.test(trace)?{'X-AgentTeams-Trace-ID':trace}:{})}});
    }
    const json=await upstream.json();
    if(receipts)return Response.json(validateSkillReleaseDownloads(json,team,name,Number(query.get('limit'))),{headers:noStore});
    if(method==='POST')return Response.json(validateSkillReleaseMutation(json,team,action?name:undefined),{status:upstream.status,headers:noStore});
    return Response.json(list?validateSkillReleaseList(json,team):validateSkillReleaseDetail(json,team,name),{status:200,headers:noStore});
  }catch{return fail(502,'技能发布连接或响应未确认，请查询原团队版本');}
}
export {handle as GET,handle as POST};
