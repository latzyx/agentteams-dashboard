'use client';

import { useState, type FormEvent } from 'react';
import {
  CheckCircle2, CircleAlert, GitBranch, LoaderCircle, MessageSquareText, Play,
  Sparkles, Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  sourceLabels, statusLabels, timelineActionLabels,
  type SoloRequirement,
} from '@/lib/solo-dev-api';
import { formatTime, muted, panel, statusTone } from './solo-dev-ui';

function timelineTone(action: string): string {
  if (['done', 'merged', 'delivered'].includes(action)) return 'text-emerald-600 dark:text-emerald-400';
  if (['needs_human', 'self-heal-failed'].includes(action)) return 'text-red-600 dark:text-red-400';
  if (['self-heal', 'verifying'].includes(action)) return 'text-amber-600 dark:text-amber-400';
  return 'text-primary';
}

export function TicketDetail({
  req, busy, onStep, onRun, rating, setRating, comment, setComment, onFeedback, feedbackBusy,
}: {
  req: SoloRequirement;
  busy: boolean;
  onStep: () => void;
  onRun: () => void;
  rating: string;
  setRating: (_v: string) => void;
  comment: string;
  setComment: (_v: string) => void;
  onFeedback: (_e: FormEvent) => void;
  feedbackBusy: boolean;
}) {
  const timeline = req.timeline ?? [];
  const [validation, setValidation] = useState('');
  const submitFeedback = (e: FormEvent) => {
    e.preventDefault();
    if (Number(rating) <= 3 && !comment.trim()) {
      setValidation('评分 ≤ 3 时请填写纠正意见，系统会把教训回写到技能');
      return;
    }
    setValidation('');
    onFeedback(e);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-base font-semibold">{req.title}</h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className={`rounded-md px-1.5 py-0.5 ${statusTone(req.status)}`}>{statusLabels[req.status]}</span>
            <span>{sourceLabels[req.source] ?? req.source}</span>
            {req.from && <span>· {req.from}</span>}
            <span>· {req.priority}</span>
            <span>· 创建 {formatTime(req.createdAt)}</span>
            <span>· 更新 {formatTime(req.updatedAt)}</span>
          </div>
          {(req.tags ?? []).length > 0 && (
            <div className="flex flex-wrap gap-1">
              {(req.tags ?? []).map((t) => <Badge key={t} variant="outline" className="text-[10px]">{t}</Badge>)}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          {req.status !== 'done' && req.status !== 'needs_human' && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={onStep}>
                {busy ? <LoaderCircle className="animate-spin" /> : null} 推进一步
              </Button>
              <Button size="sm" disabled={busy} onClick={onRun}>
                {busy ? <LoaderCircle className="animate-spin" /> : <Play />} 一键跑完
              </Button>
            </>
          )}
        </div>
      </div>

      {req.body && <p className="rounded-lg bg-muted/50 px-3 py-2 leading-relaxed">{req.body}</p>}
      {req.blockReason && (
        <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-red-500/10 p-2.5 text-red-700 dark:text-red-300">
          <CircleAlert className="mt-0.5 size-4 shrink-0" /> {req.blockReason}
        </p>
      )}

      <section className={`${panel} space-y-2 p-3`} aria-label="交互记录">
        <div className="flex items-center gap-1.5 font-medium">
          <MessageSquareText className="size-4 text-primary" /> 交互记录（{timeline.length}）
        </div>
        {timeline.length === 0 ? (
          <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">暂无交互记录，接单后会记录每一步动作。</p>
        ) : (
          <ol className="space-y-0 rounded-lg border">
            {timeline.map((event, index) => (
              <li key={`${event.at}-${index}`} className="flex gap-3 border-b p-2.5 text-xs last:border-b-0">
                <span className="w-32 shrink-0 tabular-nums text-muted-foreground">{formatTime(event.at)}</span>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`font-medium ${timelineTone(event.action)}`}>
                      {timelineActionLabels[event.action] ?? event.action}
                    </span>
                    <Badge variant="outline" className="text-[10px]">{event.actor || '系统'}</Badge>
                  </div>
                  {event.detail && <div className="whitespace-pre-wrap break-words text-muted-foreground">{event.detail}</div>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {req.session && (
        <section className="space-y-2" aria-label="运行会话">
          <div className="font-medium flex items-center gap-1.5"><GitBranch className="size-4 text-primary" /> 运行会话（分支与沙箱）</div>
          <div className="divide-y rounded-lg border text-xs">
            <div className="grid gap-1 p-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
              <span className="text-muted-foreground">分支</span>
              <span className="break-all font-mono">{req.session.branch || '—'}</span>
            </div>
            <div className="grid gap-1 p-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
              <span className="text-muted-foreground">沙箱会话</span>
              <span className="break-all font-mono">{req.session.sandbox || req.session.id || '—'}</span>
            </div>
            {req.session.head && (
              <div className="grid gap-1 p-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
                <span className="text-muted-foreground">当前提交</span>
                <span className="break-all font-mono">{req.session.head}</span>
              </div>
            )}
            {req.session.baseSha && (
              <div className="grid gap-1 p-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
                <span className="text-muted-foreground">基线提交</span>
                <span className="break-all font-mono">{req.session.baseSha}</span>
              </div>
            )}
            {req.session.processId && (
              <div className="grid gap-1 p-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
                <span className="text-muted-foreground">进程标识</span>
                <span className="break-all font-mono">{req.session.processId} · 代次 {req.session.generation ?? 0}</span>
              </div>
            )}
          </div>
        </section>
      )}

      {req.matchedSkills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">命中可复用技能：</span>
          {(req.matchedSkills ?? []).map((name) => (
            <Badge key={name} className="gap-1"><Sparkles className="size-3" />{name}</Badge>
          ))}
        </div>
      )}

      {(req.plan ?? []).length > 0 && (
        <section className="space-y-2">
          <div className="font-medium">角色任务拆解（{req.plan.length} 步）</div>
          <ol className="space-y-2">
            {(req.plan ?? []).map((step) => (
              <li key={step.step} className="rounded-lg border p-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">#{step.step}</Badge>
                  <span className="font-medium">{step.role}</span>
                  <span>· {step.title}</span>
                  {step.skillName && <Badge variant="secondary">{step.skillName}</Badge>}
                </div>
                {(step.acceptance ?? []).length > 0 && (
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                    {(step.acceptance ?? []).map((a) => <li key={a}>{a}</li>)}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {req.runs.length > 0 && (
        <section className="space-y-2">
          <div className="font-medium">执行 / 回归 / 自修记录（{req.runs.length}）</div>
          <div className="space-y-2">
            {(req.runs ?? []).map((run, i) => (
              <div key={i} className="rounded-lg border p-2.5 text-xs">
                <div className="flex items-center gap-2">
                  {run.status === 'healed' ? <Wrench className="size-3.5 text-amber-600" />
                    : run.status === 'ok' ? <CheckCircle2 className="size-3.5 text-emerald-600" />
                      : <CircleAlert className="size-3.5 text-red-600" />}
                  <span className="font-medium">{run.stage}</span>
                  <Badge variant="outline">{run.status}</Badge>
                  <span className="ml-auto text-muted-foreground">{formatTime(run.at)}</span>
                </div>
                {run.fix && <div className="mt-1 text-amber-700 dark:text-amber-300">自修：{run.fix}</div>}
                <ul className="mt-1 space-y-0.5 pl-1">
                  {(run.checks ?? []).map((c) => (
                    <li key={c.name} className={c.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                      {c.ok ? '✓' : '✗'} {c.name}
                      {c.detail && <span className="ml-1 text-muted-foreground">（{c.detail}）</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {req.status === 'done' && (
        <form onSubmit={submitFeedback} className="space-y-3 rounded-lg border bg-muted/30 p-3">
          <div>
            <div className="font-medium">验收反馈 → 自我学习</div>
            <p className={muted}>
              评分 ≤ 3 或填写纠正意见时，会把教训回写到「{req.skillName}」的 SKILL.md 并递增版本。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="满意度评分">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === String(n)}
                aria-label={`${n} 分`}
                onClick={() => setRating(String(n))}
                className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                  rating === String(n)
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'bg-background hover:bg-accent'
                }`}
              >
                {n} 分
              </button>
            ))}
          </div>
          <Textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            aria-label="纠正或评价"
            placeholder="例如：错误提示应定位到具体字段"
            rows={2}
          />
          {validation && <p role="alert" className="text-xs text-destructive">{validation}</p>}
          <Button type="submit" size="sm" disabled={feedbackBusy}>
            {feedbackBusy ? <LoaderCircle className="animate-spin" /> : null} 提交反馈
          </Button>
        </form>
      )}
    </div>
  );
}
