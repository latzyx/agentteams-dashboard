'use client';

import { useEffect,useLayoutEffect,useRef,useState } from 'react';
import { useQuery,useQueryClient,onlineManager } from '@tanstack/react-query';
import { AlertCircle,Download,ShieldCheck,Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Sheet,SheetContent,SheetDescription,SheetHeader,SheetTitle } from '@/components/ui/sheet';
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle,DialogFooter } from '@/components/ui/dialog';
import { Table,TableBody,TableCell,TableHead,TableHeader,TableRow } from '@/components/ui/table';
import { CopyButton } from '@/components/dashboard/copy-button';
import { SectionHeader } from '@/components/dashboard/section-header';
import { SectionEmptyState } from '@/components/dashboard/section-empty-state';
import { ApiError } from '@/lib/api-error';
import { agentteamsApi } from '@/lib/agentteams-api';
import { currentHashParams,hashForSection } from '@/lib/nav-hash';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { skillReleaseApi, releaseErrorText,releaseNamePattern,releaseTeamPattern,releaseUploadLimit,type SkillRelease,type SkillReleaseVersion,type ReleaseAction } from '@/lib/skill-release-api';

const denied=(error:unknown)=>error instanceof ApiError&&[401,403].includes(error.status);
const knownRejected=(error:unknown)=>error instanceof ApiError&&[400,401,403,404,405,409,412,413,422].includes(error.status);
const date=(value?:string)=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'未记录';
const size=(bytes:number)=>bytes>=1024*1024?(bytes/(1024*1024)).toFixed(2)+' MiB':(bytes/1024).toFixed(1)+' KiB';
const eventLabels={draft:'创建草稿',publish:'审核发布',withdraw:'撤销当前发布'};
type Selection={team:string;name:string};
type DraftSnapshot={name?:string;revision:string};
type ActionSnapshot={name:string;revision:string;versionId:string;action:ReleaseAction};
type Result={warning?:boolean;message:string;version?:string;traceId?:string};
const cacheScope=(identity:string)=>['skill-release-governance',identity] as const;
function readSelection():Selection {
  const params=currentHashParams();
  const team=params?.get('team')??'',name=params?.get('release')??'';
  return {team:releaseTeamPattern.test(team)?team:'',name:releaseNamePattern.test(name)?name:''};
}
function writeSelection(team:string,name=''){
  if(typeof window==='undefined'||window.location.hash.replace(/^#/,'').split('?')[0]!==hashForSection('skills'))return;
  const params=new URLSearchParams({tab:'governance',...(team?{team}:{}),...(name?{release:name}:{})});
  window.history.replaceState(window.history.state,'','#'+hashForSection('skills')+'?'+params);
}
function Scan({value}:{value:SkillReleaseVersion['scanStatus']}){
  return <Badge variant="outline" className={value==='pass'?'text-status-done border-status-done/40':'text-status-waiting border-status-waiting/40'}>{value==='pass'?'扫描通过':value==='warn'?'扫描有警告':'待扫描'}</Badge>;
}
function VersionState({release,version}:{release:SkillRelease;version:SkillReleaseVersion}){
  return <Badge variant="outline" className={release.activeVersionId===version.id?'text-status-done border-status-done/40':''}>{release.activeVersionId===version.id?'当前已发布':version.approvedAt?'曾发布 / 非当前':'草稿'}</Badge>;
}
function ErrorNote({error}:{error:unknown}){
  return <div role="alert" className="flex gap-2 rounded-md border border-destructive/30 p-3 text-xs text-destructive"><AlertCircle className="size-4 shrink-0"/><span>{denied(error)?'当前身份没有该团队读取权限，已隐藏该团队受保护信息。':releaseErrorText(error)+' 未确认服务端状态，已暂停写入。'}</span></div>;
}
export function SkillReleaseGovernance({identity}:{identity:string}){
  const [selection,setSelection]=useState<Selection>(readSelection);
  const teams=useQuery({queryKey:[...cacheScope(identity),'teams'],queryFn:agentteamsApi.listTeams,retry:false,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:'always'});
  const choices=denied(teams.error)?[]:(teams.data??[]).filter(t=>releaseTeamPattern.test(t.name));
  const effective=choices.find(t=>t.name===selection.team)?.name??(!selection.team?choices[0]?.name:undefined)??'';
  const [attemptedTeam,setAttemptedTeam]=useState('');
  useEffect(()=>{
    const update=()=>{setSelection(readSelection());setAttemptedTeam('');};
    window.addEventListener('hashchange',update);return()=>window.removeEventListener('hashchange',update);
  },[]);
  const choose=(team:string)=>{
    setAttemptedTeam(team);setSelection({team,name:''});writeSelection(team);
  };
  return <div className="space-y-4 min-w-0">
    <div className="flex flex-wrap items-start gap-2 rounded-md border bg-muted/20 p-3 text-xs leading-5">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary"/>
      <span>数字员工技能发布治理以真实 Team CR 为授权范围。团队成员起草、平台管理员双人审核发布；Leader 按授权下载。此处是不可变版本的控制面，不是假装部门层级，也不代表 Worker 已安装或正在执行。</span>
    </div>
    <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
      <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground sm:max-w-sm">实际 Team 授权范围
        <NativeSelect value={effective} disabled={teams.isFetching||teams.isError} onChange={event=>choose(event.target.value)} className="w-full">
          <option value="">请选择可访问 Team</option>
          {choices.map(t=><option key={t.name} value={t.name}>{t.teamName||t.name} · {t.name}</option>)}
        </NativeSelect>
      </label>
      <Button size="sm" variant="outline" disabled={teams.isFetching} onClick={()=>{void teams.refetch();}}>刷新团队范围</Button>
      {teams.isPending&&<p role="status" className="w-full text-xs text-muted-foreground">读取实际 Team 权限…</p>}
      {teams.isError&&<ErrorNote error={teams.error}/>}
      {selection.team&&!effective&&!teams.isPending&&!teams.isError&&<p role="alert" className="w-full text-xs text-status-waiting">当前深链 Team 不在可访问范围，请明确选择其他已授权 Team。</p>}
      {!effective&&!selection.team&&!teams.isPending&&!teams.isError&&<p role="status" className="w-full text-xs text-muted-foreground">当前身份没有可查询的 Team；不能视为全集团技能目录为空。</p>}
    </div>
    {effective&&teams.isSuccess&&!teams.isError&&<TeamReleaseWorkspace key={identity+':'+effective+':'+attemptedTeam+':'+selection.name} identity={identity} team={effective} initialName={selection.team===effective?selection.name:''}/>}
  </div>;
}

function TeamReleaseWorkspace({identity,team,initialName}:{identity:string;team:string;initialName:string}){
  const client=useQueryClient(),username=useAgentTeamsStore(s=>s.sessionUser);
  const listKey=[...cacheScope(identity),'list',team];
  const [selected,setSelected]=useState(initialName);
  const [search,setSearch]=useState('');
  const [draft,setDraft]=useState<DraftSnapshot>();
  const [action,setAction]=useState<ActionSnapshot>();
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [result,setResult]=useState<Result>();
  const lock=useRef(false),mounted=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const list=useQuery({queryKey:listKey,queryFn:({signal})=>skillReleaseApi.list(team,signal),retry:false,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:'always'});
  const detailKey=[...cacheScope(identity),'detail',team,selected];
  const detail=useQuery({queryKey:detailKey,queryFn:({signal})=>skillReleaseApi.detail(team,selected,signal),enabled:!!selected,retry:false,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:'always'});
  const listDenied=denied(list.error),detailDenied=denied(detail.error);
  const catalog=listDenied?undefined:list.data;
  const detailData=listDenied||detailDenied?undefined:detail.data;
  const release=detailData?.release;
  const ready=list.isSuccess&&!list.isError&&!list.isFetching&&!list.isPaused&&!busy;
  const detailReady=ready&&detail.isSuccess&&!detail.isError&&!detail.isFetching&&!detail.isPaused;
  const permissions=catalog?.permissions;
  const detailPermissions=detailData?.permissions;
  const choose=(name:string)=>{setSelected(name);setResult(undefined);setUncertain(false);writeSelection(team,name);};
  const refresh=async()=>{
    await client.invalidateQueries({queryKey:cacheScope(identity)});
    if(mounted.current)setUncertain(false);
  };
  const wakeResult=(value:Result)=>{if(mounted.current)setResult(value);};
  const begin=()=>{
    if(lock.current||!onlineManager.isOnline())return false;
    lock.current=true;setBusy(true);setResult(undefined);return true;
  };
  const stop=()=>{lock.current=false;if(mounted.current)setBusy(false);};
  async function readback(name:string,expected:SkillRelease) {
    const current=await skillReleaseApi.detail(team,name);
    client.setQueryData([...cacheScope(identity),'detail',team,name],current);
    await client.invalidateQueries({queryKey:listKey});
    if(current.release.revision!==expected.revision||current.release.activeVersionId!==expected.activeVersionId||
      current.release.versions.length!==expected.versions.length||expected.versions.some(v=>!current.release.versions.some(actual=>actual.id===v.id)))
      throw new Error('版本回读发生变化');
    return current.release;
  }
  const submitDraft=async(file:File)=>{
    const snapshot=draft;
    if(!snapshot||!ready||!permissions?.draft||uncertain||!begin())return;
    if(snapshot.name&&(!release||release.name!==snapshot.name||release.revision!==snapshot.revision||!detailReady||!detailPermissions?.draft)){
      wakeResult({warning:true,message:'已读取的版本修订发生变化，请关闭并重新打开。'});stop();return;
    }
    let acknowledged:SkillRelease|undefined;
    try {
      acknowledged=(await skillReleaseApi.draft(team,file,snapshot.revision,snapshot.name)).release;
      const expected=acknowledged;
      const current=await readback(expected.name,expected);
      wakeResult({message:'服务端草稿版本记录与独立读回一致；未发布，也未安装到 Worker。',version:current.revision});
      if(mounted.current){setDraft(undefined);setSelected(current.name);writeSelection(team,current.name);}
    }catch(error){
      await client.invalidateQueries({queryKey:listKey});
      if(mounted.current){
        setUncertain(true);
        wakeResult({warning:true,message:knownRejected(error)&&!acknowledged?releaseErrorText(error):
          '草稿提交或独立读回未确认。请查阅该 Team 目录与审计记录；不会自动重发或声称已创建。'});
      }
    }finally{stop();}
  };
  const submitAction=async()=>{
    const snapshot=action;
    if(!snapshot||!detailReady||!release||release.name!==snapshot.name||release.revision!==snapshot.revision||uncertain||
      (snapshot.action==='publish'?!detailPermissions?.publish:!detailPermissions?.withdraw)||!begin())return;
    let acknowledged:SkillRelease|undefined;
    try{
      acknowledged=(await skillReleaseApi.action(team,snapshot.name,snapshot.action,snapshot.versionId,snapshot.revision)).release;
      const desired=snapshot.action==='publish'?snapshot.versionId:undefined;
      if(acknowledged.activeVersionId!==desired||acknowledged.revision===snapshot.revision)throw new Error('发布回执与请求状态不一致');
      await readback(snapshot.name,acknowledged);
      wakeResult({message:snapshot.action==='publish'?'服务端已发布，独立读回一致；仅开放受控下载，未安装到 Worker。':'已撤销当前发布，独立读回一致；已下载或既有 Worker 副本不会被追回。',version:acknowledged.revision});
      if(mounted.current)setAction(undefined);
    }catch(error){
      await client.invalidateQueries({queryKey:listKey});
      try {const current=await skillReleaseApi.detail(team,snapshot.name);client.setQueryData([...cacheScope(identity),'detail',team,snapshot.name],current);}catch{/* Preserve uncertainty. */}
      if(mounted.current){setUncertain(true);wakeResult({warning:true,message:knownRejected(error)&&!acknowledged?releaseErrorText(error):'发布/撤销回执未确认或独立读回发生变化。已重新查询原版本，不能断言本次操作因果，不会自动重发。'});}
    }finally{stop();}
  };
  const download=async(version:SkillReleaseVersion)=>{
    if(!detailReady||!detailPermissions?.download||!release||release.activeVersionId!==version.id||uncertain||!begin())return;
    const snapshot={name:release.name,revision:release.revision,version:version.id};
    try{
      const file=await skillReleaseApi.download(team,snapshot.name,snapshot.version,snapshot.revision);
      if(!mounted.current)return;
      const url=URL.createObjectURL(file.blob);
      try{const a=document.createElement('a');a.href=url;a.download=snapshot.name+'-'+snapshot.version.slice(0,12)+'.zip';a.click();}
      finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      wakeResult({message:'服务端已允许下载当前版本并返回匹配的规范化内容摘要；此操作不是安装到 Worker。',version:file.digest,traceId:file.traceId});
      await client.invalidateQueries({queryKey:[...cacheScope(identity),'downloads',team,snapshot.name]});
    }catch(error){wakeResult({warning:true,message:releaseErrorText(error)});await client.invalidateQueries({queryKey:cacheScope(identity)});}finally{stop();}
  };
  const listRows=catalog?.releases.filter(item=>!search.trim()||item.name.toLowerCase().includes(search.trim().toLowerCase()))??[];
  const permissionSummary=permissions&&[
    [permissions.draft,'起草'],[permissions.publish,'发布审核'],[permissions.withdraw,'撤销'],[permissions.download,'当前版本下载'],
  ] as const;
  const snapshotChanged=!!action&&(!release||release.revision!==action.revision);
  const draftChanged=!!draft?.name&&(!release||release.revision!==draft.revision);
  return <div className="space-y-4 min-w-0">
    <SectionHeader title="团队技能版本治理" onRefresh={()=>{void refresh();}} isRefreshing={list.isFetching||detail.isFetching}
      description="每个团队最多32个受控技能，每技能最多32个不可变版本与128条操作事件。权限由 Controller 本次返回，不从部门名称或用户级别推断。"/>
    {list.isPending&&<p role="status" className="text-xs text-muted-foreground">读取该 Team 发布目录…</p>}
    {list.isError&&<ErrorNote error={list.error}/>}
    {list.isPaused&&<p role="status" className="text-xs text-status-waiting">连接不可用，目录为上次读取。</p>}
    {catalog&&<div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3 text-xs">
      <Badge variant="outline">Team：{team}</Badge>
      {permissionSummary?.map(([allowed,label])=><Badge key={label} variant="outline" className={allowed?'text-status-done':'text-muted-foreground'}>{label}：{allowed?'允许':'禁止'}</Badge>)}
      <span className="ml-auto text-muted-foreground">该团队 {catalog.releases.length} 个受控技能</span>
    </div>}
    {result&&<div role={result.warning?'alert':'status'} className={'space-y-1 rounded-md border p-3 text-xs '+(result.warning?'text-status-waiting':'text-status-done')}>
      <p>{result.message}</p>{result.version&&<p className="break-all">修订 / 内容摘要：<code>{result.version}</code><CopyButton text={result.version} label="复制修订或摘要"/></p>}
      {result.traceId&&<p className="break-all">下载授权 Trace ID：<code>{result.traceId}</code><CopyButton text={result.traceId} label="复制下载 Trace ID"/></p>}
    </div>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Input aria-label="搜索团队技能" placeholder="搜索受控技能名称" value={search} onChange={e=>setSearch(e.target.value)} className="h-9 w-64 max-w-full"/>
      {permissions?.draft&&<Button size="sm" disabled={!ready||uncertain} onClick={()=>setDraft({revision:''})}><Upload className="size-3.5"/>起草新技能</Button>}
    </div>
    {catalog&&!list.isError&&listRows.length===0&&<SectionEmptyState title="当前 Team 暂无匹配的受控技能版本。"/>}
    {catalog&&listRows.length>0&&<div role="region" aria-label="团队技能发布列表（可横向滚动）" tabIndex={0} className="max-w-full overflow-x-auto rounded-md border">
      <Table className="min-w-[680px] table-fixed text-xs">
        <TableHeader><TableRow className="bg-muted/30"><TableHead className="w-[22%]">技能名称</TableHead><TableHead className="w-[24%]">当前发布内容摘要</TableHead><TableHead className="text-center">版本数</TableHead><TableHead>更新时间</TableHead><TableHead className="w-[14%] text-center">操作</TableHead></TableRow></TableHeader>
        <TableBody>{listRows.map(item=><TableRow key={item.name}><TableCell className="break-all font-medium">{item.name}</TableCell>
          <TableCell>{item.activeVersionId?<><Badge variant="outline" className="text-status-done">已发布</Badge><code className="block truncate" title={item.activeVersionId}>{item.activeVersionId}</code></>:<Badge variant="outline">无当前发布</Badge>}</TableCell>
          <TableCell className="text-center">{item.versions.length}</TableCell><TableCell className="whitespace-nowrap">{date(item.updatedAt)}</TableCell>
          <TableCell className="text-center"><Button size="sm" variant="ghost" disabled={!ready} onClick={()=>choose(item.name)} aria-label={'查看技能版本 '+item.name}>详情</Button></TableCell></TableRow>)}</TableBody>
      </Table>
    </div>}
    <Sheet open={!!selected&&!listDenied} onOpenChange={open=>{if(!open&&!busy){setSelected('');writeSelection(team);}}}>
      <SheetContent className="overflow-y-auto sm:max-w-2xl">
        <SheetHeader><SheetTitle>技能版本详情 · {selected}</SheetTitle><SheetDescription>实际 Team {team} 的不可变版本、有效发布及服务端操作事件。发布仅开放受控下载。</SheetDescription></SheetHeader>
        <div className="space-y-4 px-4 pb-4">
          {detail.isPending&&<p role="status" className="text-xs text-muted-foreground">读取服务端技能版本…</p>}
          {detail.isError&&<ErrorNote error={detail.error}/>}
          {detail.isPaused&&<p className="text-xs text-status-waiting">连接不可用，详情为上次读取。</p>}
          {result&&<p role={result.warning?'alert':'status'} className="rounded-md border p-3 text-xs">{result.message}</p>}
          {release&&<>
            <section aria-label="当前发布和权限" className="space-y-2 rounded-md border p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">Team {release.team}</Badge><Badge variant="outline" className={release.activeVersionId?'text-status-done':''}>{release.activeVersionId?'有当前发布':'无当前发布'}</Badge></div>
              <div className="break-all text-muted-foreground">修订 <code>{release.revision}</code><CopyButton text={release.revision} label="复制当前修订"/></div>
              {release.activeVersionId&&<div className="break-all">当前规范化内容摘要 <code>{release.activeVersionId}</code><CopyButton text={release.activeVersionId} label="复制当前发布摘要"/></div>}
              <p>起草者不得审核发布自己的版本；管理员审核时由 Controller 重新执行真实扫描，未通过则不发布。已下载的副本不自动回收。</p>
              {detailPermissions?.draft&&<Button size="sm" variant="outline" disabled={!detailReady||uncertain} onClick={()=>setDraft({name:release.name,revision:release.revision})}>新增版本草稿</Button>}
            </section>
            <section aria-label="不可变版本历史" className="space-y-2"><h3 className="text-sm font-semibold">不可变版本历史</h3>
              {release.versions.map(version=><div key={version.id} className="space-y-2 rounded-md border p-3 text-xs">
                <div className="flex flex-wrap gap-2"><VersionState release={release} version={version}/><Scan value={version.scanStatus}/><span className="text-muted-foreground">{version.files} 个文件 · {size(version.bytes)}</span></div>
                <div className="flex gap-1"><code className="min-w-0 break-all">{version.sha256}</code><CopyButton text={version.sha256} label={'复制版本摘要 '+version.id}/></div>
                <div className="text-muted-foreground">起草：{version.createdBy} · {date(version.createdAt)}{version.approvedBy&&<span className="block">审核：{version.approvedBy} · {date(version.approvedAt)}</span>}</div>
                <div className="flex flex-wrap gap-2">
                  {detailPermissions?.publish&&release.activeVersionId!==version.id&&<Button size="sm" variant="outline" disabled={!detailReady||uncertain||username===version.createdBy} onClick={()=>setAction({name:release.name,versionId:version.id,revision:release.revision,action:'publish'})}>审核发布</Button>}
                  {detailPermissions?.withdraw&&release.activeVersionId===version.id&&<Button size="sm" variant="outline" className="text-destructive" disabled={!detailReady||uncertain} onClick={()=>setAction({name:release.name,versionId:version.id,revision:release.revision,action:'withdraw'})}>撤销当前发布</Button>}
                  {detailPermissions?.download&&release.activeVersionId===version.id&&<Button size="sm" variant="outline" disabled={!detailReady||uncertain} onClick={()=>{void download(version);}}><Download className="size-3"/>下载当前版本</Button>}
                </div>
                {username===version.createdBy&&detailPermissions?.publish&&release.activeVersionId!==version.id&&<p className="text-xs text-status-waiting">本账号是该版本起草者，不能自行审核。</p>}
              </div>)}
            </section>
            {(detailPermissions?.draft||detailPermissions?.publish||detailPermissions?.withdraw)&&<DownloadReceipts key={release.name} identity={identity} team={team} name={release.name}/>}
            <section aria-label="发布操作事件" className="space-y-2"><h3 className="text-sm font-semibold">发布操作事件</h3>
              {!release.events.length&&<p className="text-xs text-muted-foreground">服务端暂无操作事件。</p>}
              {[...release.events].reverse().map(event=><div key={event.id} className="space-y-1 rounded-md border p-3 text-xs"><div className="flex flex-wrap gap-2"><Badge variant="outline">{eventLabels[event.action]}</Badge><span>{event.actor} / {event.role}</span><span className="text-muted-foreground">{date(event.at)}</span></div><div className="break-all"><span className="text-muted-foreground">事件 ID（非 Trace ID）：</span><code>{event.id}</code><CopyButton text={event.id} label="复制操作事件编号"/></div><div className="break-all text-muted-foreground">版本 {event.versionId}</div><div className="break-all text-muted-foreground">提交修订 {event.revision}</div></div>)}
            </section>
          </>}
        </div>
      </SheetContent>
    </Sheet>
    {draft&&<DraftDialog snapshot={draft} busy={busy} disabled={!ready||uncertain||draftChanged||!!draft.name&&!detailReady} close={()=>setDraft(undefined)} submit={submitDraft} notice={result?.warning?result.message:undefined}/>}
    {action&&<Dialog open onOpenChange={open=>{if(!open&&!busy)setAction(undefined);}}>
      <DialogContent>
        <DialogHeader><DialogTitle>{action.action==='publish'?'确认审核发布':'撤销当前发布'}</DialogTitle><DialogDescription>提交时使用原服务端修订，冲突不自动重试。</DialogDescription></DialogHeader>
        <div className="space-y-2 text-sm"><p>Team {team} · {action.name}</p><code className="block break-all text-xs">{action.versionId}</code><p className="text-xs text-muted-foreground">修订 {action.revision}</p>
          {action.action==='publish'?<p>起草者不能审核自己的版本；确认后由 Controller 执行真实扫描，通过或允许的警告才发布。发布仅开放该版本下载，不代表已经安装。</p>:<p>撤销后不允许新下载该版本；已经下载的文件、已分发或安装到 Worker 的旧副本不会被自动追回。</p>}
          {snapshotChanged&&<p role="alert" className="text-status-waiting">服务端修订已改变，请关闭后重新审核。</p>}
          {uncertain&&<p role="alert" className="text-status-waiting">上次回执未确认，请关闭并刷新，不可直接重试。</p>}
          {result?.warning&&<p role="alert" className="text-status-waiting">{result.message}</p>}
        </div>
        <DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setAction(undefined)}>取消</Button><Button disabled={busy||!detailReady||snapshotChanged||uncertain} onClick={()=>{void submitAction();}}>确认{action.action==='publish'?'发布':'撤销'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}
function DraftDialog({snapshot,busy,disabled,close,submit,notice}:{snapshot:DraftSnapshot;busy:boolean;disabled:boolean;close:()=>void;submit:(_file:File)=>Promise<void>;notice?:string}){
  const [file,setFile]=useState<File>();
  const invalid=!!file&&(!file.name.toLowerCase().endsWith('.zip')||file.size<=0||file.size>releaseUploadLimit);
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)close();}}>
    <DialogContent><DialogHeader><DialogTitle>{snapshot.name?'为 '+snapshot.name+' 起草新版本':'起草受控技能'}</DialogTitle><DialogDescription>只上传 ZIP 作为团队版本草稿，不自动发布或安装。服务端扫描与审核保留真实记录。</DialogDescription></DialogHeader>
      <div className="space-y-3 text-sm"><label className="grid gap-1">现有技能 ZIP<Input type="file" accept=".zip,application/zip" onChange={event=>setFile(event.target.files?.[0])}/></label>
        <p className="text-xs text-muted-foreground">压缩及解压内容均最多 8 MiB，最多256文件，目录深度最多6层。技能名称从服务端解析包内容；已存在同名受控技能需从其详情新增版本。</p>
        {snapshot.revision&&<p className="break-all text-xs text-muted-foreground">提交修订：{snapshot.revision}</p>}
        {invalid&&<p role="alert" className="text-destructive">请选择非空、最多8 MiB的 ZIP 文件。</p>}
        {notice&&<p role="alert" className="text-status-waiting">{notice}</p>}
        {disabled&&!busy&&<p role="alert" className="text-status-waiting">当前修订/权限待确认，请关闭并刷新审阅。</p>}
      </div><DialogFooter><Button variant="outline" disabled={busy} onClick={close}>取消</Button><Button disabled={busy||disabled||!file||invalid} onClick={()=>{if(file)void submit(file);}}>提交版本草稿</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function DownloadReceipts({identity,team,name}:{identity:string;team:string;name:string}) {
  const [cursors,setCursors]=useState<(string|undefined)[]>([undefined]);
  const cursor=cursors.at(-1);
  const query=useQuery({queryKey:[...cacheScope(identity),'downloads',team,name,cursor],queryFn:({signal})=>skillReleaseApi.downloads(team,name,cursor,signal),retry:false,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:'always'});
  const page=denied(query.error)?undefined:query.data;
  return <section aria-label="下载授权回执" className="space-y-2"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">下载授权回执</h3><Button size="sm" variant="ghost" disabled={query.isFetching} onClick={()=>{void query.refetch();}}>刷新</Button></div>
    <p className="text-xs text-muted-foreground">这是 Controller 持久记录的下载授权，不能证明浏览器已完成传输或 Worker 已安装。</p>
    {query.isError&&<ErrorNote error={query.error}/>}
    {query.isPending&&<p className="text-xs text-muted-foreground">正在读取授权回执…</p>}
    {page&&!query.isError&&!page.records.length&&!page.nextCursor&&<p className="text-xs text-muted-foreground">暂无已记录的下载授权回执。</p>}
    {page?.records.map(record=><div key={record.traceId} className="space-y-1 rounded-md border p-3 text-xs"><Badge variant="outline">已授权</Badge> <span>{record.actor} / {record.role}</span> <span className="text-muted-foreground">{date(record.authorizedAt)}</span><div className="break-all">Trace ID <code>{record.traceId}</code><CopyButton text={record.traceId} label="复制下载审计 Trace ID"/></div><div className="break-all text-muted-foreground">版本 {record.versionId}</div></div>)}
    {page&&<div className="flex justify-between gap-2 text-xs text-muted-foreground"><span>第 {cursors.length} 页</span><div className="flex gap-1"><Button size="sm" variant="outline" disabled={cursors.length===1||query.isFetching} onClick={()=>setCursors(c=>c.slice(0,-1))}>上一页</Button><Button size="sm" variant="outline" disabled={query.isFetching||query.isError||!page.nextCursor||page.nextCursor===cursor} onClick={()=>{if(page.nextCursor)setCursors(c=>[...c,page.nextCursor]);}}>下一页</Button></div></div>}
  </section>;
}
