'use client';
import {deriveLoopState} from './agent-loop-workspace-state';
import { useEffect,useRef,useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog,DialogContent,DialogTitle,DialogDescription,DialogFooter } from '@/components/ui/dialog';
import { CopyButton } from '@/components/dashboard/copy-button';
import {hashForSection} from '@/lib/nav-hash';
import { collaborationApi,type CollaborationMessage,type StructuredRoleDecision,type HumanRating,type CollaborationRecord,type RoleAttempt,roleOrder } from '@/lib/solo-dev-collaboration-api';
import type { SoloRequirement } from '@/lib/solo-dev-api';
import { collaborationDenied,useCollaborationView } from './use-collaboration-view';
import { formatTime,panel } from './solo-dev-ui';
import { AgentLoopTrace, PublicInput } from './agent-loop-trace';
import { CollaborationCancelControl } from './collaboration-cancel-control';
import {MaterializationWorkbench} from './materialization-workbench';
const attemptLabels={accepted:'判定符合',rejected:'需纠正',failed:'执行失败'} as const;
const issueLabels={missing:'字段缺失',type:'类型不符',mismatch:'与证据不符',unknown:'未知字段',invalid_json:'JSON 格式错误',duplicate:'重复字段',length:'长度限制',action_contract_invalid:'不符合受信动作合同'} as const;
const roleLabels={planner:'规划',developer:'开发',reviewer:'复核',tester:'测试建议'} as const;
const statusLabels={queued:'等待后台执行',running:'角色会话执行中',succeeded:'角色会话已完成',failed:'角色会话失败',needs_review:'需人工核对',cancelled:'已取消后台运行'} as const;
const ratingLabels={positive:'有效经验',negative:'需要改进',neutral:'中性反馈'};
const resultLabels={pass:'事实字段匹配',missing:'未给出必要事实',contradictory:'与固定事实矛盾'};
const traceKey=(project:string,requirement:string)=>`collaboration-first-${project}-${requirement}`.slice(0,128);
export const collaborationPilot=(req:SoloRequirement)=>req.delivery?.mode==='local_verified_fixture'&&!!req.delivery.localCase?.startsWith('github-');

const decisionLabels:Record<string,string>={action:'选择的操作',plan:'计划',risk:'风险',explanation:'开发说明',verdict:'复核意见',humanGate:'必须由人工独立审核',precisionClaimFalse:'精度问题需要修复',issue:'复核问题',acknowledgedReview:'回应的复核意见',response:'开发回应',baselineDefectReproduced:'基线缺陷已复现',candidateTestsPassed:'候选测量通过',upstreamRegressionPassed:'上游回归测量通过',concern:'测试关注点'};
const valueLabels:Record<string,string>={inspect_reference_patch:'查看固定参考修复',explain_only:'只读解释与回应',escalate:'转人工处置',approve:'模型建议通过',changes:'模型提出修改',unknown:'意见不确定',true:'是',false:'否'};
function StructuredDecision({decision}:{decision:StructuredRoleDecision}) {return <dl aria-label="公开角色决策" className="grid gap-1.5 rounded bg-muted/25 p-2 sm:grid-cols-2">{Object.entries(decision).map(([k,v])=><div key={k} className={typeof v==='string'&&v.length>30?'sm:col-span-2':''}><dt className="text-muted-foreground">{decisionLabels[k]??k}</dt><dd className="break-words font-medium">{valueLabels[String(v)]??String(v)}</dd></div>)}</dl>;}

function Turn({message,prior,rating,onRate,canRate}:{message:CollaborationMessage;prior?:CollaborationMessage;rating?:NonNullable<CollaborationRecord['ratings']>[number];onRate?:(_rating:HumanRating)=>void;canRate?:boolean}) {
  return <li className="min-w-0 space-y-2 rounded-lg border p-3">
    <div className="flex flex-wrap items-center gap-2"><span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-mono">{message.turn}</span><Badge variant="outline">{roleLabels[message.role]}</Badge><span className="ml-auto text-muted-foreground">{formatTime(message.startedAt)}</span></div>
    <p className="break-words text-muted-foreground">实际模型：{message.providerModel} · 结束 {formatTime(message.finishedAt)}{prior&&<> · 回复第 {prior.turn} 轮（{roleLabels[prior.role]}）</>}</p>
    {message.structured?<details className="space-y-1 rounded-md bg-muted/35 p-2.5"><summary className="cursor-pointer text-muted-foreground">提供方原始公开回复（辅助核对）</summary><div className="mt-2 flex justify-end"><CopyButton text={message.content} label={'复制第'+message.turn+'轮回复'}/></div><p className="whitespace-pre-wrap break-words leading-relaxed">{message.content}</p></details>:<div className="space-y-1 rounded-md bg-muted/35 p-2.5">
      <div className="flex items-center justify-between"><span className="text-muted-foreground">公开角色任务回复{message.redacted?'（已脱敏）':''}{message.truncated?'（提供方长度上限）':''}</span><CopyButton text={message.content} label={'复制第'+message.turn+'轮回复'}/></div>
      <p className="whitespace-pre-wrap break-words leading-relaxed">{message.content}</p>
    </div>}
    {rating?<p className="text-muted-foreground">人工标注：{ratingLabels[rating.rating]} · {rating.actor} · {formatTime(rating.at)}（固定标注）</p>:canRate&&<div className="flex flex-wrap gap-1.5" aria-label={'第'+message.turn+'轮人工标注'}>{(['positive','negative','neutral'] as const).map(v=><Button key={v} size="sm" variant="outline" onClick={()=>onRate?.(v)}>{ratingLabels[v]}</Button>)}</div>}

    <details className="text-muted-foreground"><summary className="cursor-pointer font-medium">实际调用凭证与摘要</summary>
      <dl className="mt-2 space-y-1.5">{message.promptTokens!==undefined&&message.completionTokens!==undefined&&<div>提供方实报 Token：输入 {message.promptTokens} / 输出 {message.completionTokens}</div>}
        {[['Trace ID',message.traceId],['上一轮 Trace',message.replyTo],['发送任务摘要 SHA-256',message.promptSha256],['输出摘要 SHA-256',message.outputSha256]].map(([label,value])=>value&&<div key={label}><dt>{label}</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{value}</code><CopyButton text={value} label={'复制'+label+' '+message.turn}/></dd></div>)}
      </dl>
    </details>
  </li>;
}

function CandidateContext({evidence,compact=false}:{evidence:CollaborationRecord['toolEvidence'];compact?:boolean}) {
  return evidence?<div className="space-y-2"><p className="mt-1 text-muted-foreground">工程预置的已固定参考修复。模型只作分析、互审与解释，不是该补丁作者；本轮没有自动改写源代码。</p><div><span className="text-muted-foreground">实际变更文件</span><ul className="mt-1 space-y-1">{evidence.git.changedFiles.map(f=><li key={f} className="rounded bg-muted/30 p-1.5 font-mono break-all">{f}</li>)}</ul></div><div className="grid gap-1.5 sm:grid-cols-2"><div><span className="text-muted-foreground">基线提交</span><code className="block break-all">{compact?evidence.git.baseSha.slice(0,12):evidence.git.baseSha}</code></div><div><span className="text-muted-foreground">候选提交</span><code className="block break-all">{compact?evidence.git.headSha.slice(0,12):evidence.git.headSha}</code></div></div>{evidence.patch?<div className="space-y-2 rounded border p-2"><div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">工程参考补丁 · 非模型生成</Badge><span className="text-status-done">+{evidence.patch.additions}</span><span className="text-status-failed">−{evidence.patch.deletions}</span></div><p className="break-all font-mono">{evidence.patch.path}</p>{!compact&&<><div className="flex items-center justify-between gap-1"><span>实际 Git unified diff</span><CopyButton text={evidence.patch.text} label="复制实际 Git 补丁"/></div><pre className="max-h-[440px] overflow-auto rounded bg-muted/30 p-2 text-xs leading-relaxed"><code>{evidence.patch.text.split('\n').map((line,i)=><span key={i} className={'block whitespace-pre '+(line.startsWith('+')&&!line.startsWith('+++')?'bg-status-done/10 text-status-done':line.startsWith('-')&&!line.startsWith('---')?'bg-status-failed/10 text-status-failed':line.startsWith('@@')?'text-primary':'')}>{line||' '}</span>)}</code></pre><div>实际 diff SHA-256：<code className="break-all">{evidence.patch.sha256}</code></div></>}</div>:!compact&&<p className="text-muted-foreground">变更摘要 SHA-256：<code className="break-all">{evidence.git.diffSha256}</code>。服务端未返回源文件文本，不构造代码或伪造差异。</p>}</div>:<p className="text-muted-foreground">尚未测量固定 Git 对象，无法确认变更文件或代码产物。</p>;
}

function EvidenceOrchestration({record,canRate,onRate,req,view,onView,expandedMode=false}:{record:CollaborationRecord;canRate:boolean;onRate:(_turn:number,_rating:HumanRating)=>void;req:SoloRequirement;view?:'run'|'trace'|'code';onView?:(_view:'run'|'trace'|'code')=>void;expandedMode?:boolean}) {
  const evidence=record.toolEvidence,attempts=record.attempts??[],objective=record.objective;
  const latestEvent=record.traceEvents?.at(-1);
  const latestTurn=latestEvent?.turn??attempts.at(-1)?.turn;
  const [expanded,setExpanded]=useState<number|null>(null);
  const [localTab,setLocalTab]=useState<'work'|'trace'|'code'>('work');const tab=view?(view==='run'?'work':view):localTab;const setTab=(v:'work'|'trace'|'code')=>{if(onView)onView(v==='work'?'run':v);else setLocalTab(v);};
  const selectedTurn=expanded??latestTurn??1;
  const terminal=record.status==='failed'||record.status==='needs_review'||record.status==='cancelled';
  const roleProgress=(turn:number)=>attempts.filter(a=>a.turn===turn);
  const attemptView=(a:RoleAttempt)=><li key={a.attempt} className="space-y-1.5 rounded border p-2">
    <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">尝试 {a.attempt}/3</span><Badge variant="outline" className={a.status==='accepted'?'text-status-done':'text-status-waiting'}>{attemptLabels[a.status]}</Badge><span className="text-muted-foreground">{formatTime(a.startedAt)} – {formatTime(a.finishedAt)}</span><span className="ml-auto tabular-nums">{Date.parse(a.finishedAt)-Date.parse(a.startedAt)} ms</span></div>
    {a.publicInput&&<PublicInput input={a.publicInput}/>}
    {a.requestAttempted!==undefined&&<p className="text-muted-foreground">请求尝试：{a.requestAttempted?'已尝试':'未确认'} · HTTP 响应：{a.responseReceived?'已返回':'未确认'}{a.httpStatus!==undefined?' · HTTP '+a.httpStatus:''}</p>}
    {a.message&&<div className="space-y-1 rounded bg-muted/15 p-2"><p className="break-words"><span className="text-muted-foreground">提供方：</span>{a.message.providerModel} {a.message.promptTokens!==undefined&&a.message.completionTokens!==undefined&&<span className="text-muted-foreground">· 实报 Token {a.message.promptTokens} 入 / {a.message.completionTokens} 出</span>}</p><div className="flex flex-wrap items-center gap-1"><span className="text-muted-foreground">本次 Trace：</span><code className="break-all">{a.message.traceId}</code><CopyButton text={a.message.traceId} label="复制本次 Trace"/></div><details><summary className="cursor-pointer text-muted-foreground">可核对的任务输入关联</summary><p className="mt-1 break-all">固定工具证据摘要：{evidence?.digest??'未记录'}</p><p className="break-all">上一通过节点：{a.message.replyTo??'首个角色'}</p>{a.message.correctionOf&&<p className="break-all">纠正参考：{a.message.correctionOf}</p>}<p className="break-all">实际请求摘要 SHA-256：{a.message.promptSha256}</p><p className="mt-1 text-muted-foreground">只记录实际工具关联与请求摘要；不捏造未返回的完整请求或内部提示。</p></details></div>}
    {a.message?.structured&&<StructuredDecision decision={a.message.structured}/>}
    {a.actionReceipt&&<div className="rounded border bg-muted/20 p-2"><div>实际只读工具回执：{a.actionReceipt.kind} · 已完成</div><div className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{a.actionReceipt.artifactSha256}</code><CopyButton text={a.actionReceipt.artifactSha256} label="复制只读工具摘要"/></div><div className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{a.actionReceipt.traceId}</code><CopyButton text={a.actionReceipt.traceId} label="复制只读工具 Trace"/></div></div>}
    {a.reason&&<p className="break-words text-status-waiting">原因代码：{a.reason}</p>}
    {!!a.issues?.length&&<ul aria-label="结构化核验差异" className="space-y-1">{a.issues.map((issue,i)=><li key={i} className="rounded bg-muted/30 p-2"><div className="flex flex-wrap gap-1"><code className="break-all">{issue.field}</code><span className="text-status-waiting">{issueLabels[issue.code]}</span></div>{issue.expected!==undefined&&<p className="break-words">预期：{issue.expected}</p>}{issue.observed!==undefined&&<p className="break-words text-muted-foreground">模型给出：{issue.observed}</p>}</li>)}</ul>}
    {a.message?<details className="min-w-0"><summary className="cursor-pointer font-medium">查看原始公开回复、调用详情与人工反馈</summary><ol className="mt-1"><Turn message={a.message} prior={record.messages.find(m=>m.traceId===a.message?.replyTo)} rating={a.status==='accepted'?record.ratings?.find(x=>x.turn===a.turn):undefined} canRate={a.status==='accepted'&&canRate} onRate={rating=>onRate(a.turn,rating)}/></ol></details>:<p className="text-muted-foreground">未取得模型公开回复，不构造消息。</p>}
    {a.message?.correctionOf&&<div className="flex items-start gap-1 text-muted-foreground"><span>纠正上一尝试 Trace</span><code className="min-w-0 break-all">{a.message.correctionOf}</code><CopyButton text={a.message.correctionOf} label="复制纠正 Trace"/></div>}
  </li>;
  return <div className="space-y-3" role="region" aria-label="Agent Loop 证据与受控纠错">
    {!expandedMode&&<div className="rounded-lg border bg-muted/20 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">Agent Loop · 证据先行</h4><Badge variant="outline">{objective?.status==='cancelled'?'已取消，证据保留':objective?.status==='needs_human'?'已停止，需人工处理':objective?.status==='passed'?'角色规则核验完成':'正在推进 Agent Loop'}</Badge></div><p className="mt-1 text-muted-foreground">观察：独立工具取得实际证据 → 决策：角色解释事实 → 校验：确定性规则判定 → 通过则交接，否则有限纠正或转人工。当前每个角色最多 3 次（初次 + 2 次纠正）；不运行任意指令、不修改模型。</p><p className="mt-2 rounded bg-background p-2 font-medium">{deriveLoopState(req,record).label+'。'+deriveLoopState(req,record).next}</p>{latestEvent&&<p className="mt-1 break-words text-muted-foreground">最近实际事件：{latestEvent.summary} · {formatTime(latestEvent.at)}</p>}{objective&&<div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{[['通过角色',objective.accepted],['拒绝尝试',objective.rejected],['失败尝试',objective.failed],['纠正次数',objective.corrections]].map(([title,n])=><div className="rounded border bg-background p-2" key={title}><span className="text-muted-foreground">{title}</span><div className="text-lg font-semibold tabular-nums">{n}</div></div>)}</div>}{objective&&<p className="mt-2 text-muted-foreground">已记账调用预算 {objective.usedCalls}/{objective.maxCalls} · 已取得回复 {attempts.filter(a=>a.message).length} · 截止 {formatTime(objective.deadlineAt)}。超过限制转人工，不自动盲重跑。</p>}</div>}
    {!expandedMode&&<div role="tablist" aria-label="Agent Loop 工作台视图" className="flex flex-wrap gap-1 rounded-md bg-muted/40 p-1">{([['work','运行过程'],['code','代码与测试证据'],['trace','调用链路']] as const).map(([v,label])=><Button key={v} role="tab" aria-selected={tab===v} variant={tab===v?'default':'ghost'} size="sm" onClick={()=>setTab(v)}>{label}</Button>)}</div>}
    {tab==='trace'?<AgentLoopTrace record={record} onRole={turn=>{setExpanded(turn);setTab('work');}}/>:tab==='code'?<div className="space-y-3"><div className="space-y-2 rounded border p-3" role="region" aria-label="实际工具测量证据"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">实际工具测量（非模型回答）</h4><Badge variant="outline">{evidence?'独立程序实测':record.toolFailure?'工具失败':'未取得证据'}</Badge></div>
      {evidence?<><p className="text-muted-foreground">验收程序实际执行：{formatTime(evidence.startedAt)} – {formatTime(evidence.finishedAt)}。模型的文字、判断不会修改下面的测量值。</p><div className="grid grid-cols-2 gap-2">{[['基线',evidence.verification.baseline],['候选',evidence.verification.candidate]].map(([name,run])=>{const r=run as NonNullable<CollaborationRecord['toolEvidence']>['verification']['baseline'];return <div key={String(name)} className="rounded border p-2"><div>{String(name)}：<Badge variant="outline">{r.passed?'实际通过':'实际失败'}</Badge></div><div className="text-lg font-semibold tabular-nums">{r.passedCases}/{r.total}</div>{r.upstreamTotal!==undefined&&<div className="text-muted-foreground">上游回归 {r.upstreamPassed}/{r.upstreamTotal}</div>}{r.minutes4_1Seconds!==undefined&&<p>4.1m = {r.minutes4_1Seconds}s</p>}{r.hours4_1Plus30sSeconds!==undefined&&<p>4.1h 30s = {r.hours4_1Plus30sSeconds}s</p>}</div>;})}</div><details><summary className="cursor-pointer font-medium">核对测试、Git 与冻结证据摘要</summary><div className="mt-2 space-y-1.5">{[['工具 Trace',evidence.traceId],['实际测量证据 SHA-256',evidence.digest],['基线提交',evidence.git.baseSha],['候选提交',evidence.git.headSha],['验收程序 SHA-256',evidence.verification.verifierSha256],['基线输出 SHA-256',evidence.verification.baseline.outputSha256],['候选输出 SHA-256',evidence.verification.candidate.outputSha256]].map(([name,value])=><div key={name}><div>{name}</div><div className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{value}</code><CopyButton text={value} label={'复制'+name}/></div></div>)}</div></details></>:record.toolFailure?<p role="alert" className="text-status-failed">实际工具执行失败：{record.toolFailure.code}。不会将模型意见当作测试通过。</p>:<p className="text-muted-foreground">尚未收到固定工具的真实结果。不得继续交付审批。</p>}{record.toolFailure&&evidence&&<p role="alert" className="text-status-failed">工具证据已取得但校验阻塞：{record.toolFailure.code}。历史测量不代表可交付。</p>}
    </div><CandidateContext evidence={evidence}/></div>:<div className="@container space-y-3">
      <div className={expandedMode?"grid gap-3 @min-[680px]:grid-cols-[minmax(10rem,.65fr)_minmax(0,1.7fr)]":"grid gap-3 @min-[680px]:grid-cols-[minmax(9rem,.72fr)_minmax(0,1.6fr)] @min-[1030px]:grid-cols-[minmax(9rem,.65fr)_minmax(0,1.5fr)_minmax(15rem,1fr)]"}>
        <nav aria-label="Agent Loop 实际阶段" className="min-w-0 space-y-1.5 rounded border p-2"><h4 className="px-1 font-semibold">进度与角色</h4>{roleOrder.map((role,i)=>{const turn=i+1,list=roleProgress(turn),last=list.at(-1),done=last?.status==='accepted',skipped=objective?.skippedTurns?.some(x=>x.turn===turn),decision=last?.message?.structured,escalated=done&&decision&&'action' in decision&&decision.action==='escalate',selected=selectedTurn===turn;return <button type="button" aria-pressed={selected} onClick={()=>setExpanded(turn)} key={turn} className={'flex w-full flex-col items-start gap-1 rounded border p-2 text-left focus-visible:ring-2 focus-visible:ring-ring '+(selected?'border-primary bg-primary/5':'border-transparent hover:bg-muted/35')}><span className="flex w-full flex-wrap items-center gap-1"><span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted font-mono">{turn}</span><span className="font-medium">{roleLabels[role]}{turn===4?'回应':''}</span><Badge variant="outline" className={done&&!escalated?'text-status-done':terminal&&!done||escalated?'text-status-waiting':''}>{skipped?'条件跳过':escalated?'已转人工':done?'核验通过':last?terminal?'已停止':'待纠正':terminal?'未执行':'未收到结果'}</Badge></span><span className="break-all text-muted-foreground">{list.length}/3 次实际尝试{last?.message?' · '+last.message.providerModel:''}</span>{last?.reason&&<span className="break-all text-status-waiting">{last.reason}</span>}</button>;})}</nav>
        <div className="min-w-0 space-y-2 rounded border p-3" aria-label="当前角色操作与公开回复"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">阶段 {selectedTurn} · {roleLabels[roleOrder[selectedTurn-1]]}{selectedTurn===4?'回应':''}</h4><Badge variant="secondary">{roleProgress(selectedTurn).length}/3 次实际尝试</Badge></div>
          {roleProgress(selectedTurn).length?<ol className="space-y-2" aria-label={'第 '+selectedTurn+' 阶段实际尝试'}>{roleProgress(selectedTurn).map(attemptView)}</ol>:<p className="rounded border border-dashed p-3 text-muted-foreground">{objective?.skippedTurns?.some(x=>x.turn===selectedTurn)?'复核建议通过，已明确跳过开发回应，不生成回复。':terminal?'本阶段没有执行记录；Agent Loop 已停止。':'尚无本阶段真实调用结果。'}</p>}
        </div>
        {!expandedMode&&<aside className="min-w-0 space-y-2 @min-[680px]:col-span-2 @min-[1030px]:col-span-1" aria-label="当前代码与工具上下文"><div className="rounded border p-3"><h4 className="font-semibold">当前真实代码上下文</h4><CandidateContext evidence={evidence} compact/><Button size="sm" className="mt-2" variant="outline" onClick={()=>setTab('code')}>查看代码与测试证据</Button></div><div className="space-y-2 rounded border p-3" role="region" aria-label="实际工具测量证据"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">实际工具测量（非模型回答）</h4><Badge variant="outline">{evidence?'独立程序实测':record.toolFailure?'工具失败':'未取得证据'}</Badge></div>
      {evidence?<><p className="text-muted-foreground">验收程序实际执行：{formatTime(evidence.startedAt)} – {formatTime(evidence.finishedAt)}。模型的文字、判断不会修改下面的测量值。</p><div className="grid grid-cols-2 gap-2">{[['基线',evidence.verification.baseline],['候选',evidence.verification.candidate]].map(([name,run])=>{const r=run as NonNullable<CollaborationRecord['toolEvidence']>['verification']['baseline'];return <div key={String(name)} className="rounded border p-2"><div>{String(name)}：<Badge variant="outline">{r.passed?'实际通过':'实际失败'}</Badge></div><div className="text-lg font-semibold tabular-nums">{r.passedCases}/{r.total}</div>{r.upstreamTotal!==undefined&&<div className="text-muted-foreground">上游回归 {r.upstreamPassed}/{r.upstreamTotal}</div>}{r.minutes4_1Seconds!==undefined&&<p>4.1m = {r.minutes4_1Seconds}s</p>}{r.hours4_1Plus30sSeconds!==undefined&&<p>4.1h 30s = {r.hours4_1Plus30sSeconds}s</p>}</div>;})}</div><details><summary className="cursor-pointer font-medium">核对测试、Git 与冻结证据摘要</summary><div className="mt-2 space-y-1.5">{[['工具 Trace',evidence.traceId],['实际测量证据 SHA-256',evidence.digest],['基线提交',evidence.git.baseSha],['候选提交',evidence.git.headSha],['验收程序 SHA-256',evidence.verification.verifierSha256],['基线输出 SHA-256',evidence.verification.baseline.outputSha256],['候选输出 SHA-256',evidence.verification.candidate.outputSha256]].map(([name,value])=><div key={name}><div>{name}</div><div className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{value}</code><CopyButton text={value} label={'复制'+name}/></div></div>)}</div></details></>:record.toolFailure?<p role="alert" className="text-status-failed">实际工具执行失败：{record.toolFailure.code}。不会将模型意见当作测试通过。</p>:<p className="text-muted-foreground">尚未收到固定工具的真实结果。不得继续交付审批。</p>}{record.toolFailure&&evidence&&<p role="alert" className="text-status-failed">工具证据已取得但校验阻塞：{record.toolFailure.code}。历史测量不代表可交付。</p>}
    </div></aside>}
      </div>
    </div>}
    {terminal&&<p role="alert" className="rounded border border-status-waiting/40 bg-muted/25 p-3 text-status-waiting">后台已经停止。不存在自动重发或跳过停止条件的按钮；需要人工诊断当前工单。实际测试即使通过，也不代表角色协作或交付批准通过。</p>}
  </div>;
}

export function ModelCollaborationPanel({req,project,view:detailView,onView,onDelivery,expandedMode=false}:{req:SoloRequirement;project:string;view?:'run'|'code'|'trace';onView?:(_view:'run'|'code'|'trace')=>void;onDelivery?:()=>void;expandedMode?:boolean}){
  const pilot=collaborationPilot(req);const editPilot=req.delivery?.localCase==='github-pytimeparse-typed-materialization-v2';
  const {query,view,scope,username,fresh}=useCollaborationView(project,req.id,pilot);
  const client=useQueryClient();
  const alive=useRef(scope);const busy=useRef(false);
  const [working,setWorking]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [notice,setNotice]=useState<{text:string;warning?:boolean}|null>(null);
  const [draftOpen,setDraftOpen]=useState(false);
  const [ratingOpen,setRatingOpen]=useState<{turn:number;rating:HumanRating}|null>(null);
  useEffect(()=>{alive.current=scope;setNotice(null);setUncertain(false);setDraftOpen(false);setRatingOpen(null);return()=>{alive.current='';};},[scope]);
  const accessLost=collaborationDenied(query.error);
  useEffect(()=>{if(accessLost){setDraftOpen(false);setRatingOpen(null);setNotice(null);}},[accessLost]);
  const record=view?.collaboration;
  // A background terminal result changes the authoritative requirement independently
  // of the initial browser view. Refresh the ticket summary immediately rather than
  // leaving its heading at an obsolete lifecycle stage until the next list poll.
  const terminalRecord=record&&['succeeded','failed','needs_review','cancelled'].includes(record.status)?record.id+':'+record.status:'';
  useEffect(()=>{if(terminalRecord){
    void client.invalidateQueries({queryKey:['solo-dev','requirements',project]});
    void client.invalidateQueries({queryKey:['solo-dev','overview',project]});
    void client.invalidateQueries({queryKey:['solo-dev','workbench-requirement']});
  }},[terminalRecord,project,client]);
  const canStart=pilot&&fresh&&view?.enabled===true&&!record&&req.status==='planned'&&!!username&&!working;
  const namedReviewer=req.delivery?.reviewer;
  const reviewerKnown=!!namedReviewer&&(username===namedReviewer||username==='controller-admin');
  const delivered=deriveLoopState(req,record).phase==='done';
  const canRate=pilot&&fresh&&record?.status==='succeeded'&&delivered&&reviewerKnown&&!working;
  const canDraft=pilot&&fresh&&record?.status==='succeeded'&&delivered&&reviewerKnown&&!record.learningDraft&&!working;
  const refresh=async()=>{
    const next=await query.refetch();
    if(next.isSuccess)setUncertain(false);
  };
  const start=async()=>{
    if(!canStart||busy.current)return;
    busy.current=true;setWorking(true);setNotice(null);
    try{
      const receipt=await collaborationApi.start(project,req.id,traceKey(project,req.id));
      const observed=await collaborationApi.view(project,req.id);
      if(observed.collaboration?.id!==receipt.id)throw new Error('提交回执未读回');
      if(alive.current===scope){client.setQueryData(['solo-dev','collaboration',scope],observed);setUncertain(false);setNotice({text:'控制器已受理同一后台会话编号；关闭页面后可重新读取。受理不等于角色会话完成。'});}
    }catch{
      if(alive.current===scope){setUncertain(true);setNotice({text:'提交回执未确认或被拒绝，仅重新读取原工单，不自动重发。若服务端仍无记录，可手动用同一编号再次核对。',warning:true});}
    }finally{
      void client.invalidateQueries({queryKey:['solo-dev']});if(alive.current===scope)setWorking(false);busy.current=false;
    }
  };
  const submitRating=async()=>{
    if(!canRate||busy.current||!record||!ratingOpen||record.ratings?.some(x=>x.turn===ratingOpen.turn))return;
    const chosen=ratingOpen;busy.current=true;setWorking(true);setNotice(null);
    try{
      const receipt=await collaborationApi.rate(project,req.id,chosen.turn,chosen.rating);const observed=await collaborationApi.view(project,req.id);
      const actual=observed.collaboration?.ratings?.find(x=>x.turn===chosen.turn),sent=receipt.ratings?.find(x=>x.turn===chosen.turn);
      if(receipt.id!==record.id||observed.collaboration?.id!==receipt.id||actual?.rating!==chosen.rating||sent?.rating!==actual.rating||sent.actor!==actual.actor||sent.at!==actual.at)throw new Error('标注读回不一致');
      if(alive.current===scope){client.setQueryData(['solo-dev','collaboration',scope],observed);setNotice({text:'人工运营反馈已独立读回确认，不修改模型。'});}
    }catch{if(alive.current===scope)setNotice({text:'人工标注回执未确认；仅刷新原记录，不自动重发。',warning:true});}
    finally{void client.invalidateQueries({queryKey:['solo-dev']});if(alive.current===scope){setWorking(false);setRatingOpen(null);}busy.current=false;}
  };
  const optInDraft=async()=>{
    if(!canDraft||busy.current||!record)return;
    busy.current=true;setWorking(true);setNotice(null);
    try{
      const receipt=await collaborationApi.learningDraft(project,req.id);const observed=await collaborationApi.view(project,req.id);
      if(receipt.id!==record.id||observed.collaboration?.id!==receipt.id||!receipt.learningDraft||observed.collaboration.learningDraft?.id!==receipt.learningDraft.id)throw new Error('草稿回执不一致');
      if(alive.current===scope){client.setQueryData(['solo-dev','collaboration',scope],observed);setNotice({text:'独立读回确认学习草稿已保存，未发布共享技能或安装到 Worker。'});}
    }catch{if(alive.current===scope)setNotice({text:'学习草稿回执未确认；刷新原记录，不自动重试。',warning:true});}
    finally{void client.invalidateQueries({queryKey:['solo-dev']});if(alive.current===scope){setWorking(false);setDraftOpen(false);}busy.current=false;}
  };
  const downloadAudit=async()=>{
    if(!fresh||!record||accessLost||working||busy.current)return;
    busy.current=true;setWorking(true);setNotice(null);
    try{
      const result=await collaborationApi.auditExport(project,req.id);
      if(result.collaboration.id!==record.id)throw new Error('审计编号不一致');
      if(alive.current!==scope)return;
      const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download='collaboration-operation-audit-'+record.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      setNotice({text:'已下载该工单的脱敏运营审计记录。未修改协作状态或模型权重。'});
    }catch{if(alive.current===scope)setNotice({text:'运营审计记录读取失败或权限失效。未导出数据。',warning:true});}
    finally{if(alive.current===scope)setWorking(false);busy.current=false;}
  };
  if(!pilot)return null;
  return <section aria-label="真实模型协作对话" className={expandedMode?"min-w-0 space-y-3 text-sm":`${panel} min-w-0 space-y-3 p-4 text-xs`}>
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">{expandedMode?"实际执行记录":"Agent Loop 协作工作台"}</h3>{!expandedMode&&<p className="mt-1 text-muted-foreground">仅展示 Controller 收到并持久化的公开角色任务回复，不展示内部推理、凭据或虚构的消息。</p>}</div><Button size="sm" variant="outline" disabled={query.isFetching||working||!username} onClick={()=>void refresh()}>刷新协作记录</Button>{record&&<Button asChild size="sm" variant="outline"><a href={'#'+hashForSection('durable-task-center')+'?'+new URLSearchParams({project,requirement:req.id,run:record.id,kind:'solo_dev_collaboration'})}>后台任务详情</a></Button>}{record&&<Button size="sm" variant="outline" disabled={!fresh||working} onClick={()=>void downloadAudit()}>下载运营审计 JSON</Button>}</div>
    {!fresh&&<p role={query.isError?'alert':'status'} className="text-status-waiting">{collaborationDenied(query.error)?'访问失效或接口不可用，已隐藏此前读取的协作记录。':query.isError?'协作记录读取失败，操作暂停。':'读取 Controller 当前协作状态…'}</p>}
    {fresh&&!view?.enabled&&!record&&<p className="rounded-md border bg-muted/35 p-3 text-muted-foreground">{(view?.required||editPilot)?'当前工单要求真实协作，但可信模型或后台服务不可用，独立验收已暂停。':'当前未启用可信模型配置，没有已记录的真实对话。角色计划不等于模型已运行。'}</p>}
    {fresh&&view?.enabled&&!record&&<div className="space-y-2 rounded-md border p-3"><p>可信模型配置已登记（并不证明在线）。{editPilot?'后台先测原始 Git 基线，再由模型选择受限编辑动作，受信工具生成实际候选、独立测试与具名审核；模型不自由写代码。':'后台先取得固定工具证据，再执行规划、开发建议、复核、开发回应、测试建议；具体能力与结果以服务端返回策略为准。'}</p><Button size="sm" disabled={!canStart} onClick={()=>void start()}>{uncertain?'用同一编号核对提交':editPilot?'启动受信代码生成':'启动真实角色协作'}</Button></div>}
    {record&&<>
      {!expandedMode&&<div className="flex flex-wrap items-center gap-2 rounded border p-2"><span className="text-muted-foreground">同一工单：<code>{req.id}</code> · {record.policy==='trusted-edit-action-v2'?'模型只选择动作，实际工具创建候选；源码、Git、测试及独立审核证据见本工单。':'角色会话为建议；实际补丁 SHA、独立测试与交付回执见本工单证据。'}</span><Button size="sm" variant="outline" onClick={()=>onDelivery?onDelivery():document.querySelector('[aria-label="交付证据与独立审核"]')?.scrollIntoView({block:'start',behavior:'auto'})}>查看实际 Git / 测试证据</Button></div>}
      <div className="space-y-2 rounded-md border bg-muted/25 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant="outline">{record.policy==='trusted-edit-action-v2'&&record.status==='succeeded'?'候选与独立测试已完成':statusLabels[record.status]}</Badge><Badge variant="secondary">{record.policy==='trusted-edit-action-v2'?'单模型动作选择 · 无模型复核':!record.reviewerModel||record.reviewerModel===record.model?'同一模型标识 · 独立角色会话':record.operatorArtifactSha256&&record.reviewerOperatorArtifactSha256?record.operatorArtifactSha256===record.reviewerOperatorArtifactSha256?'不同模型别名 · 声明权重相同':'不同模型标识 · 声明权重不同':'不同模型标识 · 权重未独立证明'}</Badge></div>
        <details open={!record.policy} className="min-w-0"><summary className="cursor-pointer font-medium">模型身份、协作编号与凭证</summary><p className="mt-2 leading-relaxed">{record.policy==='trusted-edit-action-v2'?'本策略只接受实际模型选择许可动作；源码由受信确定性工具生成，独立测试与具名审核分别执行。':!record.reviewerModel||record.reviewerModel===record.model?'一个配置模型按独立角色轮次协作，不是多个不同权重模型。':'规划、开发及测试角色使用主模型，复核角色使用独立配置模型；实际每轮模型以后端提供方回执为准。'}{record.policy!=='trusted-edit-action-v2'&&'模型回复只提供建议或互审意见，不代表实际修改候选代码、业务测试或批准交付。'}</p>
        <dl className="space-y-1.5"><div><dt className="text-muted-foreground">发起人</dt><dd className="break-all">{record.actor}</dd></div><div><dt className="text-muted-foreground">模型配置别名</dt><dd className="break-all font-mono">{record.model}</dd></div><div><dt className="text-muted-foreground">协作编号</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{record.id}</code><CopyButton text={record.id} label="复制协作编号"/></dd></div>
        {record.reviewerModel&&<div><dt className="text-muted-foreground">复核模型配置别名</dt><dd className="break-all font-mono">{record.reviewerModel}</dd></div>}{record.reviewerOperatorArtifactSha256&&<div><dt className="text-muted-foreground">运维声明的复核模型文件 SHA-256</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{record.reviewerOperatorArtifactSha256}</code><CopyButton text={record.reviewerOperatorArtifactSha256} label="复制复核模型文件摘要"/></dd></div>}{record.operatorArtifactSha256&&<div><dt className="text-muted-foreground">运维声明的模型文件 SHA-256</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{record.operatorArtifactSha256}</code><CopyButton text={record.operatorArtifactSha256} label="复制模型文件摘要"/></dd></div>}
        <div className="grid gap-2 sm:grid-cols-2"><div>开始记录：{formatTime(record.createdAt)}</div><div>最近更新：{formatTime(record.updatedAt)}</div></div></dl></details>
      </div>
      <>{record.policy==='trusted-edit-action-v2'?<><CollaborationCancelControl key={record.id} record={record} fresh={fresh&&!working} onObserved={observed=>client.setQueryData(['solo-dev','collaboration',scope],observed)} onRefresh={()=>{void client.invalidateQueries({queryKey:['solo-dev']});void client.invalidateQueries({queryKey:['solo-dev-task-center']});}}/><MaterializationWorkbench key={record.id} record={record} req={req} view={detailView} onView={onView} expandedMode={expandedMode} canRate={canRate} onRate={(turn,rating)=>setRatingOpen({turn,rating})}/></>:record.policy==='evidence-first-v1'?<><CollaborationCancelControl key={record.id} record={record} fresh={fresh&&!working} onObserved={observed=>client.setQueryData(['solo-dev','collaboration',scope],observed)} onRefresh={()=>{void client.invalidateQueries({queryKey:['solo-dev']});void client.invalidateQueries({queryKey:['solo-dev-task-center']});}}/><EvidenceOrchestration key={record.id} record={record} req={req} view={detailView} onView={onView} expandedMode={expandedMode} canRate={canRate} onRate={(turn,rating)=>setRatingOpen({turn,rating})}/></>:<div><h4 className="mb-2 font-semibold">真实角色消息（{record.messages.length}/5）</h4>{record.messages.length?<ol className="space-y-2" aria-label="角色会话消息">{record.messages.map((m,i)=><Turn key={m.traceId} message={m} prior={record.messages[i-1]} rating={record.ratings?.find(x=>x.turn===m.turn)} canRate={canRate} onRate={rating=>setRatingOpen({turn:m.turn,rating})}/>)}</ol>:<p className="rounded border border-dashed p-3 text-muted-foreground">尚未收到实际模型输出，不展示占位对话。</p>}</div>}</>
      {(!expandedMode||detailView==='run')&&record.reviewVerdict&&<div className="space-y-1 rounded border p-2"><h4 className="font-semibold">模型复核意见（非审批）</h4><Badge variant="outline">{record.reviewVerdict==='approve'?'模型提出通过建议':record.reviewVerdict==='changes_requested'?'模型提出修改意见':'模型意见未确定'}</Badge><p className="text-muted-foreground">{record.policy==='evidence-first-v1'&&record.objective?.skippedTurns?.some(x=>x.turn===4)?'复核建议通过，后台明确跳过开发回应阶段。':record.policy==='evidence-first-v1'?'复核意见将由后台规则决定后续回应、有限纠正或转人工。':'第 4 轮开发角色回应第 3 轮模型复核。'} 真正独立验收和具名人工审核仍需另行执行。</p></div>}
      {record.failure&&<p role="alert" className="rounded border border-status-failed/40 bg-status-failed/5 p-2 text-status-failed">第 {record.failure.turn} 轮（{roleLabels[record.failure.role]}）未确认完成：{record.failure.code}。无伪造回复，需人工核对。</p>}
      {record.error&&!record.failure&&<p role="alert" className="text-status-failed">协作异常：{record.error}</p>}
      {record.reward&&<div className="space-y-2 rounded border p-3" role="region" aria-label="实际会话计分"><div className="flex flex-wrap justify-between gap-1"><h4 className="font-semibold">过程反馈与计分</h4><Badge variant="outline">模型权重未训练</Badge></div><div className="grid grid-cols-3 gap-2">{[['得分',record.reward.score],['格式/长度合规',record.reward.positive],['格式/失败扣分',record.reward.penalties]].map(([title,n])=><div key={title} className="rounded bg-muted/25 p-2"><div className="text-muted-foreground">{title}</div><div className="text-lg font-semibold tabular-nums">{n}</div></div>)}</div><p className="text-muted-foreground">只记录回复完成与格式/长度等客观合规数量及失败/截断扣分，不评价答案正确性，不代表角色质量或模型权重更新。</p></div>}
      {record.factualRubric&&<div className="space-y-2 rounded border p-3" role="region" aria-label="固定事实质量核对">
        <div className="flex flex-wrap justify-between gap-1"><h4 className="font-semibold">固定事实质量核对</h4><Badge variant="outline">{record.factualRubric.qualityStatus==='factual_fields_match'?'固定事实字段匹配':'必须人工核对'}</Badge></div>
        <p className="text-muted-foreground">规则 {record.factualRubric.policyVersion} 仅检测预定义事实，不是语义正确性评分。实际业务测试、独立审核不能省略。</p>
        <div className="grid grid-cols-3 gap-2">{[['事实匹配',record.factualRubric.passed],['规则扣分',record.factualRubric.penalties],['事实得分',record.factualRubric.score]].map(([title,n])=><div key={title} className="rounded bg-muted/25 p-2">{title}<div className="text-lg font-semibold tabular-nums">{n}</div></div>)}</div>
        <ul className="space-y-1.5">{record.factualRubric.checks.map(c=><li className="rounded border p-2" key={c.key}><div className="flex flex-wrap items-center gap-1"><Badge variant="outline">第 {c.turn} 轮</Badge><span className={c.status==='pass'?'text-status-done':'text-status-waiting'}>{resultLabels[c.status]}</span><code className="break-all">{c.key}</code></div><p className="mt-1 break-words">预期：{c.expected}</p><p className="break-words text-muted-foreground">实际：{c.observed??'未获得明确字段'}</p></li>)}</ul>
      </div>}
      {(!expandedMode||detailView==='run')&&delivered&&<p className="text-muted-foreground">仅原实名独立审核人可以对每轮公开回复明确选择一个不可变运营反馈，用于人工总结流程经验，不修改模型。</p>}
      {(!expandedMode||detailView==='run')&&record.learningDraft&&<div className="space-y-2 rounded border p-3" role="region" aria-label="学习与技能沉淀草稿"><h4 className="font-semibold">交付后学习草稿</h4><Badge variant="outline">草稿 · 未发布共享技能</Badge>{record.trainingExportedAt&&<p>历史脱敏样本导出：{formatTime(record.trainingExportedAt)}（未训练）</p>}<p className="text-muted-foreground">原实名审核人选择保存：{record.learningDraft.author} · {formatTime(record.learningDraft.createdAt)}</p><p className="whitespace-pre-wrap break-words">{record.learningDraft.content}</p><CopyButton text={record.learningDraft.id} label="复制学习草稿编号"/></div>}
      {(!expandedMode||detailView==='run')&&!record.learningDraft&&<div className="space-y-2 rounded border p-2"><p className="text-muted-foreground">没有学习草稿。只有实际验收及候选交付完成后，原实名独立审核人可明确选择保存草稿；不自动发布技能或训练。</p><Button size="sm" variant="outline" disabled={!canDraft} onClick={()=>setDraftOpen(true)}>沉淀学习草稿</Button></div>}
    </>}
    {!accessLost&&notice&&<p role={notice.warning?'alert':'status'} className={notice.warning?'text-status-waiting':'text-status-done'}>{notice.text}</p>}
    <Dialog open={!!ratingOpen} onOpenChange={v=>{if(!v&&!working)setRatingOpen(null);}}><DialogContent className="max-w-md"><DialogTitle>确认不可变运营反馈</DialogTitle><DialogDescription>第 {ratingOpen?.turn} 轮：{ratingOpen&&ratingLabels[ratingOpen.rating]}。只保存该次实名评价，不改写模型回复或自动训练。</DialogDescription><DialogFooter><Button variant="outline" disabled={working} onClick={()=>setRatingOpen(null)}>取消</Button><Button disabled={!canRate||!ratingOpen} onClick={()=>void submitRating()}>确认标注</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={draftOpen} onOpenChange={v=>{if(!working)setDraftOpen(v);}}><DialogContent className="max-w-md"><DialogTitle>确认沉淀学习草稿</DialogTitle><DialogDescription>仅保存已真实交付工单的公开经验与冻结证据引用，不自动发布共享技能、不安装、不更新模型。</DialogDescription><DialogFooter><Button variant="outline" disabled={working} onClick={()=>setDraftOpen(false)}>取消</Button><Button disabled={!canDraft} onClick={()=>void optInDraft()}>确认仅保存草稿</Button></DialogFooter></DialogContent></Dialog>

  </section>;
}
