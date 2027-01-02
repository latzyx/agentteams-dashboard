'use client';

import { useState, type FormEvent } from 'react';
import {
  Activity, CheckCircle2, CircleAlert, GitBranch, LoaderCircle, MessageSquareText,
  Play, Sparkles, Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import {
  sourceLabels, statusLabels, timelineActionLabels,
  type SoloRequirement,
} from '@/lib/solo-dev-api';
import { StatusPill } from './status-pill';
import {
  chip, formatTime, LIFECYCLE_STEPS, lifecycleIndex, muted, nextActionLabel, panel, panelHead,
} from './solo-dev-ui';

function timelineTone(action: string): string {
  if (['done', 'merged', 'delivered'].includes(action)) return 'text-status-done';
  if (['needs_human', 'self-heal-failed'].includes(action)) return 'text-status-failed';
  if (['self-heal', 'verifying'].includes(action)) return 'text-status-waiting';
  return 'text-status-info';
}

function timelineDot(action: string): string {
  if (['done', 'merged', 'delivered'].includes(action)) return 'bg-status-done';
  if (['needs_human', 'self-heal-failed'].includes(action)) return 'bg-status-failed';
  if (['self-heal', 'verifying'].includes(action)) return 'bg-status-waiting';
  return 'bg-status-info';
}

function lifecycleNote(status: SoloRequirement['status'], hasSession: boolean): string {
  switch (status) {
    case 'intake':
      return '工单已接入，下一步自动拆解为分析、开发、回归、交付四个角色步骤。';
    case 'planned':
      return hasSession ? '下一步从 Git 基线获取环境到沙箱并开始开发。' : '下一步从云盘基线获取环境到沙箱工作区并开始修复。';
    case 'working':
      return `环境已在${hasSession ? ' Git 沙箱分支' : '云盘沙箱工作区'}中开发，下一步在沙箱内运行回归测试与自愈。`;
    case 'verifying':
      return '沙箱测试已通过，下一步发布到 UAT 测试环境等待人工验收。';
    case 'delivered':
      return '已发布到 UAT 测试环境；人工验收通过后合回基线并沉淀技能。';
    case 'done':
      return 'UAT 验收通过，已回写基线并沉淀技能；可提交验收反馈继续优化技能。';
    default:
      return '自修达到上限，工单已阻塞；人工修复后可重新推进。';
  }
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
  const open = req.status !== 'done' && req.status !== 'needs_human';

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
      {/* 主栏：工单内容、环境进度与交互记录（GitHub issue / Linear 详情页结构） */}
      <div className="min-w-0 space-y-4">
        <section className={`${panel} space-y-3 p-5`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle asChild>
                  <h2 className="text-lg font-semibold tracking-tight">{req.title}</h2>
                </SheetTitle>
                <StatusPill status={req.status} label={statusLabels[req.status]} />
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span className="font-mono">{req.id}</span>
                <span>·</span>
                <span>{sourceLabels[req.source] ?? req.source}{req.from ? ` · ${req.from}` : ''}</span>
                <span>·</span>
                <span>{req.priority}</span>
                <span>·</span>
                <span>创建 {formatTime(req.createdAt)}</span>
                <span>·</span>
                <span>更新 {formatTime(req.updatedAt)}</span>
              </div>
            </div>
          </div>
          {req.body ? (
            <p className="rounded-lg bg-muted/40 px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">{req.body}</p>
          ) : (
            <p className={`${muted} text-xs`}>未填写工单说明。</p>
          )}
          {req.blockReason && (
            <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-status-failed/10 p-2.5 text-xs text-status-failed">
              <CircleAlert className="mt-0.5 size-4 shrink-0" /> {req.blockReason}
            </p>
          )}
          {(req.matchedSkills ?? []).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">命中可复用技能：</span>
              {(req.matchedSkills ?? []).map((name) => (
                <span key={name} className="inline-flex items-center gap-1 rounded-full bg-status-done/10 px-2 py-0.5 text-xs text-status-done">
                  <Sparkles className="size-3" />{name}
                </span>
              ))}
            </div>
          )}
        </section>

        <section className={`${panel} space-y-3 p-5`} aria-label="环境与发布进度">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-medium">环境与发布</div>
            <span className="text-xs text-muted-foreground">
              {req.session ? `Git 沙箱 · ${req.session.sandbox || req.session.branch}` : '云盘工作区（无需 Git）'}
            </span>
          </div>
          <ol className="grid gap-2 sm:grid-cols-4">
            {LIFECYCLE_STEPS.map((step, index) => {
              const active = lifecycleIndex(req.status);
              const reached = index <= active;
              const current = index === active && req.status !== 'needs_human';
              return (
                <li
                  key={step.id}
                  aria-current={current ? 'step' : undefined}
                  className={`rounded-lg border px-3 py-2.5 transition-colors ${
                    current ? 'border-primary/60 bg-primary/[0.04]'
                      : reached ? 'bg-muted/40' : 'opacity-55'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <span className={`flex size-4 shrink-0 items-center justify-center rounded-full text-xs ${
                      current ? 'bg-primary text-primary-foreground'
                        : reached ? 'bg-status-done/15 text-status-done' : 'bg-muted text-muted-foreground'
                    }`}>
                      {reached && !current ? '✓' : index + 1}
                    </span>
                    <span>{step.label}</span>
                  </div>
                  <div className="mt-1 pl-5 text-xs leading-4 text-muted-foreground">{step.hint}</div>
                </li>
              );
            })}
          </ol>
          <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {lifecycleNote(req.status, !!req.session)}
          </p>
          {req.status === 'needs_human' && (
            <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-status-failed/10 p-2.5 text-xs text-status-failed">
              <CircleAlert className="mt-0.5 size-4 shrink-0" /> 当前停留在沙箱阶段，需要人工处理后才能继续流转。
            </p>
          )}
        </section>

        <section className={`${panel} space-y-3 p-5`} aria-label="交互记录">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <MessageSquareText className="size-4 text-muted-foreground" />
            <span>交互记录（{timeline.length}）</span>
          </div>
          {timeline.length === 0 ? (
            <p className="rounded-lg border border-dashed p-5 text-center text-xs text-muted-foreground">
              暂无交互记录，接单后会记录每一步动作。
            </p>
          ) : (
            <ol className="relative ml-1 space-y-4 border-l pl-5">
              {timeline.map((event, index) => (
                <li key={`${event.at}-${index}`} className="relative text-xs">
                  <span className={`absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full ring-4 ring-card ${timelineDot(event.action)}`} />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={`font-medium ${timelineTone(event.action)}`}>
                      {timelineActionLabels[event.action] ?? event.action}
                    </span>
                    <span className={chip}>{event.actor || '系统'}</span>
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatTime(event.at)}</span>
                  </div>
                  {event.detail && (
                    <div className="mt-1 leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">{event.detail}</div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>

        {(req.plan ?? []).length > 0 && (
          <section className={`${panel} space-y-3 p-5`}>
            <div className="text-sm font-medium">角色任务拆解（{req.plan.length} 步）</div>
            <ol className="space-y-2">
              {(req.plan ?? []).map((step) => (
                <li key={step.step} className="rounded-lg border p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs tabular-nums text-muted-foreground">{step.step}</span>
                    <span className="font-medium">{step.role}</span>
                    <span className="text-muted-foreground">· {step.title}</span>
                    {step.skillName && <Badge variant="secondary" className="text-xs">{step.skillName}</Badge>}
                  </div>
                  {(step.acceptance ?? []).length > 0 && (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted-foreground">
                      {(step.acceptance ?? []).map((a) => <li key={a}>{a}</li>)}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </section>
        )}

        {req.runs.length > 0 && (
          <section className={`${panel} space-y-3 p-5`}>
            <div className="text-sm font-medium">执行 / 回归 / 自修记录（{req.runs.length}）</div>
            <div className="space-y-2">
              {(req.runs ?? []).map((run, i) => (
                <div key={i} className="rounded-lg border p-3 text-xs">
                  <div className="flex items-center gap-2">
                    {run.status === 'healed' ? <Wrench className="size-3.5 text-status-waiting" />
                      : run.status === 'ok' ? <CheckCircle2 className="size-3.5 text-status-done" />
                        : <CircleAlert className="size-3.5 text-status-failed" />}
                    <span className="font-medium">{run.stage}</span>
                    <Badge variant="outline" className="text-xs">{run.status}</Badge>
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatTime(run.at)}</span>
                  </div>
                  {run.fix && <div className="mt-1 text-status-waiting">自修：{run.fix}</div>}
                  <ul className="mt-1.5 space-y-0.5 pl-1">
                    {(run.checks ?? []).map((c) => (
                      <li key={c.name} className={c.ok ? 'text-status-done' : 'text-status-failed'}>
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
      </div>

      {/* 侧栏：操作、属性、运行会话与验收反馈 */}
      <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
        <section className={panel} aria-label="工单操作">
          <div className={`${panelHead} py-2.5`}>
            <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Play className="size-3.5" /> 操作
            </span>
          </div>
          <div className="space-y-2.5 p-4">
            {open ? (
              <>
                <Button size="sm" className="w-full" disabled={busy} onClick={onRun}>
                  {busy ? <LoaderCircle className="animate-spin" /> : <Play />} 一键自动流转
                </Button>
                <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={onStep}>
                  {nextActionLabel(req.status)}
                </Button>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  云盘基线 → 获取环境到沙箱开发 → 沙箱测试 → 发布 UAT → 验收沉淀；失败自动自修（最多 2 次），耗尽转人工。
                </p>
              </>
            ) : (
              <p className="text-xs leading-relaxed text-muted-foreground">
                {req.status === 'done' ? '工单已验收沉淀，可提交验收反馈继续优化技能。' : '已达自修上限，等待人工处理。'}
              </p>
            )}
          </div>
        </section>

        <section className={panel} aria-label="工单属性">
          <div className={`${panelHead} py-2.5`}>
            <span className="text-xs font-semibold text-muted-foreground">属性</span>
          </div>
          <dl className="space-y-2 p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">状态</dt>
              <dd><StatusPill status={req.status} label={statusLabels[req.status]} /></dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">优先级</dt>
              <dd className="font-mono">{req.priority}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">来源</dt>
              <dd className="text-right">{sourceLabels[req.source] ?? req.source}{req.from ? ` · ${req.from}` : ''}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">自修次数</dt>
              <dd className="tabular-nums">{req.healAttempts}</dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="text-muted-foreground">编号</dt>
              <dd className="break-all text-right font-mono text-xs">{req.id}</dd>
            </div>
            {(req.tags ?? []).length > 0 && (
              <div className="space-y-1 pt-0.5">
                <dt className="text-muted-foreground">标签</dt>
                <dd className="flex flex-wrap gap-1">
                  {(req.tags ?? []).map((t) => (
                    <span key={t} className={chip}>{t}</span>
                  ))}
                </dd>
              </div>
            )}
          </dl>
        </section>

        <section className={panel} aria-label="运行会话">
          <div className={`${panelHead} py-2.5`}>
            <span className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <GitBranch className="size-3.5" /> 运行会话
            </span>
          </div>
          <div className="p-4">
            {req.session ? (
            <dl className="space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <dt className="text-muted-foreground">分支</dt>
                <dd className="break-all text-right font-mono">{req.session.branch || '—'}</dd>
              </div>
              <div className="flex items-start justify-between gap-2">
                <dt className="text-muted-foreground">沙箱会话</dt>
                <dd className="break-all text-right font-mono">{req.session.sandbox || req.session.id || '—'}</dd>
              </div>
              {req.session.head && (
                <div className="flex items-start justify-between gap-2">
                  <dt className="text-muted-foreground">当前提交</dt>
                  <dd className="break-all text-right font-mono">{req.session.head}</dd>
                </div>
              )}
              {req.session.baseSha && (
                <div className="flex items-start justify-between gap-2">
                  <dt className="text-muted-foreground">基线提交</dt>
                  <dd className="break-all text-right font-mono">{req.session.baseSha}</dd>
                </div>
              )}
              {req.session.processId && (
                <div className="flex items-start justify-between gap-2">
                  <dt className="text-muted-foreground">进程标识</dt>
                  <dd className="break-all text-right font-mono">{req.session.processId} · 代次 {req.session.generation ?? 0}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
              <Activity className="mt-0.5 size-3.5 shrink-0" />
              尚未打开执行会话（云盘工作区模式不会创建 Git 分支与沙箱）。
            </p>
          )}
          </div>
        </section>

        {req.status === 'done' && (
          <form onSubmit={submitFeedback} className={panel} aria-label="验收反馈">
            <div className={`${panelHead} py-2.5`}>
              <span className="text-xs font-semibold text-muted-foreground">验收反馈</span>
            </div>
            <div className="space-y-3 p-4">
            <p className="text-xs leading-relaxed text-muted-foreground">
              评分 ≤ 3 或填写纠正意见时，会把教训回写到「{req.skillName}」的 SKILL.md 并递增版本。
            </p>
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="满意度评分">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === String(n)}
                  aria-label={`${n} 分`}
                  onClick={() => setRating(String(n))}
                  className={`rounded-md border px-2 py-1 text-xs transition-colors ${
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
              className="text-xs"
            />
            {validation && <p role="alert" className="text-xs text-status-failed">{validation}</p>}
            <Button type="submit" size="sm" className="w-full" disabled={feedbackBusy}>
              {feedbackBusy ? <LoaderCircle className="animate-spin" /> : null} 提交反馈
            </Button>
            </div>
          </form>
        )}
      </aside>
    </div>
  );
}
