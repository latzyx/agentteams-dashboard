'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { CopyButton } from '@/components/dashboard/copy-button';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { ApiError } from '@/lib/api-error';
import { soloDevApi, type SoloDeliveryEvidence, type SoloRequirement } from '@/lib/solo-dev-api';
import { formatTime, panel } from './solo-dev-ui';
import { projectLocalToolEvidence } from '@/lib/solo-dev-evidence-validation';
import { VerifiedProjectEvidence, validLocalEvidence } from './verified-project-evidence';
import { useCollaborationView } from './use-collaboration-view';
import { collaborationPilot } from './model-collaboration-panel';

const states = {draft:'证据准备中',awaiting_review:'待独立审核',approved:'证据审核通过',rejected:'审核驳回',blocked:'证据阻塞'} as const;
const digest = /^[a-f0-9]{64}$/;
const accessRevoked=(error:unknown)=>error instanceof ApiError && [401,403,404].includes(error.status);
function scopedEvidence(value:SoloRequirement, id:string, project:string){
  const d=value.delivery;
  if(value.id!==id)return false;
  if(!d||d.mode!=='local_verified_fixture')return true;
  return !!project&&(!d.publication?.ref||d.publication.ref===`refs/heads/solodev-candidates/${project}/${id}`)&&
    (d.publication?.status!=='published'||value.status==='done')&&(value.status!=='done'||d.publication?.status==='published');
}
function validEvidence(d: SoloDeliveryEvidence | undefined) {
  if (!d || !Object.hasOwn(states,d.state) || !['embedded_demo','external_unverified','local_verified_fixture'].includes(d.mode)) return false;
  if(d.resolution!==undefined&&(d.resolution!=='accept_verified_reference'||typeof d.resolutionReason!=='string'||d.resolutionReason.trim().length<12||d.resolutionReason.length>300||d.state!=='approved'||d.mode!=='local_verified_fixture')||(d.resolutionReason!==undefined&&!d.resolution))return false;
  const contributors=d.contributors??[];
  if (!Array.isArray(contributors) || contributors.length>256 || !contributors.every(c=>typeof c==='string'&&!!c)) return false;
  const files = d.files ?? [];
  const checks = d.checks ?? [];
  if (!Array.isArray(files) || !Array.isArray(checks) || files.length > 256 || checks.length > 256 ||
    !files.every(f => !!f && typeof f.path==='string' && f.path.length>0 && f.path.length<=1024 && digest.test(f.sha256)) ||
    new Set(files.map(f=>f.path)).size!==files.length ||
    !checks.every(c=>!!c && typeof c.name==='string' && c.name.length>0 && typeof c.ok==='boolean' &&
      (c.detail===undefined || typeof c.detail==='string'))) return false;
  if(d.mode==='local_verified_fixture'&&!validLocalEvidence(d))return false;
  if (d.state==='awaiting_review' || d.state==='approved' || d.state==='rejected')
    return (d.mode==='embedded_demo'||d.mode==='local_verified_fixture') && typeof d.revision==='string' && digest.test(d.revision) && typeof d.author==='string' && !!d.author &&
      (d.mode==='local_verified_fixture'||(files.length>0 && checks.length>0 && checks.every(c=>c.ok))) &&
      (d.state==='awaiting_review' || (!!d.reviewer && d.reviewer!==d.author && !contributors.includes(d.reviewer) && Number.isFinite(Date.parse(d.reviewedAt??''))));
  return true;
}

export function DeliveryReviewPanel({req, project,compact=false}:{req:SoloRequirement;project:string;compact?:boolean}) {
  const username=useAgentTeamsStore(s=>s.sessionUser);
  const mode=useAgentTeamsStore(s=>s.sessionMode);
  const controller=useAgentTeamsStore(s=>s.controllerUrl);
  const client=useQueryClient();
  let controllerScope='configured-controller';
  try{const url=new URL(controller);controllerScope=url.origin+url.pathname;}catch{/* no raw invalid configuration in cache keys */}
  const scope=JSON.stringify([username,mode,controllerScope,project,req.id]);
  const current=useRef(scope);
  const busy=useRef(false);
  const [working,setWorking]=useState(false);
  const [confirm,setConfirm]=useState<{decision:'approve'|'reject'|'verify'|'deliver';revision:string}|null>(null);
  const [notice,setNotice]=useState<{text:string;warn:boolean}|null>(null);
  const [uncertain,setUncertain]=useState(false);
  const [resolutionReason,setResolutionReason]=useState('');
  useEffect(()=>{current.current=scope;setConfirm(null);setNotice(null);setUncertain(false);setResolutionReason('');return()=>{current.current='';};},[scope]);
  const query=useQuery({
    queryKey:['solo-dev','delivery-evidence',scope],
    enabled:!!username,
    queryFn:async({signal})=>{
      const value=await soloDevApi.requirement(req.id,project,signal);
      if (!value || !scopedEvidence(value,req.id,project) || (value.delivery && !validEvidence(value.delivery))) throw new Error('工单证据响应不符合合同');
      return value;
    },
    staleTime:0, retry:false, refetchOnMount:'always',refetchOnReconnect:'always',refetchOnWindowFocus:'always',
    refetchInterval:q=>accessRevoked(q.state.error)?false:5000,
  });
  const data=accessRevoked(query.error)?undefined:query.data;
  const evidence=data?.delivery;
  const fresh=query.isSuccess && !query.isFetching && !query.isError && !query.isPaused;
  const local=evidence?.mode==='local_verified_fixture';
  const baseEligible=fresh && data?.status==='awaiting_review' && evidence?.state==='awaiting_review' && (evidence.mode==='embedded_demo'||local) &&
    !!evidence.revision && !!username && username!==evidence.author && !evidence.contributors?.includes(username) && !uncertain && !working;
  const modelPilot=collaborationPilot(req);
  const collaboration=useCollaborationView(project,req.id,modelPilot);
  const typedPilot=req.delivery?.localCase==='github-pytimeparse-typed-materialization-v2'||evidence?.localCase==='github-pytimeparse-typed-materialization-v2';
  const collaborationReady=typedPilot?(collaboration.fresh&&collaboration.view?.collaboration?.policy==='trusted-edit-action-v2'&&collaboration.view.collaboration.status==='succeeded'):!modelPilot||(collaboration.fresh&&(collaboration.view?.required===false||collaboration.view?.collaboration?.status==='succeeded'));
  const orchestration=collaboration.view?.collaboration;
  const typedEdit=orchestration?.policy==='trusted-edit-action-v2';
  const evidenceFirst=orchestration?.policy==='evidence-first-v1'||typedEdit;
  const matchesTool=(value:SoloDeliveryEvidence|undefined)=>{if(!evidenceFirst)return true;try{return !!orchestration?.toolEvidence&&JSON.stringify(projectLocalToolEvidence(value))===JSON.stringify(projectLocalToolEvidence(orchestration.toolEvidence));}catch{return false;}};
  const requiresResolution=orchestration?.policy==='evidence-first-v1'&&['changes_requested','undetermined'].includes(orchestration.reviewVerdict??'');
  const eligible=baseEligible&&(!modelPilot||collaborationReady)&&matchesTool(evidence);
  const validResolution=resolutionReason.trim().length>=12&&resolutionReason.trim().length<=300;
  const canVerify=collaborationReady&&local&&fresh&&data?.status==='planned'&&evidence.state==='draft'&&!uncertain&&!working;
  const canDeliver=local&&fresh&&(!modelPilot||collaborationReady)&&matchesTool(evidence)&&data?.status==='approved_for_delivery'&&evidence.state==='approved'&&!!evidence.revision&&evidence.publication?.status!=='published'&&!uncertain&&!working&&!!username&&(mode==='controller-token'||username===evidence.reviewer);
  const confirmEnabled=confirm?.decision==='verify'?canVerify:confirm?.decision==='deliver'?canDeliver:eligible&&(confirm?.decision!=='approve'||!requiresResolution||validResolution);
  const submit=async()=>{
    const action=confirm;
    if (!action || !confirmEnabled || (action.decision!=='verify'&&action.revision!==evidence?.revision) || busy.current) return;
    busy.current=true;setWorking(true);setNotice(null);
    try {
      const receipt=action.decision==='verify'?await soloDevApi.verifyLocal(req.id,project):action.decision==='deliver'?await soloDevApi.deliverLocal(req.id,project,action.revision):await (action.decision==='approve'&&requiresResolution?soloDevApi.reviewDelivery(req.id,project,action.revision,action.decision,{resolution:'accept_verified_reference',resolutionReason:resolutionReason.trim()}):soloDevApi.reviewDelivery(req.id,project,action.revision,action.decision));
      const read=await soloDevApi.requirement(req.id,project);
      if(!scopedEvidence(receipt,req.id,project)||!scopedEvidence(read,req.id,project)||!validEvidence(read.delivery)||!validEvidence(receipt.delivery)||!read.delivery||!receipt.delivery||receipt.delivery.mode!==read.delivery.mode||receipt.status!==read.status||receipt.delivery.state!==read.delivery.state||receipt.delivery.revision!==read.delivery.revision)throw new Error('操作回执与独立读回不一致');
      let message='',warning=false;
      if(action.decision==='verify'){
        if(read.delivery.mode!=='local_verified_fixture'||!['awaiting_review','blocked'].includes(read.delivery.state)||read.delivery.state==='awaiting_review'&&(!matchesTool(read.delivery)||!matchesTool(receipt.delivery))||
          read.status!==(read.delivery.state==='awaiting_review'?'awaiting_review':'needs_human'))throw new Error('验收回执状态不匹配');
        if(read.delivery.state==='awaiting_review')message='真实基线失败及候选通过已记录，独立读回一致；等待实名审核，尚未交付。';
        else{message='控制器未通过独立验收，工单阻塞；未交付。';warning=true;}
      }else if(action.decision==='deliver'){
        if(read.delivery.mode!=='local_verified_fixture'||read.delivery.revision!==action.revision||read.delivery.state!=='approved'||
          receipt.delivery.publication?.status!==read.delivery.publication?.status)throw new Error('交付回执状态不匹配');
        if(read.delivery.publication?.status==='published'&&read.status==='done'&&receipt.delivery.publication?.headSha===read.delivery.publication.headSha&&receipt.delivery.publication?.ref===read.delivery.publication.ref)
          message='候选引用已写入隔离镜像并独立读回一致；未合并主分支或部署。';
        else{message='交付回执未确认。仅在刷新后人工使用同一证据版本核对，不自动重发。';warning=true;if(current.current===scope)setUncertain(true);}
      }else{
        const expected=action.decision==='approve'?'approved':'rejected';
        if(action.decision==='approve'&&requiresResolution&&(read.delivery.resolution!=='accept_verified_reference'||read.delivery.resolutionReason!==resolutionReason.trim()||receipt.delivery.resolution!==read.delivery.resolution||receipt.delivery.resolutionReason!==read.delivery.resolutionReason))throw new Error('人工处置依据未独立读回');
        if(read.delivery.state!==expected||read.delivery.revision!==action.revision||receipt.delivery.reviewer!==read.delivery.reviewer||
          read.status!==(expected==='approved'?(read.delivery.mode==='local_verified_fixture'?'approved_for_delivery':'done'):'needs_human'))throw new Error('审核回执状态不匹配');
        message=expected==='approved'?(read.delivery.mode==='local_verified_fixture'?'独立审核通过且服务器读回一致；候选仍待独立交付，未写入镜像。':'独立审核通过且服务器读回一致；仅认可内嵌示例证据，不代表外部交付或发布。'):'独立驳回且服务器读回一致；原工单转人工阻塞。返工需新建工单，不自动重试。';
      }
      if(current.current===scope) {
        client.setQueryData(['solo-dev','delivery-evidence',scope],read);
        setNotice({text:message,warn:warning});
      }
    } catch {
      if(current.current===scope){setUncertain(true);setNotice({text:'操作未确认或服务端拒绝。只重新读取证据，不自动重发。',warn:true});}
    } finally {
      void client.invalidateQueries({queryKey:['solo-dev']});
      if(current.current===scope){setConfirm(null);setWorking(false);}
      busy.current=false;
    }
  };
  return <section aria-label="交付证据与独立审核" className={`${panel} min-w-0 space-y-3 p-4`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold">交付证据与独立审核</h3>
      <Button variant="outline" size="sm" disabled={working||query.isFetching||!username} onClick={async()=>{
        const result=await query.refetch();
        if (result.isSuccess) setUncertain(false);
      }}>刷新证据</Button>
    </div>
    <p className="rounded-md border bg-muted/30 p-2.5 text-xs leading-relaxed">以服务端固定证据审核为准。内嵌示例静态检查与受控本地项目真实验收分开显示；本页面不合并主分支、不部署 UAT 或生产。</p>
    {!fresh && <p role={query.isError?'alert':'status'} className="text-xs text-status-waiting">{accessRevoked(query.error)?'当前证据访问权限或工单已失效，已隐藏此前读取的证据。':query.isError?'证据读取失败，审核已暂停。':'证据正在读取或连接不可用，审核已暂停。'}</p>}
    {fresh && !evidence && <p className="text-xs text-muted-foreground">当前工单没有版本化交付证据，历史阶段不可作为验收凭证。</p>}
    {evidence && <div className="space-y-3 text-xs">
      <div className="flex flex-wrap gap-2"><Badge variant="outline">{states[evidence.state]}</Badge><Badge variant="secondary">{evidence.mode==='embedded_demo'?'内嵌示例 / 静态检查':local?'受控本地真实验收':'外部执行未独立核实'}</Badge></div>
      <dl className="space-y-1.5">
        <div><dt className="text-muted-foreground">证据版本</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all" title={evidence.revision}>{compact&&evidence.revision?evidence.revision.slice(0,12)+'…':evidence.revision??'未冻结'}</code>{evidence.revision&&<CopyButton text={evidence.revision} label="复制证据版本"/>}</dd></div>
        <div className="grid gap-2 sm:grid-cols-2"><div><dt className="text-muted-foreground">提交人</dt><dd className="break-all">{evidence.author??'未记录'}</dd></div><div><dt className="text-muted-foreground">独立审核人</dt><dd className="break-all">{evidence.reviewer??'待审核'}</dd></div></div>
        {!!evidence.contributors?.length&&<div><dt className="text-muted-foreground">执行参与人（不具备本次独立审核资格）</dt><dd className="break-all">{evidence.contributors.join('、')}</dd></div>}
        {evidence.reviewedAt&&<div><dt className="text-muted-foreground">审核时间</dt><dd>{formatTime(evidence.reviewedAt)}</dd></div>}
        {evidence.resolution&&<div><dt className="font-medium">具名审核处置依据（认可已验证参考修复）</dt><dd className="whitespace-pre-wrap break-words">{evidence.resolutionReason}</dd></div>}
      </dl>
      {evidenceFirst&&evidence.state!=='draft'&&evidence.state!=='blocked'&&!matchesTool(evidence)&&<p role="alert" className="rounded border p-2 text-status-waiting">冻结证据与 Agent Loop 实际工具记录不一致，审核及交付暂停，须人工核对。</p>}
      {evidence.reason&&<p className="break-words text-status-waiting">{evidence.reason}</p>}
      {local&&<VerifiedProjectEvidence evidence={evidence} compact={compact}/>}
      {local&&evidence.state==='draft'&&modelPilot&&!collaborationReady&&<p className="rounded border bg-muted/30 p-2 text-status-waiting">需先取得真实的结构化角色核验结果；后台失败、人工阻塞或读取异常时不得跳过。</p>}
      {local&&evidence.state==='draft'&&<Button size="sm" disabled={!canVerify} onClick={()=>setConfirm({decision:'verify',revision:''})}>{evidenceFirst?'核对并冻结工具证据':'运行固定独立验收'}</Button>}
      {local&&evidence.state==='approved'&&evidence.publication?.status!=='published'&&<><p className="text-muted-foreground">仅该次实名审核人可执行同一冻结证据的隔离交付；共享令牌和其他管理员不能代办。</p><Button size="sm" disabled={!canDeliver} onClick={()=>setConfirm({decision:'deliver',revision:evidence.revision!})}>{evidence.publication?.status==='unknown'||(evidence.publication?.status==='pending'&&!!evidence.publication.ref)?'核对同一候选交付':'确认候选交付'}</Button></>}
      {!local&&<><div><h4 className="font-medium">文件证据（{evidence.files?.length??0}）</h4>
        <ul className="mt-1.5 space-y-1.5">{evidence.files?.map(f=><li key={f.path} className="rounded border p-2"><span className="break-all font-medium">{f.path}</span><div className="mt-1 flex items-start gap-1"><code className="min-w-0 flex-1 break-all text-muted-foreground">{f.sha256}</code><CopyButton text={f.sha256} label={`复制文件摘要 ${f.path}`}/></div></li>)}</ul>
        {!evidence.files?.length&&<p className="text-muted-foreground">未记录文件摘要</p>}
      </div>
      <div><h4 className="font-medium">控制器检查记录（{evidence.checks?.length??0}）</h4>
        <ul className="mt-1.5 space-y-1.5">{evidence.checks?.map((c,i)=><li key={i} className="rounded border p-2"><span className={c.ok?'text-status-done':'text-status-failed'}>{c.ok?'通过':'失败'}</span> · {c.name}{c.detail&&<p className="mt-1 break-words text-muted-foreground">{c.detail}</p>}</li>)}</ul>
        {!evidence.checks?.length&&<p className="text-muted-foreground">无已记录的检查结果</p>}
      </div>
      </>}
      {evidence.state==='awaiting_review'&&<><p className="text-muted-foreground">仅未参与提交及执行的实名 L1 管理员可审核；共享管理员令牌不能充当独立审核人。名义登录角色不是资格证明，以 Controller 当前身份核验为准。审核将绑定当前证据版本。</p>{requiresResolution&&<p className="rounded border bg-muted/25 p-2 text-status-waiting">模型给出修改或不确定意见。具名审核人必须明确记录处置依据，才能认可已实际测量的参考修复；不是接受模型意见或自动合并。</p>}<div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!eligible} onClick={()=>{setResolutionReason('');setConfirm({decision:'approve',revision:evidence.revision!});}}>审核通过</Button>
        <Button variant="outline" size="sm" disabled={!eligible} onClick={()=>setConfirm({decision:'reject',revision:evidence.revision!})}>驳回证据</Button>
      </div></>}
    </div>}
    {notice&&<p role={notice.warn?'alert':'status'} className={notice.warn?'text-xs text-status-waiting':'text-xs text-status-done'}>{notice.text}</p>}
    <Dialog open={!!confirm} onOpenChange={v=>{if(!v&&!working)setConfirm(null);}}>
      <DialogContent className="max-w-md"><DialogTitle>{confirm?.decision==='approve'?'确认独立审核通过':confirm?.decision==='reject'?'确认驳回证据':confirm?.decision==='verify'?'确认运行固定独立验收':'确认写入隔离交付镜像'}</DialogTitle><DialogDescription>{confirm?.decision==='verify'?(evidenceFirst?'核对先前真实测量证据与当前固定 Git 对象，再冻结验收版本；不会盲目重跑工具。':'只运行运维预先配置的本地固定验收程序，不接收自定义命令或仓库。'):'只处理以下冻结证据版本，不会部署，不会合并 Git，也不会自动发布技能。'}</DialogDescription>
        {confirm?.decision==='approve'&&requiresResolution&&<div className="space-y-1"><label htmlFor="solodev-resolution-reason" className="text-sm font-medium">独立人工处置依据（12–300 字符）</label><Textarea id="solodev-resolution-reason" maxLength={300} value={resolutionReason} onChange={e=>setResolutionReason(e.target.value)} placeholder="根据实际测试证据说明为什么接受已验证参考修复"/><div className="text-xs text-muted-foreground">{resolutionReason.trim().length}/300</div></div>}
        <code className="break-all text-xs">{confirm?.revision}</code>
        {confirm&&confirm.decision!=='verify'&&confirm.revision!==evidence?.revision&&<p role="alert">证据版本已经改变，请关闭后重新审核。</p>}
        <DialogFooter><Button variant="outline" disabled={working} onClick={()=>setConfirm(null)}>返回</Button><Button disabled={!confirmEnabled||(confirm?.decision!=='verify'&&confirm?.revision!==evidence?.revision)} onClick={()=>void submit()}>{confirm?.decision==='verify'?'确认验收':confirm?.decision==='deliver'?'确认交付':'确认审核'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
