'use client';
import {useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {ArrowLeft,CheckCircle2,Code2,GitBranch,History,ListChecks,PanelRightOpen,RefreshCw,Route} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {CopyButton} from '@/components/dashboard/copy-button';
import {type SoloRequirement,timelineActionLabels} from '@/lib/solo-dev-api';
import {deriveLoopState,type LoopDetail} from './agent-loop-workspace-state';
import {useCollaborationView} from './use-collaboration-view';
import {ModelCollaborationPanel} from './model-collaboration-panel';
import {DeliveryReviewPanel} from './delivery-review-panel';
import {formatTime} from './solo-dev-ui';

const tabs=[{id:'run',label:'执行过程',icon:ListChecks},{id:'code',label:'代码与测试',icon:Code2},{id:'trace',label:'实际调用链',icon:Route},{id:'delivery',label:'审核与交付',icon:GitBranch},{id:'history',label:'工单记录',icon:History}] as const;
const phaseNames=['准备','执行','冻结','审核','交付','完成'] as const;
const phaseIndexes={prepare:0,execute:1,freeze:2,review:3,deliver:4,done:5,blocked:-1,unknown:-1};
export function AgentLoopWorkspace({req,project,onBack,onDrawer,onRefresh,refreshing=false}:{req:SoloRequirement;project:string;onBack:()=>void;onDrawer:()=>void;onRefresh:()=>void;refreshing?:boolean}){
 const {view,query}=useCollaborationView(project,req.id,true),record=view?.collaboration;
 const [detail,setDetail]=useState<LoopDetail>('run');
 const summaryRef=useRef<HTMLElement>(null),navRef=useRef<HTMLElement>(null);
 // Both sticky elements share the page scroller. Measure the real, wrapping
 // summary rather than giving the sidebar a fixed top that can hide its tabs.
 useLayoutEffect(()=>{
  const header=summaryRef.current,nav=navRef.current;if(!header||!nav)return;
  const measure=()=>{const height=Math.ceil(header.getBoundingClientRect().height);if(height>0)nav.style.setProperty('--loop-nav-offset',`${height+12}px`);};
  measure();const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);observer?.observe(header);
  window.addEventListener('resize',measure);
  return()=>{observer?.disconnect();window.removeEventListener('resize',measure);};
 },[]);
 const reqFinal=['done','needs_human','approved_for_delivery','awaiting_review'].includes(req.status);
 const state=deriveLoopState(req,record,reqFinal||query.isSuccess&&!query.isError,view);
 const activeIndex=phaseIndexes[state.phase],d=req.delivery;
 const keydown=(e:KeyboardEvent<HTMLButtonElement>,index:number)=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return;e.preventDefault();const i=e.key==='Home'?0:e.key==='End'?tabs.length-1:(index+(e.key==='ArrowRight'||e.key==='ArrowDown'?1:-1)+tabs.length)%tabs.length;setDetail(tabs[i].id);document.getElementById('loop-detail-tab-'+tabs[i].id)?.focus();};
 const tone=state.phase==='done'?'text-status-done':state.phase==='blocked'||state.phase==='unknown'?'text-status-waiting':'text-foreground';
 return <section aria-label="一人团队独立工作台" className="min-w-0 space-y-4 pb-6 text-sm">
  <header ref={summaryRef} className="sticky top-0 z-20 space-y-2 rounded-lg border border-border bg-background/95 p-3 backdrop-blur supports-[backdrop-filter]:bg-background/90">
   <div className="flex flex-wrap items-center gap-2">
    <Button variant="ghost" size="sm" className="px-1" onClick={onBack}><ArrowLeft className="size-4"/>返回工单清单</Button>
    <span className="min-w-0 truncate text-xs text-muted-foreground">{project} / {req.id}</span>
    <div className="ml-auto flex gap-1"><Button variant="ghost" size="icon" aria-label="刷新当前工作台" disabled={refreshing} onClick={()=>{onRefresh();void query.refetch();}}><RefreshCw className="size-4"/></Button><Button variant="ghost" size="sm" aria-label="使用侧滑详情" onClick={onDrawer}><PanelRightOpen className="size-4"/><span className="hidden sm:inline">侧滑详情</span></Button></div>
   </div>
   <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><h1 className="min-w-0 break-words text-base font-semibold sm:text-lg">{req.title}</h1><Badge variant="outline" className={tone}>{state.label}</Badge></div>{req.body&&<p className="line-clamp-2 break-words text-xs text-muted-foreground sm:line-clamp-1">{req.body}</p>}
   <div className="grid min-w-0 gap-2 rounded-md bg-muted/40 px-3 py-2 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-center">
    <p className="min-w-0 break-words"><span className="font-medium">下一步：</span>{state.next}</p>
    <p className="min-w-0 break-words text-xs text-muted-foreground"><span>责任：</span>{state.owner}</p>
    {state.detail!==detail&&<Button variant="outline" size="sm" className="w-fit" onClick={()=>setDetail(state.detail)}>查看相关详情</Button>}
   </div>
   <ol aria-label="确认的工单生命周期" className="grid grid-cols-6 gap-1 text-center text-[11px] sm:text-xs">{phaseNames.map((label,i)=><li className={'min-w-0 rounded px-1 py-1 '+(activeIndex===i?'bg-primary/10 font-semibold text-foreground':activeIndex>i?'bg-muted/55 text-status-done':'text-muted-foreground')} key={label} aria-current={activeIndex===i?'step':undefined}>{activeIndex>i&&<CheckCircle2 className="mr-0.5 inline size-3" aria-hidden/>}{label}</li>)}</ol>
  </header>
  <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[12rem_minmax(0,1fr)]">
   <nav ref={navRef} aria-label="工作台详情导航" className="min-w-0 rounded-lg border p-1.5 lg:sticky lg:top-[var(--loop-nav-offset,16rem)] lg:p-2">
    <div role="tablist" aria-label="工单详情视图" className="flex min-w-0 gap-1 overflow-x-auto lg:grid lg:grid-cols-1 lg:overflow-visible">{tabs.map((t,i)=><button type="button" id={'loop-detail-tab-'+t.id} role="tab" aria-selected={detail===t.id} tabIndex={detail===t.id?0:-1} aria-controls="loop-detail-panel" onKeyDown={e=>keydown(e,i)} onClick={()=>setDetail(t.id)} key={t.id} className={'flex min-w-0 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-2.5 text-left text-xs lg:shrink lg:whitespace-normal focus-visible:ring-2 focus-visible:ring-ring '+(detail===t.id?'bg-primary/10 font-semibold text-foreground':'text-muted-foreground hover:bg-muted/50')}><t.icon className="size-4 shrink-0"/><span>{t.label}</span></button>)}</div>
    {record&&<details className="hidden border-t p-2 text-xs lg:block"><summary className="cursor-pointer text-muted-foreground">任务编号与实际调用</summary><p className="mt-1 break-all font-mono">{record.id}</p><CopyButton text={record.id} label="复制实际 Agent Loop 编号"/>{record.objective&&<p>已记录模型尝试 {record.objective.usedCalls}/{record.objective.maxCalls}</p>}</details>}
   </nav>
   <div id="loop-detail-panel" role="tabpanel" aria-labelledby={'loop-detail-tab-'+detail} className="min-w-0 rounded-lg border bg-card p-3 sm:p-4">
    {detail==='delivery'?<DeliveryReviewPanel req={req} project={project} compact/>:detail==='history'?<div className="space-y-4"><section><h2 className="font-semibold">工单目标</h2><p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{req.body||'未记录额外工单说明。'}</p><p className="mt-2 text-xs">优先级 {req.priority} · 提交人 {d?.author??'未记录'} · 创建 {formatTime(req.createdAt)}</p>{req.blockReason&&<p role="alert" className="mt-2 text-status-waiting">{req.blockReason}</p>}</section><section aria-label="真实工单操作流水"><h2 className="font-semibold">工单操作流水</h2>{req.timeline?.length?<ol className="mt-3 space-y-3 border-l pl-3">{req.timeline.map((event,i)=><li key={i}><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{timelineActionLabels[event.action]??event.action}</span><Badge variant="outline">{event.actor}</Badge><span className="text-xs text-muted-foreground">{formatTime(event.at)}</span></div>{event.detail&&(/[a-f0-9]{40,}/i.test(event.detail)?<details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">查看实际证据标识</summary><p className="break-all">{event.detail}</p></details>:<p className="mt-1 break-words text-xs text-muted-foreground">{event.detail}</p>)}</li>)}</ol>:<p className="mt-2 text-muted-foreground">暂无实际操作记录。</p>}</section></div>:<ModelCollaborationPanel req={req} project={project} view={detail} onView={setDetail} onDelivery={()=>setDetail('delivery')} expandedMode/>}
   </div>
  </div>
 </section>;
}
