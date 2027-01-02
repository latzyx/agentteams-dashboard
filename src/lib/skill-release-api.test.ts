// @vitest-environment node
import { afterEach,expect,it,vi } from 'vitest';
import { skillReleaseApi } from './skill-release-api';
const team='team-a',name='skill-one',revision='a'.repeat(32),version='b'.repeat(64);
const dt='2027-01-02T00:00:00Z';
const release={team,name,revision,activeVersionId:version,updatedAt:dt,versions:[{id:version,sha256:version,createdAt:dt,createdBy:'alice',files:1,bytes:10,scanStatus:'pass',approvedBy:'bob',approvedAt:dt}],events:[]};
const permissions={draft:true,publish:false,withdraw:false,download:true};
afterEach(()=>vi.unstubAllGlobals());
it('rejects cross-team or malformed version before rendering',async()=>{
 for(const value of [{...release,team:'wrong'},{...release,activeVersionId:'x'},{...release,versions:[{...release.versions[0],sha256:'c'.repeat(64)}]},{...release,versions:[{...release.versions[0],approvedBy:'alice'}]}]){
   vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({release:value,permissions})));
   await expect(skillReleaseApi.detail(team,name)).rejects.toThrow();
 }
});
it('does not compare canonical content digest with ZIP bytes; rejects only mismatched server receipt',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('not-same-digest-zip',{headers:{'content-type':'application/zip','X-AgentTeams-Skill-Digest':version,'X-AgentTeams-Trace-ID':'c'.repeat(32)}})));
 const result=await skillReleaseApi.download(team,name,version,revision);
 expect(await result.blob.text()).toBe('not-same-digest-zip');expect(result.digest).toBe(version);expect(result.traceId).toBe('c'.repeat(32));
 vi.stubGlobal('fetch',vi.fn().mockResolvedValueOnce(new Response('bytes',{headers:{'content-type':'application/zip','X-AgentTeams-Skill-Digest':'d'.repeat(64)}})));
 await expect(skillReleaseApi.download(team,name,version,revision)).rejects.toThrow('摘要');
});
it('never retries a lost publish response',async()=>{
 const mock=vi.fn().mockRejectedValue(new Error('lost'));
 vi.stubGlobal('fetch',mock);
 await expect(skillReleaseApi.action(team,name,'publish',version,revision)).rejects.toThrow();
 expect(mock).toHaveBeenCalledTimes(1);
});
