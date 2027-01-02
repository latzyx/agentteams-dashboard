'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { soloDevApi, type SoloDeliveryEvidence, type SoloRequirement } from '@/lib/solo-dev-api';
import { formatTime, panel } from './solo-dev-ui';

const states = {draft:'证据准备中',awaiting_review:'待独立审核',approved:'证据审核通过',rejected:'审核驳回',blocked:'证据阻塞'} as const;
const digest = /^[a-f0-9]{64}$/;
function validEvidence(d: SoloDeliveryEvidence | undefined) {
  if (!d || !Object.hasOwn(states,d.state) || !['embedded_demo','external_unverified'].includes(d.mode)) return false;
  const contributors=d.contributors??[];
  if (!Array.isArray(contributors) || contributors.length>256 || !contributors.every(c=>typeof c==='string'&&!!c)) return false;
  const files = d.files ?? [];
  const checks = d.checks ?? [];
  if (!Array.isArray(files) || !Array.isArray(checks) || files.length > 256 || checks.length > 256 ||
    !files.every(f => !!f && typeof f.path==='string' && f.path.length>0 && f.path.length<=1024 && digest.test(f.sha256)) ||
    new Set(files.map(f=>f.path)).size!==files.length ||
    !checks.every(c=>!!c && typeof c.name==='string' && c.name.length>0 && typeof c.ok==='boolean' &&
      (c.detail===undefined || typeof c.detail==='string'))) return false;
  if (d.state==='awaiting_review' || d.state==='approved' || d.state==='rejected')
    return d.mode==='embedded_demo' && typeof d.revision==='string' && digest.test(d.revision) && typeof d.author==='string' && !!d.author &&
      files.length>0 && checks.length>0 && checks.every(c=>c.ok) &&
      (d.state==='awaiting_review' || (!!d.reviewer && d.reviewer!==d.author && !contributors.includes(d.reviewer) && Number.isFinite(Date.parse(d.reviewedAt??''))));
  return true;
}

export function DeliveryReviewPanel({req, project}:{req:SoloRequirement;project:string}) {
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
  const [confirm,setConfirm]=useState<{decision:'approve'|'reject';revision:string}|null>(null);
  const [notice,setNotice]=useState<{text:string;warn:boolean}|null>(null);
  const [uncertain,setUncertain]=useState(false);
  useEffect(()=>{current.current=scope;setConfirm(null);setNotice(null);setUncertain(false);return()=>{current.current='';};},[scope]);
  const query=useQuery({
    queryKey:['solo-dev','delivery-evidence',scope],
    enabled:!!username,
    queryFn:async({signal})=>{
      const value=await soloDevApi.requirement(req.id,project,signal);
      if (!value || value.id!==req.id || (value.delivery && !validEvidence(value.delivery))) throw new Error('工单证据响应不符合合同');
      return value;
    },
    staleTime:0, retry:false, refetchOnMount:'always',refetchOnReconnect:'always',refetchOnWindowFocus:'always',
    refetchInterval:5000,
  });
  const data=query.data;
  const evidence=data?.delivery;
  const fresh=query.isSuccess && !query.isFetching && !query.isError && !query.isPaused;
  const eligible=fresh && data?.status==='awaiting_review' && evidence?.state==='awaiting_review' && evidence.mode==='embedded_demo' &&
    !!evidence.revision && !!username && username!==evidence.author && !evidence.contributors?.includes(username) && !uncertain && !working;
  const submit=async()=>{
    const action=confirm;
    if (!action || !eligible || action.revision!==evidence?.revision || busy.current) return;
    busy.current=true;setWorking(true);setNotice(null);
    try {
      const receipt=await soloDevApi.reviewDelivery(req.id,project,action.revision,action.decision);
      const read=await soloDevApi.requirement(req.id,project);
      const expected=action.decision==='approve'?'approved':'rejected';
      if (receipt.id!==req.id || read.id!==req.id || !validEvidence(read.delivery) || receipt.delivery?.state!==expected ||
        read.delivery?.state!==expected || read.delivery.revision!==action.revision ||
        receipt.delivery.revision!==action.revision || receipt.delivery.reviewer!==read.delivery.reviewer ||
        read.status!==(expected==='approved'?'done':'needs_human') || receipt.status!==read.status) throw new Error('审核回执与独立读回不一致');
      if(current.current===scope) {
        client.setQueryData(['solo-dev','delivery-evidence',scope],read);
        setNotice({text:expected==='approved'?'独立审核通过且服务器读回一致；仅认可内嵌示例证据，不代表外部交付或发布。':'独立驳回且服务器读回一致；原工单转人工阻塞。返工需新建工单，不自动重试。',warn:false});
      }
    } catch {
      if(current.current===scope){setUncertain(true);setNotice({text:'审核未确认或服务端拒绝。只重新读取证据，不自动重发。',warn:true});}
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
    <p className="rounded-md border bg-muted/30 p-2.5 text-xs leading-relaxed">以服务端固定证据审核为准。当前内嵌示例的静态检查并非真实业务回归；本页面不执行 Git 合并、UAT 或生产部署。</p>
    {!fresh && <p role={query.isError?'alert':'status'} className="text-xs text-status-waiting">{query.isError?'证据读取失败，审核已暂停。':'证据正在读取或连接不可用，审核已暂停。'}</p>}
    {fresh && !evidence && <p className="text-xs text-muted-foreground">当前工单没有版本化交付证据，历史阶段不可作为验收凭证。</p>}
    {evidence && <div className="space-y-3 text-xs">
      <div className="flex flex-wrap gap-2"><Badge variant="outline">{states[evidence.state]}</Badge><Badge variant="secondary">{evidence.mode==='embedded_demo'?'内嵌示例 / 静态检查':'外部执行未独立核实'}</Badge></div>
      <dl className="space-y-1.5">
        <div><dt className="text-muted-foreground">证据版本</dt><dd className="break-all font-mono">{evidence.revision??'未冻结'}</dd></div>
        <div className="grid gap-2 sm:grid-cols-2"><div><dt className="text-muted-foreground">提交人</dt><dd className="break-all">{evidence.author??'未记录'}</dd></div><div><dt className="text-muted-foreground">独立审核人</dt><dd className="break-all">{evidence.reviewer??'待审核'}</dd></div></div>
        {!!evidence.contributors?.length&&<div><dt className="text-muted-foreground">执行参与人（不具备本次独立审核资格）</dt><dd className="break-all">{evidence.contributors.join('、')}</dd></div>}
        {evidence.reviewedAt&&<div><dt className="text-muted-foreground">审核时间</dt><dd>{formatTime(evidence.reviewedAt)}</dd></div>}
      </dl>
      {evidence.reason&&<p className="break-words text-status-waiting">{evidence.reason}</p>}
      <div><h4 className="font-medium">文件证据（{evidence.files?.length??0}）</h4>
        <ul className="mt-1.5 space-y-1.5">{evidence.files?.map(f=><li key={f.path} className="rounded border p-2"><span className="break-all font-medium">{f.path}</span><code className="mt-1 block break-all text-muted-foreground">{f.sha256}</code></li>)}</ul>
        {!evidence.files?.length&&<p className="text-muted-foreground">未记录文件摘要</p>}
      </div>
      <div><h4 className="font-medium">控制器检查记录（{evidence.checks?.length??0}）</h4>
        <ul className="mt-1.5 space-y-1.5">{evidence.checks?.map((c,i)=><li key={i} className="rounded border p-2"><span className={c.ok?'text-status-done':'text-status-failed'}>{c.ok?'通过':'失败'}</span> · {c.name}{c.detail&&<p className="mt-1 break-words text-muted-foreground">{c.detail}</p>}</li>)}</ul>
        {!evidence.checks?.length&&<p className="text-muted-foreground">无已记录的检查结果</p>}
      </div>
      {evidence.state==='awaiting_review'&&<><p className="text-muted-foreground">仅未参与提交及执行的实名 L1 管理员可审核；共享管理员令牌不能充当独立审核人。名义登录角色不是资格证明，以 Controller 当前身份核验为准。审核将绑定当前证据版本。</p><div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!eligible} onClick={()=>setConfirm({decision:'approve',revision:evidence.revision!})}>审核通过</Button>
        <Button variant="outline" size="sm" disabled={!eligible} onClick={()=>setConfirm({decision:'reject',revision:evidence.revision!})}>驳回证据</Button>
      </div></>}
    </div>}
    {notice&&<p role={notice.warn?'alert':'status'} className={notice.warn?'text-xs text-status-waiting':'text-xs text-status-done'}>{notice.text}</p>}
    <Dialog open={!!confirm} onOpenChange={v=>{if(!v&&!working)setConfirm(null);}}>
      <DialogContent className="max-w-md"><DialogTitle>{confirm?.decision==='approve'?'确认独立审核通过':'确认驳回证据'}</DialogTitle><DialogDescription>只处理以下冻结证据版本，不会部署，不会合并 Git，也不会自动发布技能。</DialogDescription>
        <code className="break-all text-xs">{confirm?.revision}</code>
        {confirm&&confirm.revision!==evidence?.revision&&<p role="alert">证据版本已经改变，请关闭后重新审核。</p>}
        <DialogFooter><Button variant="outline" disabled={working} onClick={()=>setConfirm(null)}>返回</Button><Button disabled={!eligible||confirm?.revision!==evidence?.revision} onClick={()=>void submit()}>确认审核</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </section>;
}
