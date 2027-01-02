'use client';

import { useState, type FormEvent } from 'react';
import {
  Activity, CheckCircle2, CircleAlert, GitBranch, LoaderCircle, MessageSquareText,
  Play, Sparkles, Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  sourceLabels, statusLabels, timelineActionLabels,
  type SoloRequirement,
} from '@/lib/solo-dev-api';
import {
  formatTime, LIFECYCLE_STEPS, lifecycleIndex, muted, nextActionLabel, panel, statusTone,
} from './solo-dev-ui';

function timelineTone(action: string): string {
  if (['done', 'merged', 'delivered'].includes(action)) return 'text-emerald-600 dark:text-emerald-400';
  if (['needs_human', 'self-heal-failed'].includes(action)) return 'text-red-600 dark:text-red-400';
  if (['self-heal', 'verifying'].includes(action)) return 'text-amber-600 dark:text-amber-400';
  return 'text-primary';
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
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
      {/* 主栏：工单内容与时间线（类似常见 issue 详情页） */}
      <div className="min-w-0 space-y-4">
        <section className={`${panel} space-y-3 p-4`}>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{req.title}</h2>
              <span className={`rounded-md px-1.5 py-0.5 text-xs ${statusTone(req.status)}`}>
                {statusLabels[req.status]}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span>{sourceLabels[req.source] ?? req.source}</span>
              {req.from && <span>· {req.from}</span>}
              <span>· {req.priority}</span>
              <span>· 创建 {formatTime(req.createdAt)}</span>
              <span>· 更新 {formatTime(req.updatedAt)}</span>
            </div>
          </div>
          {req.body ? (
            <p className="rounded-lg bg-muted/50 px-3 py-2 leading-relaxed">{req.body}</p>
          ) : (
            <p className={muted}>未填写工单说明。</p>
          )}
          {req.blockReason && (
            <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-red-500/10 p-2.5 text-red-700 dark:text-red-300">
              <CircleAlert className="mt-0.5 size-4 shrink-0" /> {req.blockReason}
            </p>
          )}
          {(req.matchedSkills ?? []).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">命中可复用技能：</span>
              {(req.matchedSkills ?? []).map((name) => (
                <Badge key={name} className="gap-1"><Sparkles className="size-3" />{name}</Badge>
              ))}
            </div>
          )}
        </section>

        <section className={`${panel} space-y-3 p-4`} aria-label="环境与发布进度">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium">环境与发布</div>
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
                  className={`rounded-lg border p-2.5 ${
                    current ? 'border-primary bg-primary/5'
                      : reached ? 'bg-muted/40' : 'opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <span className={`flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] ${
                      current ? 'bg-primary text-primary-foreground'
                        : reached ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground'
                    }`}>
                      {index + 1}
                    </span>
                    {step.label}
                  </div>
                  <div className="mt-1 text-[11px] text-muted-foreground">{step.hint}</div>
                </li>
              );
            })}
          </ol>
          <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            {lifecycleNote(req.status, !!req.session)}
          </p>
          {req.status === 'needs_human' && (
            <p role="alert" className="flex items-start gap-1.5 rounded-lg bg-red-500/10 p-2.5 text-xs text-red-700 dark:text-red-300">
              <CircleAlert className="mt-0.5 size-4 shrink-0" /> 当前停留在沙箱阶段，需要人工处理后才能继续流转。
            </p>
          )}
        </section>

        <section className={`${panel} space-y-3 p-4`} aria-label="交互记录">
          <div className="flex items-center gap-1.5 font-medium">
            <MessageSquareText className="size-4 text-primary" /> 交互记录（{timeline.length}）
          </div>
          {timeline.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
              暂无交互记录，接单后会记录每一步动作。
            </p>
          ) : (
            <ol className="relative ml-1 space-y-3 border-l pl-4">
              {timeline.map((event, index) => (
                <li key={`${event.at}-${index}`} className="relative text-xs">
                  <span className={`absolute top-1.5 -left-[1.32rem] size-2 rounded-full border-2 border-background ${
                    ['done', 'merged', 'delivered'].includes(event.action) ? 'bg-emerald-500'
                      : ['needs_human', 'self-heal-failed'].includes(event.action) ? 'bg-red-500'
                        : ['self-heal', 'verifying'].includes(event.action) ? 'bg-amber-500' : 'bg-primary'
                  }`} />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`font-medium ${timelineTone(event.action)}`}>
                      {timelineActionLabels[event.action] ?? event.action}
                    </span>
                    <Badge variant="outline" className="text-[10px]">{event.actor || '系统'}</Badge>
                    <span className="ml-auto tabular-nums text-muted-foreground">{formatTime(event.at)}</span>
                  </div>
                  {event.detail && <div className="mt-0.5 whitespace-pre-wrap break-words text-muted-foreground">{event.detail}</div>}
                </li>
              ))}
            </ol>
          )}
        </section>

        {(req.plan ?? []).length > 0 && (
          <section className={`${panel} space-y-3 p-4`}>
            <div className="font-medium">角色任务拆解（{req.plan.length} 步）</div>
            <ol className="space-y-2">
              {(req.plan ?? []).map((step) => (
                <li key={step.step} className="rounded-lg border p-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">#{step.step}</Badge>
                    <span className="font-medium">{step.role}</span>
                    <span>· {step.title}</span>
                    {step.skillName && <Badge variant="secondary">{step.skillName}</Badge>}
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
          <section className={`${panel} space-y-3 p-4`}>
            <div className="font-medium">执行 / 回归 / 自修记录（{req.runs.length}）</div>
            <div className="space-y-2">
              {(req.runs ?? []).map((run, i) => (
                <div key={i} className="rounded-lg border p-3 text-xs">
                  <div className="flex items-center gap-2">
                    {run.status === 'healed' ? <Wrench className="size-3.5 text-amber-600" />
                      : run.status === 'ok' ? <CheckCircle2 className="size-3.5 text-emerald-600" />
                        : <CircleAlert className="size-3.5 text-red-600" />}
                    <span className="font-medium">{run.stage}</span>
                    <Badge variant="outline">{run.status}</Badge>
                    <span className="ml-auto text-muted-foreground">{formatTime(run.at)}</span>
                  </div>
                  {run.fix && <div className="mt-1 text-amber-700 dark:text-amber-300">自修：{run.fix}</div>}
                  <ul className="mt-1.5 space-y-0.5 pl-1">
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
      </div>

      {/* 侧栏：操作、属性、运行会话与验收反馈 */}
      <aside className="space-y-4">
        <section className={`${panel} space-y-2 p-4`} aria-label="工单操作">
          <div className="font-medium">操作</div>
          {open ? (
            <>
              <Button size="sm" className="w-full" disabled={busy} onClick={onRun}>
                {busy ? <LoaderCircle className="animate-spin" /> : <Play />} 一键自动流转
              </Button>
              <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={onStep}>
                {nextActionLabel(req.status)}
              </Button>
              <p className="text-xs text-muted-foreground">
                流程：云盘基线 → 获取环境到沙箱开发 → 沙箱测试 → 发布 UAT → 验收沉淀；检查失败自动自修，最多 2 次，耗尽转人工。
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              {req.status === 'done' ? '工单已沉淀，可提交验收反馈来继续优化技能。' : '已达自修上限，等待人工处理。'}
            </p>
          )}
        </section>

        <section className={`${panel} space-y-2 p-4`} aria-label="工单属性">
          <div className="font-medium">属性</div>
          <dl className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">状态</dt>
              <dd><span className={`rounded-md px-1.5 py-0.5 ${statusTone(req.status)}`}>{statusLabels[req.status]}</span></dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">优先级</dt>
              <dd>{req.priority}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">来源</dt>
              <dd>{sourceLabels[req.source] ?? req.source}{req.from ? ` · ${req.from}` : ''}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">自修次数</dt>
              <dd className="tabular-nums">{req.healAttempts}</dd>
            </div>
            <div className="flex items-start justify-between gap-2">
              <dt className="text-muted-foreground">编号</dt>
              <dd className="break-all font-mono text-[11px]">{req.id}</dd>
            </div>
            {(req.tags ?? []).length > 0 && (
              <div className="space-y-1">
                <dt className="text-muted-foreground">标签</dt>
                <dd className="flex flex-wrap gap-1">
                  {(req.tags ?? []).map((t) => <Badge key={t} variant="outline" className="text-[10px]">{t}</Badge>)}
                </dd>
              </div>
            )}
          </dl>
        </section>

        <section className={`${panel} space-y-2 p-4`} aria-label="运行会话">
          <div className="flex items-center gap-1.5 font-medium">
            <GitBranch className="size-4 text-primary" /> 运行会话
          </div>
          {req.session ? (
            <dl className="space-y-2 text-xs">
              <div className="space-y-0.5">
                <dt className="text-muted-foreground">分支</dt>
                <dd className="break-all font-mono">{req.session.branch || '—'}</dd>
              </div>
              <div className="space-y-0.5">
                <dt className="text-muted-foreground">沙箱会话</dt>
                <dd className="break-all font-mono">{req.session.sandbox || req.session.id || '—'}</dd>
              </div>
              {req.session.head && (
                <div className="space-y-0.5">
                  <dt className="text-muted-foreground">当前提交</dt>
                  <dd className="break-all font-mono">{req.session.head}</dd>
                </div>
              )}
              {req.session.baseSha && (
                <div className="space-y-0.5">
                  <dt className="text-muted-foreground">基线提交</dt>
                  <dd className="break-all font-mono">{req.session.baseSha}</dd>
                </div>
              )}
              {req.session.processId && (
                <div className="space-y-0.5">
                  <dt className="text-muted-foreground">进程标识</dt>
                  <dd className="break-all font-mono">{req.session.processId} · 代次 {req.session.generation ?? 0}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Activity className="mt-0.5 size-3.5 shrink-0" />
              尚未打开执行会话（内置工作区模式下不会创建分支与沙箱）。
            </p>
          )}
        </section>

        {req.status === 'done' && (
          <form onSubmit={submitFeedback} className={`${panel} space-y-3 p-4`} aria-label="验收反馈">
            <div>
              <div className="font-medium">验收反馈</div>
              <p className="text-xs text-muted-foreground">
                评分 ≤ 3 或填写纠正意见时，会把教训回写到「{req.skillName}」的 SKILL.md 并递增版本。
              </p>
            </div>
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
            />
            {validation && <p role="alert" className="text-xs text-destructive">{validation}</p>}
            <Button type="submit" size="sm" className="w-full" disabled={feedbackBusy}>
              {feedbackBusy ? <LoaderCircle className="animate-spin" /> : null} 提交反馈
            </Button>
          </form>
        )}
      </aside>
    </div>
  );
}
