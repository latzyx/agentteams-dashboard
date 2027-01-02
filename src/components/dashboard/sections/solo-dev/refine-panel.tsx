'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, LoaderCircle, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  refineStatusLabels, refineVerdictLabels, soloDevApi, soloDevError, statusLabels,
  type RefineExperiment, type RefineOutcome, type SoloRequirement,
} from '@/lib/solo-dev-api';
import { formatTime, panel, sectionHead, statusTone } from './solo-dev-ui';

function OutcomeBlock({ label, outcome }: { label: string; outcome?: RefineOutcome | null }) {
  if (!outcome) {
    return <div className="rounded-lg border p-2 text-xs text-muted-foreground">{label}：暂无结果</div>;
  }
  return (
    <div className="space-y-1 rounded-lg border p-2 text-xs">
      <div className="font-medium">{label}</div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
        <span>状态：{statusLabels[outcome.status as keyof typeof statusLabels] ?? outcome.status}</span>
        <span>自修：{outcome.healAttempts} 次</span>
        <span>合回：{outcome.merged ? '是' : '否'}</span>
        <span>检查：{outcome.checksPassed}/{outcome.checksTotal}</span>
      </div>
    </div>
  );
}

function ExperimentCard({
  exp, requirements, project,
}: {
  exp: RefineExperiment;
  requirements: SoloRequirement[];
  project: string;
}) {
  const client = useQueryClient();
  const [lesson, setLesson] = useState('');
  const [cue, setCue] = useState('');
  const [description, setDescription] = useState('');
  const [confidence, setConfidence] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [error, setError] = useState('');
  const approveRef = useRef(true);

  const refresh = () => client.invalidateQueries({ queryKey: ['solo-dev'] });

  const action = useMutation({
    mutationFn: (kind: 'probe' | 'review' | 'proposal') => {
      if (kind === 'probe') return soloDevApi.refineProbe(exp.id, project);
      if (kind === 'review') {
        return soloDevApi.refineReview(exp.id, { approve: approveRef.current, comment: reviewComment.trim() || undefined }, project);
      }
      return soloDevApi.refineProposal(exp.id, {
        lesson: lesson.trim(),
        cue: cue.trim() || undefined,
        description: description.trim() || undefined,
        confidence: confidence || undefined,
      }, project);
    },
    onSuccess: (_result, kind) => {
      setError('');
      if (kind === 'proposal') {
        setLesson('');
        setCue('');
        setDescription('');
        setConfidence('');
        toast.success('候选编辑已提交，可运行探针对比');
      } else if (kind === 'probe') {
        toast.success('探针对比已完成，等待人工审核');
      } else {
        toast.success(approveRef.current ? '已采纳，教训已回写到技能' : '实验已驳回，技能未改动');
      }
      refresh();
    },
    onError: (err) => {
      const message = soloDevError(err);
      setError(message);
      toast.error(message);
    },
  });

  const submitProposal = (e: FormEvent) => {
    e.preventDefault();
    if (!lesson.trim()) {
      setError('候选经验教训（lesson）不能为空');
      return;
    }
    if (lesson.trim().length > 500) {
      setError('候选经验教训最多 500 字');
      return;
    }
    setError('');
    action.mutate('proposal');
  };

  const baseReq = requirements.find((r) => r.id === exp.baseRequirementId);
  const probing = action.isPending && action.variables === 'probe';
  const reviewing = action.isPending && action.variables === 'review';
  const proposing = action.isPending && action.variables === 'proposal';

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium break-all">{exp.skillName}</span>
            <span className={`rounded-md px-1.5 py-0.5 text-xs ${statusTone(exp.status)}`}>
              {refineStatusLabels[exp.status] ?? exp.status}
            </span>
            <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{exp.id}</code>
          </div>
          <div className="text-xs text-muted-foreground">
            基线工单：{baseReq ? baseReq.title : exp.baseRequirementId}
            {baseReq && `（${statusLabels[baseReq.status]}）`} · 创建于 {formatTime(exp.createdAt)}
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">{error}</p>
      )}
      {exp.note && <p className="rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">{exp.note}</p>}

      {exp.edit && (
        <div className="space-y-1 rounded-lg border bg-muted/30 p-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            候选技能编辑
            <Badge variant="secondary" className="text-[10px]">{exp.edit.skillName}</Badge>
            {exp.edit.source && <Badge variant="outline" className="text-[10px]">来源：{exp.edit.source}</Badge>}
            {exp.edit.confidence && <Badge variant="outline" className="text-[10px]">置信度：{exp.edit.confidence}</Badge>}
          </div>
          <div>经验教训：{exp.edit.lesson}</div>
          {exp.edit.cue && <div>适用线索：{exp.edit.cue}</div>}
          {exp.edit.description && <div>描述更新：{exp.edit.description}</div>}
        </div>
      )}

      {exp.status === 'proposed' && !exp.edit && (
        <form onSubmit={submitProposal} className="space-y-2 rounded-lg border p-2.5" aria-label="提交候选编辑">
          <div className="text-xs font-medium">提交候选技能编辑（人工提案）</div>
          <label className="block space-y-1">
            <span className="text-xs text-muted-foreground">经验教训（必填，≤500 字）</span>
            <Textarea value={lesson} onChange={(e) => setLesson(e.target.value)} rows={2} maxLength={500}
              aria-label="候选经验教训" placeholder="例如：错误提示应定位到具体字段，而不是只弹全局提示" />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">适用线索（cue，≤300 字）</span>
              <Input value={cue} onChange={(e) => setCue(e.target.value)} maxLength={300}
                aria-label="适用线索" placeholder="何时应使用这条经验" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">技能描述更新（选填）</span>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500}
                aria-label="技能描述更新" />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">置信度（选填）</span>
              <NativeSelect value={confidence} onChange={(e) => setConfidence(e.target.value)}
                aria-label="置信度" className="w-full">
                <option value="">未标注</option>
                <option value="高">高</option>
                <option value="中">中</option>
                <option value="低">低</option>
              </NativeSelect>
            </label>
          </div>
          <Button type="submit" size="sm" disabled={proposing}>
            {proposing ? <LoaderCircle className="animate-spin" /> : null} 提交候选编辑
          </Button>
        </form>
      )}

      {exp.status === 'proposed' && exp.edit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={probing} onClick={() => action.mutate('probe')}>
            {probing ? <LoaderCircle className="animate-spin" /> : <FlaskConical />} 运行探针对比
          </Button>
          <span className="text-xs text-muted-foreground">
            将创建 base / edit 两条探针工单并各跑一遍闭环，候选编辑生效与否由证据对比给出，采纳仍需人工确认。
          </span>
        </div>
      )}

      {exp.status === 'probing' && (
        <p className="text-xs text-muted-foreground">
          探针工单已创建：base {exp.probeBaseId || '—'} / edit {exp.probeEditId || '—'}，等待对比结果落库。
        </p>
      )}

      {exp.evidence && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium">探针证据对比</span>
            <span className={`rounded-md px-1.5 py-0.5 ${statusTone(exp.evidence.verdict ?? '')}`}>
              {refineVerdictLabels[exp.evidence.verdict ?? ''] ?? exp.evidence.verdict ?? '—'}
            </span>
            {exp.evidence.note && <span className="text-muted-foreground">{exp.evidence.note}</span>}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <OutcomeBlock label="base 探针（无编辑）" outcome={exp.evidence.base} />
            <OutcomeBlock label="edit 探针（候选编辑生效）" outcome={exp.evidence.probe} />
          </div>
        </div>
      )}

      {exp.status === 'awaiting_review' && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5">
          <Input value={reviewComment} onChange={(e) => setReviewComment(e.target.value)}
            aria-label="审核意见" placeholder="审核意见（选填）" className="min-w-40 flex-1" />
          <Button
            size="sm"
            disabled={reviewing}
            onClick={() => { approveRef.current = true; action.mutate('review'); }}
          >
            {reviewing ? <LoaderCircle className="animate-spin" /> : null} 采纳并回写技能
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={reviewing}
            onClick={() => { approveRef.current = false; action.mutate('review'); }}
          >
            驳回
          </Button>
        </div>
      )}

      {exp.review && (
        <div className="rounded-lg bg-muted/50 p-2 text-xs text-muted-foreground">
          审核结果：{exp.review.approved ? '已采纳' : '已驳回'} · {exp.review.by} · {formatTime(exp.review.at)}
          {exp.review.comment ? ` · ${exp.review.comment}` : ''}
        </div>
      )}
    </div>
  );
}

export function RefinePanel({
  project, requirements,
}: {
  project: string;
  requirements: SoloRequirement[];
}) {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: ['solo-dev', 'refine', project],
    queryFn: () => soloDevApi.refineList(project),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [requirementId, setRequirementId] = useState('');
  const [skillName, setSkillName] = useState('');
  const [startError, setStartError] = useState('');

  const eligible = requirements.filter(
    (r) => (r.status === 'done' || r.status === 'needs_human') && !r.refineRole,
  );
  const selectedReq = eligible.find((r) => r.id === requirementId);

  const start = useMutation({
    mutationFn: () => soloDevApi.startRefine(
      { requirementId, skillName: skillName.trim() || undefined },
      project,
    ),
    onSuccess: () => {
      setStartError('');
      setRequirementId('');
      setSkillName('');
      toast.success('精炼实验已创建');
      client.invalidateQueries({ queryKey: ['solo-dev'] });
    },
    onError: (err) => {
      const message = soloDevError(err);
      setStartError(message);
      toast.error(message);
    },
  });

  const experiments = list.data ?? [];

  return (
    <section className={`${panel} space-y-3 p-4`} aria-label="技能精炼实验">
      <div className={sectionHead}>
        <div>
          <div className="flex items-center gap-1.5 font-medium">
            <FlaskConical className="size-4 text-primary" /> 技能精炼实验（{experiments.length}）
          </div>
          <p className="text-xs text-muted-foreground">
            用真实工单跑 A/B 探针（base 不带编辑 / edit 带候选编辑）对比技能效果，证据来自闭环自身交付判定；采纳永远需要管理员人工审核。
          </p>
        </div>
      </div>

      <form
        className="space-y-2 rounded-lg border p-3"
        aria-label="新建精炼实验"
        onSubmit={(e) => {
          e.preventDefault();
          if (!requirementId) {
            setStartError('请选择一条已完成或待人工的工单作为基线');
            return;
          }
          setStartError('');
          start.mutate();
        }}
      >
        <div className="text-xs font-medium text-muted-foreground">新建精炼实验</div>
        {startError && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">{startError}</p>
        )}
        <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">基线工单（已完成 / 待人工，且非探针工单）</span>
            <NativeSelect
              value={requirementId}
              onChange={(e) => {
                setRequirementId(e.target.value);
                const picked = eligible.find((r) => r.id === e.target.value);
                if (picked?.skillName) setSkillName(picked.skillName);
              }}
              aria-label="精炼基线工单"
              className="w-full"
              disabled={eligible.length === 0}
            >
              <option value="">
                {eligible.length === 0 ? '暂无可选工单（需要先有已沉淀或待人工的工单）' : '选择基线工单'}
              </option>
              {eligible.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}（{statusLabels[r.status]}{r.skillName ? ` · ${r.skillName}` : ''}）
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">目标技能（留空取工单沉淀的技能）</span>
            <Input
              value={skillName}
              onChange={(e) => setSkillName(e.target.value)}
              aria-label="精炼目标技能"
              placeholder={selectedReq?.skillName || '默认取基线工单沉淀的技能'}
              className="font-mono"
            />
          </label>
          <Button type="submit" size="sm" disabled={start.isPending || eligible.length === 0}>
            {start.isPending ? <LoaderCircle className="animate-spin" /> : <Plus />} 创建精炼实验
          </Button>
        </div>
      </form>

      {list.error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-destructive">
          {soloDevError(list.error)}
        </p>
      )}
      {list.isFetching && !list.data && (
        <div className="space-y-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}
      {list.data && experiments.length === 0 && (
        <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
          还没有精炼实验：选择一条有结果的工单创建实验，提交候选编辑后运行探针对比。
        </p>
      )}
      <div className="space-y-3">
        {experiments.map((exp) => (
          <ExperimentCard key={exp.id} exp={exp} requirements={requirements} project={project} />
        ))}
      </div>
    </section>
  );
}
