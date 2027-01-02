import '@testing-library/jest-dom/vitest';
import { act,cleanup,fireEvent,render,screen,within } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { beforeEach,afterEach,expect,it,vi } from 'vitest';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { agentteamsApi } from '@/lib/agentteams-api';
import type { SkillRelease } from '@/lib/skill-release-api';
import { SkillReleaseGovernance } from './skill-release-governance';
const team='team-a',name='skill-one',r1='a'.repeat(32),r2='b'.repeat(32),r3='c'.repeat(32),v1='d'.repeat(64),v2='e'.repeat(64);
const time='2027-01-02T00:00:00Z';
const initial:SkillRelease={team,name,revision:r1,updatedAt:time,versions:[{id:v1,sha256:v1,createdAt:time,createdBy:'alice',files:1,bytes:100,scanStatus:'pass'}],events:[{id:'event1',action:'draft',actor:'alice',role:'human',versionId:v1,at:time,revision:r1}]};
let record:SkillRelease;
let allowed={draft:true,publish:true,withdraw:true,download:true};
let calls:{path:string;method:string;team:string|null;body?:unknown}[];
let lose=false,denyList=false,denyDetail=false,stale=false,scanBlocked=false;
function fixture(){
 vi.spyOn(agentteamsApi,'listTeams').mockResolvedValue([{name:team,teamName:'Team A'}] as Awaited<ReturnType<typeof agentteamsApi.listTeams>>);
 vi.stubGlobal('fetch',vi.fn(async(input:string,init:RequestInit={})=>{
  const url=new URL(input,'http://dashboard.test');const path=url.pathname.replace(/\/$/,'');const method=init.method??'GET';
  const body=init.body instanceof FormData?init.body:typeof init.body==='string'?JSON.parse(init.body):undefined;
  calls.push({path,method,team:url.searchParams.get('team'),body});
  if(url.searchParams.get('team')!==team)return Response.json({error:'scope'},{status:404});
  if(path.endsWith('/skill-releases')&&method==='GET'){
    if(denyList)return Response.json({error:'denied'},{status:403});
    return Response.json({team,scope:'team',releases:[record],permissions:allowed});
  }
  if(path.endsWith('/downloads'))return Response.json({records:[]});
  if(path.endsWith('/'+name)&&method==='GET'){
    if(denyDetail)return Response.json({error:'denied'},{status:403});
    return Response.json({release:record,permissions:allowed});
  }
  if(path.endsWith('/skill-releases')&&method==='POST'){
    const f=body as FormData;
    record={...record,revision:r2,versions:[...record.versions,{id:v2,sha256:v2,createdAt:time,createdBy:'reviewer',files:2,bytes:100,scanStatus:'pending'}],events:[...record.events,{id:'event2',action:'draft',actor:'reviewer',role:'admin',versionId:v2,at:time,revision:r2}]};
    expect(f.get('revision')).toBe(r1);
    return Response.json({release:record},{status:201});
  }
  if(path.endsWith('/actions')){
    const action=body as {action:'publish'|'withdraw';versionId:string;revision:string};
    if(scanBlocked)return Response.json({error:'scan block'},{status:422});
    if(stale||action.revision!==record.revision)return Response.json({error:'conflict'},{status:409});
    if(action.action==='publish'){
     record={...record,revision:r2,activeVersionId:action.versionId,versions:record.versions.map(v=>v.id===v1?{...v,approvedAt:time,approvedBy:'reviewer'}:v),events:[...record.events,{id:'event2',action:'publish',actor:'reviewer',role:'admin',versionId:v1,at:time,revision:r2}]};
    }else{
     const {activeVersionId:_,...without}=record;
     record={...without,revision:r3,events:[...record.events,{id:'event3',action:'withdraw',actor:'reviewer',role:'admin',versionId:v1,at:time,revision:r3}]};
    }
    if(lose)throw new TypeError('lost response');
    return Response.json({release:record});
  }
  return new Response(null,{status:404});
 }));
}
function show(){
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 return {client,...render(<QueryClientProvider client={client}><SkillReleaseGovernance identity="fixture"/></QueryClientProvider>)};
}
async function details(){
 fireEvent.click(await screen.findByRole('button',{name:'查看技能版本 '+name}));
 const dialog=await screen.findByRole('dialog',{name:'技能版本详情 · '+name});
 await within(dialog).findByRole('region',{name:'不可变版本历史'});
 return dialog;
}
beforeEach(()=>{
 record=structuredClone(initial);allowed={draft:true,publish:true,withdraw:true,download:true};calls=[];lose=false;denyList=false;denyDetail=false;stale=false;scanBlocked=false;
 useAgentTeamsStore.setState({sessionUser:'reviewer',userLevel:3,sessionMode:'matrix',enterpriseEnabled:true});
 window.history.replaceState({},'','#console/resources/skills?tab=governance');
 fixture();
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();window.history.replaceState({},'','#');});

it('shows server Team scope and permission indicators, publishes then withdraws only after independent readback',async()=>{
 show();
 expect(await screen.findByText('Team：'+team)).toBeVisible();
 const dialog=await details();
 fireEvent.click(within(dialog).getByRole('button',{name:'审核发布'}));
 const confirm=await screen.findByRole('dialog',{name:'确认审核发布'});
 fireEvent.click(within(confirm).getByRole('button',{name:'确认发布'}));
 expect(await within(dialog).findByText(/服务端已发布，独立读回一致/)).toBeVisible();
 expect(calls.find(c=>c.method==='POST')?.body).toMatchObject({action:'publish',versionId:v1,revision:r1});
 expect(await within(dialog).findByRole('button',{name:'下载当前版本'})).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button',{name:'撤销当前发布'}));
 const withdraw=await screen.findByRole('dialog',{name:'撤销当前发布'});
 fireEvent.click(within(withdraw).getByRole('button',{name:'确认撤销'}));
 expect(await within(dialog).findByText(/已撤销当前发布，独立读回一致/)).toBeVisible();
 expect(within(dialog).queryByRole('button',{name:'下载当前版本'})).toBeNull();
 expect(calls.filter(c=>c.method==='POST')).toHaveLength(2);
 expect(calls.filter(c=>c.path.endsWith('/'+name)&&c.method==='GET').length).toBeGreaterThanOrEqual(3);
});
it('captures revision for a new ZIP draft, displays pending scan and never treats draft as installed',async()=>{
 show();const dialog=await details();
 fireEvent.click(within(dialog).getByRole('button',{name:'新增版本草稿'}));
 const modal=await screen.findByRole('dialog',{name:'为 '+name+' 起草新版本'});
 fireEvent.change(within(modal).getByLabelText('现有技能 ZIP'),{target:{files:[new File(['zip'],'skill.zip',{type:'application/zip'})]}});
 fireEvent.click(within(modal).getByRole('button',{name:'提交版本草稿'}));
 expect(await within(dialog).findByText(/草稿版本记录与独立读回一致/)).toBeVisible();
 expect(within(dialog).getByText('待扫描')).toBeVisible();
 expect(calls.filter(c=>c.method==='POST')).toHaveLength(1);
});
it('different role sees only real returned permissions, not assumed administrator publishing',async()=>{
 allowed={draft:true,publish:false,withdraw:false,download:true};useAgentTeamsStore.setState({userLevel:2,sessionUser:'alice'});
 show();const dialog=await details();
 expect(within(dialog).getByRole('button',{name:'新增版本草稿'})).toBeVisible();
 expect(within(dialog).queryByRole('button',{name:'审核发布'})).toBeNull();
 expect(within(dialog).queryByRole('button',{name:'撤销当前发布'})).toBeNull();
});
it('administrator cannot select own draft approval and unauthorized deep link never queries another Team',async()=>{
 useAgentTeamsStore.setState({sessionUser:'alice'});
 const root=show();const dialog=await details();
 expect(within(dialog).getByRole('button',{name:'审核发布'})).toBeDisabled();
 root.unmount();
 window.history.replaceState({},'','#console/resources/skills?tab=governance&team=other-team&release=skill-one');
 calls=[];show();
 expect(await screen.findByText(/不在可访问范围/)).toBeVisible();
 expect(calls.some(c=>c.team==='other-team')).toBe(false);
});
it('keeps permission rejection truthful and restores a valid deep-linked release',async()=>{
 denyDetail=true;
 window.history.replaceState({},'','#console/resources/skills?tab=governance&team='+team+'&release='+name);
 show();const dialog=await screen.findByRole('dialog',{name:'技能版本详情 · '+name});
 expect(await within(dialog).findByText(/已隐藏该团队受保护信息/)).toBeVisible();
 expect(within(dialog).queryByRole('button',{name:'审核发布'})).toBeNull();
});
it('rejects concurrent change without silently adopting the new revision or repeating a write',async()=>{
 const {client}=show();const dialog=await details();
 fireEvent.click(within(dialog).getByRole('button',{name:'审核发布'}));
 const confirm=await screen.findByRole('dialog',{name:'确认审核发布'});
 record={...record,revision:r2};
 await act(async()=>{await client.invalidateQueries({queryKey:['skill-release-governance']});});
 expect(await within(confirm).findByText(/修订已改变/)).toBeVisible();
 expect(within(confirm).getByRole('button',{name:'确认发布'})).toBeDisabled();
 expect(calls.filter(c=>c.method==='POST')).toHaveLength(0);
});
it('lost response only reads back original version state and cannot automatically resubmit',async()=>{
 lose=true;show();const dialog=await details();
 fireEvent.click(within(dialog).getByRole('button',{name:'审核发布'}));
 const confirm=await screen.findByRole('dialog',{name:'确认审核发布'});
 fireEvent.click(within(confirm).getByRole('button',{name:'确认发布'}));
 expect(await within(confirm).findByText(/不能断言本次操作因果/)).toBeVisible();
 expect(within(confirm).getByRole('button',{name:'确认发布'})).toBeDisabled();
 expect(calls.filter(c=>c.method==='POST')).toHaveLength(1);
 expect(record.activeVersionId).toBe(v1);
});

it('pending scan is an eligible review request, but a real scanner block preserves the draft and prevents repeat',async()=>{
 record.versions[0].scanStatus='pending';scanBlocked=true;
 show();const dialog=await details();
 expect(within(dialog).getByText('待扫描')).toBeVisible();
 expect(within(dialog).getByRole('button',{name:'审核发布'})).toBeEnabled();
 fireEvent.click(within(dialog).getByRole('button',{name:'审核发布'}));
 const confirm=await screen.findByRole('dialog',{name:'确认审核发布'});
 expect(within(confirm).getByText(/执行真实扫描/)).toBeVisible();
 fireEvent.click(within(confirm).getByRole('button',{name:'确认发布'}));
 expect(await within(confirm).findByText(/扫描或发布校验未通过/)).toBeVisible();
 expect(within(confirm).getByRole('button',{name:'确认发布'})).toBeDisabled();
 expect(record.activeVersionId).toBeUndefined();
 expect(calls.filter(c=>c.method==='POST')).toHaveLength(1);
});
