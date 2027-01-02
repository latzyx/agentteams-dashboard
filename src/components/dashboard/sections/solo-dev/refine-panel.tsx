'use client';

import { useQuery } from '@tanstack/react-query';
import { FlaskConical, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  refineStatusLabels, refineVerdictLabels, soloDevApi, soloDevError, statusLabels,
  type RefineExperiment, type RefineOutcome, type SoloRequirement,
} from '@/lib/solo-dev-api';
import { StatusPill } from './status-pill';
import { chip, formatTime, panel, sectionHead } from './solo-dev-ui';

function OutcomeBlock({ label, outcome }: { label: string; outcome?: RefineOutcome | null }) {
  if (!outcome) return <div className="rounded-lg border p-2 text-xs text-muted-foreground">{label}：暂无结果</div>;
  return (
    <div className="space-y-1 rounded-lg border p-2 text-xs">
      <div className="font-medium">{label}</div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
        <span>历史状态：{statusLabels[outcome.status as keyof typeof statusLabels] ?? outcome.status}</span>
        <span>自修：{outcome.healAttempts} 次</span>
        <span>历史合回标记：{outcome.merged ? '是' : '否'}（未独立核验）</span>
        <span>历史检查：{outcome.checksPassed}/{outcome.checksTotal}</span>
      </div>
    </div>
  );
}

function ExperimentCard({ exp, requirements }: {exp:RefineExperiment;requirements:SoloRequirement[]}) {
  const baseReq=requirements.find(r=>r.id===exp.baseRequirementId);
  return <article className={`${panel} space-y-3 p-4`}>
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium break-all">{exp.skillName}</span>
      <StatusPill status={exp.status} label={refineStatusLabels[exp.status]??exp.status}/>
      <code className={chip}>{exp.id}</code>
    </div>
    <div className="text-xs text-muted-foreground">基线工单：{baseReq?.title??exp.baseRequirementId} · 创建于 {formatTime(exp.createdAt)}</div>
    {exp.note&&<p className="rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">{exp.note}</p>}
    {exp.edit&&<div className="space-y-1 rounded-lg border bg-muted/30 p-2.5 text-xs">
      <div className="flex items-center gap-2 font-medium">历史候选编辑 <Badge variant="secondary">{exp.edit.skillName}</Badge></div>
      <div>经验教训：{exp.edit.lesson}</div>{exp.edit.cue&&<div>适用线索：{exp.edit.cue}</div>}{exp.edit.description&&<div>描述更新：{exp.edit.description}</div>}
      {exp.edit.source&&<div>来源：{exp.edit.source}</div>}{exp.edit.confidence&&<div>置信度：{exp.edit.confidence}</div>}
    </div>}
    {(exp.probeBaseId||exp.probeEditId)&&<p className="text-xs text-muted-foreground">历史探针：base {exp.probeBaseId||'—'} / edit {exp.probeEditId||'—'}</p>}
    {exp.evidence&&<div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs"><span className="font-medium">历史探针记录（未独立核验）</span><Badge variant="outline">{refineVerdictLabels[exp.evidence.verdict??'']??exp.evidence.verdict??'—'}</Badge>
        {exp.evidence.note&&<span className="text-muted-foreground">{exp.evidence.note}</span>}</div>
      <div className="grid gap-2 sm:grid-cols-2"><OutcomeBlock label="base 探针" outcome={exp.evidence.base}/><OutcomeBlock label="edit 探针" outcome={exp.evidence.probe}/></div>
    </div>}
    {exp.review&&<p className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">历史审核：{exp.review.approved?'已采纳':'已驳回'} · {exp.review.by} · {formatTime(exp.review.at)} {exp.review.comment}</p>}
  </article>;
}

export function RefinePanel({project,requirements}:{project:string;requirements:SoloRequirement[]}) {
  const list=useQuery({queryKey:['solo-dev','refine',project],queryFn:()=>soloDevApi.refineList(project),retry:false,refetchOnWindowFocus:false});
  const experiments=list.data??[];
  return <section className={`${panel} space-y-3 p-4`} aria-label="技能精炼实验">
    <div className={sectionHead}><div><div className="flex items-center gap-1.5 font-medium"><FlaskConical className="size-4 text-muted-foreground"/> 技能精炼实验（{experiments.length}）</div>
      <p className="text-xs text-muted-foreground">仅查看历史精炼记录。当前控制器尚无独立 A/B 业务验收证据，因此新建、探针和采纳操作已暂停。</p></div></div>
    <div className="flex flex-wrap items-center gap-2 rounded border p-3">
      <NativeSelect disabled aria-label="精炼基线工单"><option>待独立 A/B 验证能力</option></NativeSelect>
      <Button disabled size="sm"><Plus/> 创建精炼实验</Button>
    </div>
    {list.error&&<p role="alert" className="rounded-lg border p-3 text-xs text-status-failed">{soloDevError(list.error)}</p>}
    {list.isFetching&&!list.data&&<Skeleton className="h-20 w-full"/>}
    {list.data&&experiments.length===0&&<p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">没有历史精炼实验。待独立 A/B 验收能力具备后再开放新建。</p>}
    <div className="space-y-3">{experiments.map(exp=><ExperimentCard key={exp.id} exp={exp} requirements={requirements}/>)}</div>
  </section>;
}
