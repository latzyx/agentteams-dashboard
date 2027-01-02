// @vitest-environment node
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET,POST } from './route';
import { createSession,__resetSessionStoreForTests,SESSION_COOKIE_NAME } from '@/lib/dashboard-session';
const fetchMock=vi.fn();
vi.mock('../../proxy-helper',()=>({getDefaultControllerUrl:()=> 'http://controller.test',getAuthToken:vi.fn(async()=> 'sa-fixture')}));
const team='team-a',name='skill-one',revision='a'.repeat(32),version='b'.repeat(64);
const dt='2027-01-02T00:00:00Z';
const release={team,name,revision,activeVersionId:version,updatedAt:dt,versions:[{id:version,sha256:version,createdAt:dt,createdBy:'alice',files:1,bytes:10,scanStatus:'pass',approvedBy:'bob',approvedAt:dt}],events:[]};
const permissions={draft:true,publish:false,withdraw:false,download:true};
const ctx=(...parts:string[])=>({params:Promise.resolve({parts})});
function session(level=1,token='admin-fixture'){
 const {cookieValue}=createSession({user:'person',crLevel:level,credential:{kind:'matrix',token}});
 return SESSION_COOKIE_NAME+'='+cookieValue;
}
function req(path='',opts:{method?:string;cookie?:string;headers?:Record<string,string>;body?:BodyInit}={}){
 return new NextRequest('https://dashboard.test/api/agentteams/skill-releases'+path,{method:opts.method??'GET',headers:{host:'dashboard.test','x-agentteams-dashboard':'1',...(opts.cookie?{cookie:opts.cookie}:{}),...opts.headers},...(opts.body!==undefined?{body:opts.body}:{})});
}
beforeEach(()=>{process.env.DASHBOARD_SESSION_SECRET='a'.repeat(64);delete process.env.DASHBOARD_STATELESS;vi.stubGlobal('fetch',fetchMock.mockReset());});
afterEach(()=>{__resetSessionStoreForTests();vi.unstubAllGlobals();delete process.env.DASHBOARD_SESSION_SECRET;});
describe('Team Skill release proxy',()=>{
 it('requires a verified session, valid team and same-origin marker; no unauthorized upstream',async()=>{
  expect((await GET(req('?team='+team),ctx())).status).toBe(401);
  expect((await GET(req('?team='+team,{cookie:session(),headers:{origin:'https://other.test'}}),ctx())).status).toBe(403);
  expect((await GET(req('?team='+team+'&team=other',{cookie:session()}),ctx())).status).toBe(400);
  expect((await POST(req('/'+name+'/actions?team='+team,{method:'POST',cookie:session(2),headers:{'content-type':'application/json'},body:'{}'}),ctx(name,'actions'))).status).toBe(403);
  expect(fetchMock).not.toHaveBeenCalled();
 });
 it('forwards exact Team and own token, drops client controller override and projects metadata',async()=>{
  fetchMock.mockResolvedValueOnce(Response.json({team,scope:'team',permissions,releases:[{...release,apiKey:'secret-field'}]}));
  const response=await GET(req('?team='+team+'&controllerUrl=https://invalid.test',{cookie:session(2,'l2-fixture'),headers:{authorization:'Bearer forged'}}),ctx());
  expect(response.status).toBe(200);
  expect(fetchMock.mock.calls[0][0]).toBe('http://controller.test/api/v1/skill-releases?team='+team);
  expect(new Headers(fetchMock.mock.calls[0][1].headers).get('authorization')).toBe('Bearer l2-fixture');
  expect(await response.text()).not.toContain('secret-field');
 });
 it('supports a single multipart draft for scoped L2 and never retries lost receipt',async()=>{
  fetchMock.mockRejectedValueOnce(new Error('lost response'));
  const body='--test-boundary\r\nContent-Disposition: form-data; name="revision"\r\n\r\n\r\n--test-boundary--\r\n';
  const response=await POST(req('?team='+team,{method:'POST',cookie:session(2,'l2-fixture'),headers:{'content-type':'multipart/form-data; boundary=test-boundary'},body}),ctx());
  expect(response.status).toBe(502);expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(new Headers(fetchMock.mock.calls[0][1].headers).get('content-type')).toContain('boundary=test-boundary');
  expect(new TextDecoder().decode(fetchMock.mock.calls[0][1].body)).toBe(body);
 });
 it('bounds upload before sending and only forwards reviewed action fields',async()=>{
  expect((await POST(req('?team='+team,{method:'POST',cookie:session(),headers:{'content-type':'multipart/form-data; boundary=x','content-length':String(9*1024*1024)},body:'x'}),ctx())).status).toBe(413);
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValueOnce(Response.json({release}));
  const res=await POST(req('/'+name+'/actions?team='+team,{method:'POST',cookie:session(),headers:{'content-type':'application/json'},body:JSON.stringify({action:'publish',versionId:version,revision,unknown:'secret'})}),ctx(name,'actions'));
  expect(res.status).toBe(200);expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({action:'publish',versionId:version,revision});
 });
 it('only returns ZIP with correct normalized digest, revision, and authorized trace receipt',async()=>{
  const path='/'+name+'/versions/'+version+'/download?team='+team+'&revision='+revision;
  fetchMock.mockResolvedValueOnce(new Response('zip-bytes',{headers:{'content-type':'application/zip','X-AgentTeams-Skill-Digest':version,'X-AgentTeams-Trace-ID':'c'.repeat(32),'X-Secret':'bad'}}));
  let result=await GET(req(path,{cookie:session(2)}),ctx(name,'versions',version,'download'));
  expect(result.status).toBe(200);expect(await result.text()).toBe('zip-bytes');
  expect(result.headers.get('x-agentteams-skill-digest')).toBe(version);expect(result.headers.get('x-agentteams-trace-id')).toBe('c'.repeat(32));expect(result.headers.has('x-secret')).toBe(false);
  fetchMock.mockResolvedValueOnce(new Response('bad-package',{headers:{'content-type':'application/zip','X-AgentTeams-Skill-Digest':'d'.repeat(64)}}));
  result=await GET(req(path,{cookie:session(2)}),ctx(name,'versions',version,'download'));
  expect(result.status).toBe(502);expect(await result.text()).not.toContain('bad-package');
  expect((await GET(req('/'+name+'/versions/'+version+'/download?team='+team,{cookie:session()}),ctx(name,'versions',version,'download'))).status).toBe(400);
 });
 it('projects download authorization audit without arbitrary payload and unknown query',async()=>{
  fetchMock.mockResolvedValueOnce(Response.json({records:[{traceId:'c'.repeat(32),team,name,versionId:version,revision,actor:'bob',role:'admin',authorizedAt:dt,status:'authorized',secret:'do-not-expose'}]}));
  const result=await GET(req('/'+name+'/downloads?team='+team+'&limit=20&cursor=abc.123&secret=bad',{cookie:session(2)}),ctx(name,'downloads'));
  expect(result.status).toBe(200);expect(await result.text()).not.toContain('do-not-expose');
  expect(fetchMock.mock.calls[0][0]).toContain('?team='+team+'&limit=20&cursor=abc.123');
  expect(fetchMock.mock.calls[0][0]).not.toContain('secret');
 });
});
