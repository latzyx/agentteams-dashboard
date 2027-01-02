'use client';
import { useEffect,useRef,useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog,DialogContent,DialogTitle,DialogDescription,DialogFooter } from '@/components/ui/dialog';
import { CopyButton } from '@/components/dashboard/copy-button';
import { collaborationApi,type CollaborationMessage,type TrainingExport,type HumanRating,type CollaborationRecord } from '@/lib/solo-dev-collaboration-api';
import type { SoloRequirement } from '@/lib/solo-dev-api';
import { collaborationDenied,useCollaborationView } from './use-collaboration-view';
import { formatTime,panel } from './solo-dev-ui';
const roleLabels={planner:'规划',developer:'开发',reviewer:'复核',tester:'测试建议'} as const;
const statusLabels={queued:'等待后台执行',running:'角色会话执行中',succeeded:'角色会话已完成',failed:'角色会话失败',needs_review:'需人工核对'} as const;
const ratingLabels={positive:'正向样本',negative:'负向样本',neutral:'中性样本'};
const screeningLabels={negative_or_incomplete:'负向或不完整，待筛查',factual_fields_match_requires_review:'固定事实匹配，仍待审核',unrated_requires_review:'未评级，待审核'};
const resultLabels={pass:'事实字段匹配',missing:'未给出必要事实',contradictory:'与固定事实矛盾'};
const traceKey=(project:string,requirement:string)=>`collaboration-first-${project}-${requirement}`.slice(0,128);
export const collaborationPilot=(req:SoloRequirement)=>req.delivery?.mode==='local_verified_fixture'&&!!req.delivery.localCase?.startsWith('github-');

function Turn({message,prior,rating,onRate,canRate}:{message:CollaborationMessage;prior?:CollaborationMessage;rating?:NonNullable<CollaborationRecord['ratings']>[number];onRate?:(_rating:HumanRating)=>void;canRate?:boolean}) {
  return <li className="min-w-0 space-y-2 rounded-lg border p-3">
    <div className="flex flex-wrap items-center gap-2"><span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-mono">{message.turn}</span><Badge variant="outline">{roleLabels[message.role]}</Badge><span className="ml-auto text-muted-foreground">{formatTime(message.startedAt)}</span></div>
    <p className="break-words text-muted-foreground">实际模型：{message.providerModel} · 结束 {formatTime(message.finishedAt)}{prior&&<> · 回复第 {prior.turn} 轮（{roleLabels[prior.role]}）</>}</p>
    <div className="space-y-1 rounded-md bg-muted/35 p-2.5">
      <div className="flex items-center justify-between"><span className="text-muted-foreground">公开角色任务回复{message.redacted?'（已脱敏）':''}{message.truncated?'（提供方长度上限）':''}</span><CopyButton text={message.content} label={'复制第'+message.turn+'轮回复'}/></div>
      <p className="whitespace-pre-wrap break-words leading-relaxed">{message.content}</p>
    </div>
    {rating?<p className="text-muted-foreground">人工标注：{ratingLabels[rating.rating]} · {rating.actor} · {formatTime(rating.at)}（固定标注）</p>:canRate&&<div className="flex flex-wrap gap-1.5" aria-label={'第'+message.turn+'轮人工标注'}>{(['positive','negative','neutral'] as const).map(v=><Button key={v} size="sm" variant="outline" onClick={()=>onRate?.(v)}>{ratingLabels[v]}</Button>)}</div>}
    <details className="text-muted-foreground"><summary className="cursor-pointer font-medium">实际调用凭证与摘要</summary>
      <dl className="mt-2 space-y-1.5">{message.promptTokens!==undefined&&message.completionTokens!==undefined&&<div>提供方实报 Token：输入 {message.promptTokens} / 输出 {message.completionTokens}</div>}
        {[['Trace ID',message.traceId],['上一轮 Trace',message.replyTo],['发送任务摘要 SHA-256',message.promptSha256],['输出摘要 SHA-256',message.outputSha256]].map(([label,value])=>value&&<div key={label}><dt>{label}</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{value}</code><CopyButton text={value} label={'复制'+label+' '+message.turn}/></dd></div>)}
      </dl>
    </details>
  </li>;
}

export function ModelCollaborationPanel({req,project}:{req:SoloRequirement;project:string}){
  const pilot=collaborationPilot(req);
  const {query,view,scope,username,fresh}=useCollaborationView(project,req.id,pilot);
  const client=useQueryClient();
  const alive=useRef(scope);const busy=useRef(false);
  const [working,setWorking]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [notice,setNotice]=useState<{text:string;warning?:boolean}|null>(null);
  const [exportOpen,setExportOpen]=useState(false);
  const [draftOpen,setDraftOpen]=useState(false);
  const [ratingOpen,setRatingOpen]=useState<{turn:number;rating:HumanRating}|null>(null);
  const [exportResult,setExportResult]=useState<TrainingExport|null>(null);
  useEffect(()=>{alive.current=scope;setNotice(null);setUncertain(false);setExportOpen(false);setDraftOpen(false);setRatingOpen(null);setExportResult(null);return()=>{alive.current='';};},[scope]);
  const accessLost=collaborationDenied(query.error);
  useEffect(()=>{if(accessLost){setExportResult(null);setDraftOpen(false);setExportOpen(false);setRatingOpen(null);setNotice(null);}},[accessLost]);
  const record=view?.collaboration;
  const canStart=pilot&&fresh&&view?.enabled===true&&!record&&req.status==='planned'&&!!username&&!working;
  const namedReviewer=req.delivery?.reviewer;
  const reviewerKnown=!!namedReviewer&&(username===namedReviewer||username==='controller-admin');
  const delivered=req.status==='done'&&req.delivery?.publication?.status==='published';
  const canRate=pilot&&fresh&&record?.status==='succeeded'&&delivered&&reviewerKnown&&!working;
  const canDraft=pilot&&fresh&&record?.status==='succeeded'&&delivered&&reviewerKnown&&!record.learningDraft&&!working;
  const canExport=pilot&&fresh&&record?.status==='succeeded'&&delivered&&reviewerKnown&&!!record.learningDraft&&!working;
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
      if(alive.current===scope){client.setQueryData(['solo-dev','collaboration',scope],observed);setNotice({text:'人工样本标注已独立读回确认，未训练模型。'});}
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
  const optInExport=async()=>{
    if(!canExport||busy.current||!record)return;
    busy.current=true;setWorking(true);setNotice(null);setExportResult(null);
    try{const result=await collaborationApi.trainingExport(project,req.id);
      if(result.model!==record.model||result.score!==record.reward?.score||result.examples.length!==record.messages.length||result.examples.some((e,i)=>e.role!==record.messages[i].role||e.model!==record.messages[i].model||e.outputSha256!==record.messages[i].outputSha256||e.response!==record.messages[i].content))throw new Error('样本与原始公开回复不一致');
      if(alive.current===scope){setExportResult(result);setNotice({text:'已取得服务端脱敏训练样本；没有训练、微调、模型发布或外部传输。'});}
    }catch{if(alive.current===scope)setNotice({text:'样本导出未确认；不会自动重试或训练模型。',warning:true});}
    finally{if(alive.current===scope){setWorking(false);setExportOpen(false);}busy.current=false;}
  };
  const download=()=>{
    if(!exportResult||accessLost)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(exportResult,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='collaboration-training-examples.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  if(!pilot)return null;
  return <section aria-label="真实模型协作对话" className={`${panel} min-w-0 space-y-3 p-4 text-xs`}>
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold">真实模型协作对话</h3><p className="mt-1 text-muted-foreground">仅展示 Controller 收到并持久化的公开角色任务回复，不展示内部推理、凭据或虚构的消息。</p></div><Button size="sm" variant="outline" disabled={query.isFetching||working||!username} onClick={()=>void refresh()}>刷新协作记录</Button></div>
    {!fresh&&<p role={query.isError?'alert':'status'} className="text-status-waiting">{collaborationDenied(query.error)?'访问失效或接口不可用，已隐藏此前读取的协作记录。':query.isError?'协作记录读取失败，操作暂停。':'读取 Controller 当前协作状态…'}</p>}
    {fresh&&!view?.enabled&&!record&&<p className="rounded-md border bg-muted/35 p-3 text-muted-foreground">{view?.required?'当前工单要求真实协作，但可信模型或后台服务不可用，独立验收已暂停。':'当前未启用可信模型配置，没有已记录的真实对话。角色计划不等于模型已运行。'}</p>}
    {fresh&&view?.enabled&&!record&&<div className="space-y-2 rounded-md border p-3"><p>可信模型配置已登记（并不证明在线）。将由后台逐轮发起规划、开发建议、复核、开发回应、测试建议。</p><Button size="sm" disabled={!canStart} onClick={()=>void start()}>{uncertain?'用同一编号核对提交':'启动真实角色协作'}</Button></div>}
    {record&&<>
      <div className="flex flex-wrap items-center gap-2 rounded border p-2"><span className="text-muted-foreground">同一工单：<code>{req.id}</code> · 角色会话为建议；实际补丁 SHA、独立测试与交付回执见本工单证据。</span><Button size="sm" variant="outline" onClick={()=>document.querySelector('[aria-label="交付证据与独立审核"]')?.scrollIntoView({block:'start',behavior:'auto'})}>查看实际 Git / 测试证据</Button></div>
      <div className="space-y-2 rounded-md border bg-muted/25 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant="outline">{statusLabels[record.status]}</Badge><Badge variant="secondary">{!record.reviewerModel||record.reviewerModel===record.model?'同一模型标识 · 独立角色会话':record.operatorArtifactSha256&&record.reviewerOperatorArtifactSha256?record.operatorArtifactSha256===record.reviewerOperatorArtifactSha256?'不同模型别名 · 声明权重相同':'不同模型标识 · 声明权重不同':'不同模型标识 · 权重未独立证明'}</Badge></div>
        <p className="leading-relaxed">{!record.reviewerModel||record.reviewerModel===record.model?'一个配置模型按独立角色轮次协作，不是多个不同权重模型。':'规划、开发及测试角色使用主模型，复核角色使用独立配置模型；实际每轮模型以后端提供方回执为准。'}模型回复只提供建议或互审意见，不代表实际修改候选代码、业务测试或批准交付。</p>
        <dl className="space-y-1.5"><div><dt className="text-muted-foreground">发起人</dt><dd className="break-all">{record.actor}</dd></div><div><dt className="text-muted-foreground">模型配置别名</dt><dd className="break-all font-mono">{record.model}</dd></div><div><dt className="text-muted-foreground">协作编号</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{record.id}</code><CopyButton text={record.id} label="复制协作编号"/></dd></div>
        {record.reviewerModel&&<div><dt className="text-muted-foreground">复核模型配置别名</dt><dd className="break-all font-mono">{record.reviewerModel}</dd></div>}{record.reviewerOperatorArtifactSha256&&<div><dt className="text-muted-foreground">运维声明的复核模型文件 SHA-256</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{record.reviewerOperatorArtifactSha256}</code><CopyButton text={record.reviewerOperatorArtifactSha256} label="复制复核模型文件摘要"/></dd></div>}{record.operatorArtifactSha256&&<div><dt className="text-muted-foreground">运维声明的模型文件 SHA-256</dt><dd className="flex items-start gap-1"><code className="min-w-0 flex-1 break-all">{record.operatorArtifactSha256}</code><CopyButton text={record.operatorArtifactSha256} label="复制模型文件摘要"/></dd></div>}
        <div className="grid gap-2 sm:grid-cols-2"><div>开始记录：{formatTime(record.createdAt)}</div><div>最近更新：{formatTime(record.updatedAt)}</div></div></dl>
      </div>
      <div><h4 className="mb-2 font-semibold">真实角色消息（{record.messages.length}/5）</h4>{record.messages.length?<ol className="space-y-2" aria-label="角色会话消息">{record.messages.map((m,i)=><Turn key={m.traceId} message={m} prior={record.messages[i-1]} rating={record.ratings?.find(x=>x.turn===m.turn)} canRate={canRate} onRate={rating=>setRatingOpen({turn:m.turn,rating})}/>)}</ol>:<p className="rounded border border-dashed p-3 text-muted-foreground">尚未收到实际模型输出，不展示占位对话。</p>}</div>
      {record.reviewVerdict&&<div className="space-y-1 rounded border p-2"><h4 className="font-semibold">模型复核意见（非审批）</h4><Badge variant="outline">{record.reviewVerdict==='approve'?'模型提出通过建议':record.reviewVerdict==='changes_requested'?'模型提出修改意见':'模型意见未确定'}</Badge><p className="text-muted-foreground">第 4 轮开发角色回应第 3 轮模型复核；真正独立验收和具名人工审核仍需另行执行。</p></div>}
      {record.failure&&<p role="alert" className="rounded border border-status-failed/40 bg-status-failed/5 p-2 text-status-failed">第 {record.failure.turn} 轮（{roleLabels[record.failure.role]}）未确认完成：{record.failure.code}。无伪造回复，需人工核对。</p>}
      {record.error&&!record.failure&&<p role="alert" className="text-status-failed">协作异常：{record.error}</p>}
      {record.reward&&<div className="space-y-2 rounded border p-3" role="region" aria-label="实际会话计分"><div className="flex flex-wrap justify-between gap-1"><h4 className="font-semibold">过程反馈与计分</h4><Badge variant="outline">模型权重未训练</Badge></div><div className="grid grid-cols-3 gap-2">{[['得分',record.reward.score],['格式/长度合规',record.reward.positive],['格式/失败扣分',record.reward.penalties]].map(([title,n])=><div key={title} className="rounded bg-muted/25 p-2"><div className="text-muted-foreground">{title}</div><div className="text-lg font-semibold tabular-nums">{n}</div></div>)}</div><p className="text-muted-foreground">只记录回复完成与格式/长度等客观合规数量及失败/截断扣分，不评价答案正确性，不代表强化学习、微调或模型权重更新。</p></div>}
      {record.factualRubric&&<div className="space-y-2 rounded border p-3" role="region" aria-label="固定事实质量核对">
        <div className="flex flex-wrap justify-between gap-1"><h4 className="font-semibold">固定事实质量核对</h4><Badge variant="outline">{record.factualRubric.qualityStatus==='factual_fields_match'?'固定事实字段匹配':'必须人工核对'}</Badge></div>
        <p className="text-muted-foreground">规则 {record.factualRubric.policyVersion} 仅检测预定义事实，不是语义正确性评分。实际业务测试、独立审核不能省略。</p>
        <div className="grid grid-cols-3 gap-2">{[['事实匹配',record.factualRubric.passed],['规则扣分',record.factualRubric.penalties],['事实得分',record.factualRubric.score]].map(([title,n])=><div key={title} className="rounded bg-muted/25 p-2">{title}<div className="text-lg font-semibold tabular-nums">{n}</div></div>)}</div>
        <ul className="space-y-1.5">{record.factualRubric.checks.map(c=><li className="rounded border p-2" key={c.key}><div className="flex flex-wrap items-center gap-1"><Badge variant="outline">第 {c.turn} 轮</Badge><span className={c.status==='pass'?'text-status-done':'text-status-waiting'}>{resultLabels[c.status]}</span><code className="break-all">{c.key}</code></div><p className="mt-1 break-words">预期：{c.expected}</p><p className="break-words text-muted-foreground">实际：{c.observed??'未获得明确字段'}</p></li>)}</ul>
      </div>}
      {delivered&&<p className="text-muted-foreground">仅原实名独立审核人可以对每轮公开回复明确选择一个不可变正向、负向或中性样本标注。标注不是模型训练。</p>}
      {record.learningDraft&&<div className="space-y-2 rounded border p-3" role="region" aria-label="学习与技能沉淀草稿"><h4 className="font-semibold">交付后学习草稿</h4><Badge variant="outline">草稿 · 未发布共享技能</Badge>{record.trainingExportedAt&&<p>曾导出脱敏样本：{formatTime(record.trainingExportedAt)}（未训练）</p>}<p className="text-muted-foreground">原实名审核人选择保存：{record.learningDraft.author} · {formatTime(record.learningDraft.createdAt)}</p><p className="whitespace-pre-wrap break-words">{record.learningDraft.content}</p><CopyButton text={record.learningDraft.id} label="复制学习草稿编号"/><Button size="sm" variant="outline" disabled={!canExport} onClick={()=>setExportOpen(true)}>导出脱敏训练样本</Button></div>}
      {!record.learningDraft&&<div className="space-y-2 rounded border p-2"><p className="text-muted-foreground">没有学习草稿。只有实际验收及候选交付完成后，原实名独立审核人可明确选择保存草稿；不自动发布技能或训练。</p><Button size="sm" variant="outline" disabled={!canDraft} onClick={()=>setDraftOpen(true)}>沉淀学习草稿</Button></div>}
    </>}
    {!accessLost&&notice&&<p role={notice.warning?'alert':'status'} className={notice.warning?'text-status-waiting':'text-status-done'}>{notice.text}</p>}
    {!accessLost&&exportResult&&<div className="rounded border p-3"><p>已取得 {exportResult.examples.length} 条脱敏样本 · {exportResult.model}</p><p className="text-muted-foreground">trainingPerformed: false · screeningRequired: true；样本仍需质量筛查并独立审批训练作业。</p><ul className="mt-1 space-y-1">{exportResult.examples.map((e,i)=><li key={i}>第 {i+1} 轮 · {roleLabels[e.role]} · {screeningLabels[e.label]} {e.humanRating?('· 人工 '+ratingLabels[e.humanRating]):''}</li>)}</ul><Button variant="outline" size="sm" onClick={download}>下载 JSON 样本</Button></div>}
    <Dialog open={!!ratingOpen} onOpenChange={v=>{if(!v&&!working)setRatingOpen(null);}}><DialogContent className="max-w-md"><DialogTitle>确认不可变样本标注</DialogTitle><DialogDescription>第 {ratingOpen?.turn} 轮：{ratingOpen&&ratingLabels[ratingOpen.rating]}。只保存该次实名评价，不改写模型回复或自动训练。</DialogDescription><DialogFooter><Button variant="outline" disabled={working} onClick={()=>setRatingOpen(null)}>取消</Button><Button disabled={!canRate||!ratingOpen} onClick={()=>void submitRating()}>确认标注</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={draftOpen} onOpenChange={v=>{if(!working)setDraftOpen(v);}}><DialogContent className="max-w-md"><DialogTitle>确认沉淀学习草稿</DialogTitle><DialogDescription>仅保存已真实交付工单的公开经验与冻结证据引用，不自动发布共享技能、不安装、不更新模型。</DialogDescription><DialogFooter><Button variant="outline" disabled={working} onClick={()=>setDraftOpen(false)}>取消</Button><Button disabled={!canDraft} onClick={()=>void optInDraft()}>确认仅保存草稿</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={exportOpen} onOpenChange={v=>{if(!working)setExportOpen(v);}}><DialogContent className="max-w-md"><DialogTitle>确认导出脱敏训练样本</DialogTitle><DialogDescription>此操作仅将固定公共角色任务与已脱敏的回复作为 JSON 导出，不会执行模型微调或向外部平台发送训练数据。</DialogDescription><DialogFooter><Button variant="outline" disabled={working} onClick={()=>setExportOpen(false)}>取消</Button><Button disabled={!canExport} onClick={()=>void optInExport()}>确认只导出样本</Button></DialogFooter></DialogContent></Dialog>
  </section>;
}
