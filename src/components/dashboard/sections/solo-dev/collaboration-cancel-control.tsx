'use client';
import {useEffect,useRef,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogTitle,DialogDescription,DialogFooter} from '@/components/ui/dialog';
import {collaborationApi,type CollaborationRecord,type CollaborationView} from '@/lib/solo-dev-collaboration-api';
import {formatTime} from './solo-dev-ui';
export const collaborationActive=(record:CollaborationRecord)=>record.status==='queued'||record.status==='running';
export function CollaborationCancelControl({record,fresh,onObserved,onRefresh}:{record:CollaborationRecord;fresh:boolean;onObserved:(_v:CollaborationView)=>void;onRefresh:()=>void}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState<{warning?:boolean;text:string}|null>(null);
 const locked=useRef(false),mounted=useRef(false);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const eligible=fresh&&collaborationActive(record)&&!record.cancelRequested&&!busy;
 const cancel=async()=>{
   if(!eligible||locked.current)return;locked.current=true;setBusy(true);setNotice(null);
   try{const receipt=await collaborationApi.cancel(record.project,record.requirementId,record.id),view=await collaborationApi.view(record.project,record.requirementId),actual=view.collaboration;
     if(receipt.id!==record.id||actual?.id!==record.id||actual.status!==receipt.status&&!(receipt.cancelRequested&&receipt.status==='running'&&actual.status==='cancelled')||receipt.cancelRequested&&!actual.cancelRequested)throw new Error('取消回执不一致');
     if(mounted.current){onObserved(view);setNotice({text:actual.status==='cancelled'?'同一运行编号已独立读回确认取消。保留历史证据，未撤销已经发生的调用或动作。':actual.cancelRequested?'服务端已确认取消请求，当前保留的操作可能仍在进行；等待安全检查点或租约，未声称已中止提供方。':'服务端读回显示原运行已结束，未另建取消或重试。'});}
   }catch{if(mounted.current)setNotice({warning:true,text:'取消回执未确认或权限不足。重新读取原运行，不自动重发，不将断线视为已取消。'});}
   finally{locked.current=false;if(mounted.current){setOpen(false);setBusy(false);onRefresh();}}
 };
 return <div className="space-y-1.5" aria-label="Agent Loop 取消状态">
  {record.cancelRequested&&<p role="status" className="rounded border bg-muted/25 p-2 text-xs text-status-waiting">{record.status==='cancelled'?'后台已确认取消；已产生的证据保留。':'已收到取消请求，等待当前安全检查点或租约到期；不会自动开始后续调用。'}{record.cancelledBy&&<> · 申请人：{record.cancelledBy}</>}{record.cancelRequestedAt&&<> · 请求：{formatTime(record.cancelRequestedAt)}</>}{record.cancelledAt&&<> · 确认：{formatTime(record.cancelledAt)}</>}</p>}
  {collaborationActive(record)&&!record.cancelRequested&&<Button size="sm" variant="outline" disabled={!eligible} onClick={()=>setOpen(true)}>请求取消 Agent Loop</Button>}
  {notice&&<p role={notice.warning?'alert':'status'} className={'rounded border p-2 text-xs '+(notice.warning?'text-status-waiting':'text-muted-foreground')}>{notice.text}</p>}
  <Dialog open={open} onOpenChange={v=>{if(!busy)setOpen(v);}}><DialogContent className="max-w-md"><DialogTitle>确认请求取消当前 Agent Loop</DialogTitle><DialogDescription>仅取消此工单的同一运行编号。排队任务可立即停止；运行中只能在当前安全检查点结束或租约到期后确认，不能保证中止已发出的模型请求，也不回滚既有证据。</DialogDescription><code className="break-all text-xs">{record.id}</code><DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setOpen(false)}>返回</Button><Button disabled={!eligible} onClick={()=>void cancel()}>确认取消请求</Button></DialogFooter></DialogContent></Dialog>
 </div>;
}
