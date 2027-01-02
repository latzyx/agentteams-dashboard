'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpen, CheckCircle2, ChevronRight, CircleAlert, LoaderCircle, Play,
  Plus, RefreshCw, Send, Sparkles, Terminal, Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  soloDevApi, soloDevError, soloProjectNamePattern, sourceLabels, statusLabels,
  type SoloRequirement,
} from '@/lib/solo-dev-api';

const panel = 'min-w-0 rounded-xl border bg-card text-card-foreground';
const muted = 'text-sm text-muted-foreground';

function time(value?: string) {
  return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
}

function statusTone(status: string) {
  if (status === 'done') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  if (status === 'needs_human' || status === 'failed') return 'bg-red-500/15 text-red-700 dark:text-red-300';
  if (status === 'verifying' || status === 'healed') return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  return 'bg-primary/10 text-primary';
}

export function SoloDevSection() {
  const client = useQueryClient();
  const [tab, setTab] = useState('requirements');
  // 当前项目：'' = 默认项目（走旧路径），命名项目走 /projects/<name>/…（§11.3）
  const [project, setProject] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('P1');
  const [imText, setImText] = useState('');
  const [imFrom, setImFrom] = useState('@lazy-zyx');
  const [rating, setRating] = useState('5');
  const [comment, setComment] = useState('');
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const projects = useQuery({ queryKey: ['solo-dev', 'projects'], queryFn: soloDevApi.projects, retry: false });
  const overview = useQuery({ queryKey: ['solo-dev', 'overview', project], queryFn: () => soloDevApi.overview(project), retry: false });
  const requirements = useQuery({ queryKey: ['solo-dev', 'requirements', project], queryFn: () => soloDevApi.requirements(project), retry: false });
  const skills = useQuery({ queryKey: ['solo-dev', 'skills', project], queryFn: () => soloDevApi.skills(project), retry: false });
  const learning = useQuery({ queryKey: ['solo-dev', 'learning', project], queryFn: () => soloDevApi.learning(project), retry: false });
  const workspace = useQuery({ queryKey: ['solo-dev', 'workspace', project], queryFn: () => soloDevApi.workspace(project), retry: false });

  const refreshAll = () => client.invalidateQueries({ queryKey: ['solo-dev'] });

  const switchProject = (next: string) => {
    setProject(next);
    setSelectedId('');
  };

  const useAction = <T,>(fn: () => Promise<T>, onDone?: (_value: T) => void) =>
    useMutation({
      mutationFn: fn,
      onSuccess: (result) => {
        onDone?.(result);
        refreshAll();
      },
      onError: (err) => toast.error(soloDevError(err)),
    });

  const demo = useAction(() => soloDevApi.demo(project), (res) => {
    setSelectedId(res.secondRequirementId);
    toast.success(`演示闭环完成：沉淀 ${res.skillName} v${res.skillVersion}，复用 ${res.reuseCount} 次`);
  });
  // 「作为新项目提交」时向后端 /projects/<name>/requirements 提交首条需求，自动建立项目（§11.3.3）
  const createTarget = newProjectOpen ? newProjectName.trim() : '';
  const create = useAction(
    () => soloDevApi.create(
      { title, body, priority, tags: title.split(/[\s,，]+/).filter(Boolean).slice(0, 6) },
      createTarget || undefined,
    ),
    (req) => {
      setSelectedId(req.id);
      setTitle('');
      setBody('');
      if (createTarget) {
        setProject(createTarget);
        setSelectedId('');
        setNewProjectName('');
        setNewProjectOpen(false);
        toast.success(`项目「${createTarget}」已建档，首条需求已接入`);
      } else {
        toast.success('需求已接入并自动拆解为 4 个角色步骤');
      }
    },
  );
  const intake = useAction(() => soloDevApi.intake({ source: 'im', from: imFrom, text: imText }, project), (req) => {
    setSelectedId(req.id);
    setImText('');
    toast.success(`IM 需求已接入：${req.title}`);
  });
  const step = useAction(() => soloDevApi.step(selectedId, project), () => {});
  const run = useAction(() => soloDevApi.run(selectedId, project), (req) => {
    toast.success(req.status === 'needs_human' ? '自修已达上限，需要人工介入' : `需求已推进至「${statusLabels[req.status]}」`);
  });
  const feedback = useAction(
    () => soloDevApi.feedback(selectedId, { rating: Number(rating), comment }, project),
    (entry) => {
      setComment('');
      toast.success(entry.appliedToSkill ? '反馈已提炼为经验并回写到技能' : '反馈已记录');
    },
  );

  const list = requirements.data ?? [];
  const selected = list.find((r) => r.id === selectedId) ?? list[0];
  const projectList = projects.data?.projects ?? [];
  const currentTeam = project
    ? projectList.find((p) => p.name === project)?.team ?? project
    : projects.data?.defaultTeam;
  const skillList = skills.data ?? [];
  const learnList = learning.data ?? [];
  const fileList = workspace.data ?? [];
  const stats = overview.data?.stats;
  const loading =
    projects.isFetching || overview.isFetching || requirements.isFetching || skills.isFetching || learning.isFetching;
  const error = [projects.error, overview.error, requirements.error, skills.error, learning.error].find(Boolean);

  const submitCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (createTarget && !soloProjectNamePattern.test(createTarget)) {
      toast.error('项目名不合法：3-64 位小写字母、数字、连字符，字母开头');
      return;
    }
    create.mutate();
  };
  const submitIntake = (e: FormEvent) => {
    e.preventDefault();
    if (imText.trim()) intake.mutate();
  };
  const submitFeedback = (e: FormEvent) => {
    e.preventDefault();
    if (selected) feedback.mutate();
  };

  return (
    <div className="space-y-4 pb-6 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold flex items-center gap-2">
            <Sparkles className="size-5 text-primary" /> 一人开发团队
          </h1>
          <p className={muted}>一个人当主管：接收需求 → 智能体维护系统 → 沉淀技能 → 反馈学习 → 下次复用</p>
        </div>
        <div className="flex items-center gap-2">
          <NativeSelect value={project} onChange={(e) => switchProject(e.target.value)} aria-label="项目" className="w-44">
            <option value="">默认</option>
            {projectList.map((p) => (
              <option key={p.name} value={p.name}>{p.name}</option>
            ))}
          </NativeSelect>
          <Button size="sm" variant="outline" onClick={refreshAll} disabled={loading}>
            <RefreshCw className={loading ? 'animate-spin' : ''} /> 刷新
          </Button>
          <Button size="sm" onClick={() => demo.mutate()} disabled={demo.isPending}>
            {demo.isPending ? <LoaderCircle className="animate-spin" /> : <Play />} 一键运行演示闭环
          </Button>
        </div>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-destructive">
          {soloDevError(error)}
        </p>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: '需求总数', value: stats?.requirements ?? 0 },
              { label: '已交付沉淀', value: stats?.done ?? 0 },
              { label: '沉淀技能', value: stats?.skills ?? 0 },
              { label: '技能复用 / 自修', value: `${stats?.reuses ?? 0} / ${stats?.heals ?? 0}` },
            ].map((card) => (
              <div key={card.label} className={`${panel} p-3`}>
                <div className={muted}>{card.label}</div>
                <div className="mt-1 text-xl font-semibold tabular-nums">{card.value}</div>
              </div>
            ))}
          </div>

          <div className={`${panel} p-3`} aria-label="闭环阶段">
            <div className="flex flex-wrap items-center gap-2">
              {(overview.data?.stages ?? []).map((stage, index) => (
                <div key={stage.id} className="flex items-center gap-2">
                  <span className="rounded-lg border px-2.5 py-1 text-xs">
                    {stage.label} <strong className="tabular-nums">{stage.count}</strong>
                  </span>
                  {index < (overview.data?.stages.length ?? 0) - 1 && <ChevronRight className="size-3 text-muted-foreground" />}
                </div>
              ))}
            </div>
          </div>

          <Tabs value={tab} onValueChange={setTab}>
            <TabsList>
              <TabsTrigger value="requirements">需求闭环 ({list.length})</TabsTrigger>
              <TabsTrigger value="skills">技能沉淀 ({skillList.length})</TabsTrigger>
              <TabsTrigger value="learning">自我学习 ({learnList.length})</TabsTrigger>
              <TabsTrigger value="intake">IM 接入与示例系统</TabsTrigger>
            </TabsList>

            <TabsContent value="requirements" className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)]">
                <div className="space-y-3">
                  <form onSubmit={submitCreate} className={`${panel} space-y-2 p-3`}>
                    <div className="font-medium">提交需求</div>
                    <Input value={title} onChange={(e) => setTitle(e.target.value)}
                      placeholder={overview.data?.intakeExample ?? '例如：为表单增加必填项校验'}
                      aria-label="需求标题" />
                    <Textarea value={body} onChange={(e) => setBody(e.target.value)}
                      placeholder="补充说明、验收要求（选填）" aria-label="需求说明" rows={2} />
                    <div className="flex items-center gap-2">
                      <NativeSelect value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="优先级">
                        <option value="P0">P0</option>
                        <option value="P1">P1</option>
                        <option value="P2">P2</option>
                      </NativeSelect>
                      <Button type="submit" size="sm" disabled={create.isPending || !title.trim()}>
                        {createTarget ? '创建项目并接单' : '接单拆解'}
                      </Button>
                    </div>
                    {newProjectOpen ? (
                      <div className="space-y-1">
                        <Input
                          value={newProjectName}
                          onChange={(e) => setNewProjectName(e.target.value)}
                          placeholder="新项目名，如 web-shop"
                          aria-label="新项目名称"
                          className="font-mono"
                        />
                        <p className="text-xs text-muted-foreground">
                          项目名：3-64 位小写字母、数字、连字符，字母开头；首条需求提交后自动建档，并把这条需求转入该项目。
                        </p>
                        <button type="button" className="text-xs text-muted-foreground underline" onClick={() => { setNewProjectOpen(false); setNewProjectName(''); }}>
                          取消新建，提交到当前项目
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="text-xs text-primary" onClick={() => setNewProjectOpen(true)}>
                        作为新项目提交…
                      </button>
                    )}
                  </form>

                  <div className={`${panel} divide-y`} aria-label="需求列表">
                    {list.length === 0 ? (
                      <p className="p-6 text-center text-muted-foreground">还没有需求，点击「一键运行演示闭环」试一遍</p>
                    ) : list.map((item) => (
                      <button key={item.id} type="button" onClick={() => setSelectedId(item.id)}
                        className={`w-full space-y-1 p-3 text-left transition-colors hover:bg-accent ${selected?.id === item.id ? 'bg-accent' : ''}`}>
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-2 font-medium">{item.title}</span>
                          <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-xs ${statusTone(item.status)}`}>
                            {statusLabels[item.status]}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <span>{sourceLabels[item.source] ?? item.source}</span>
                          <span>·</span>
                          <span>{item.priority}</span>
                          {(item.matchedSkills ?? []).map((name) => (
                            <Badge key={name} variant="secondary" className="text-xs">复用 {name}</Badge>
                          ))}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div className={`${panel} p-4`}>
                  {!selected ? (
                    <p className="py-12 text-center text-muted-foreground">选择一条需求查看角色计划、检查记录与技能沉淀</p>
                  ) : (
                    <RequirementDetail
                      req={selected}
                      busy={step.isPending || run.isPending}
                      onStep={() => step.mutate()}
                      onRun={() => run.mutate()}
                      rating={rating} setRating={setRating} comment={comment} setComment={setComment}
                      onFeedback={submitFeedback} feedbackBusy={feedback.isPending}
                    />
                  )}
                </div>
              </div>
            </TabsContent>

            <TabsContent value="skills" className="space-y-3">
              <p className={muted}>
                技能沉淀目标团队：<span className="font-medium">{currentTeam ?? '—'}</span>
                ，项目技能随 Team CR 落在 teams/&lt;team&gt;/skills/（无 CR 时落共享层）；可用
                <code className="mx-1 rounded bg-muted px-1 py-0.5 text-xs">GET /api/v1/skills?team={currentTeam}</code>
                查询团队技能包。
              </p>
              <div className="grid gap-3 md:grid-cols-2">
                {skillList.length === 0 ? (
                  <p className={`${panel} p-6 text-center text-muted-foreground`}>交付需求后会自动沉淀团队技能包（SKILL.md）</p>
                ) : skillList.map((sk) => (
                  <div key={sk.name} className={`${panel} space-y-2 p-4`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium flex items-center gap-1.5"><BookOpen className="size-4 text-primary" />{sk.name}</div>
                        <div className={muted}>{sk.description}</div>
                      </div>
                      <Badge variant="outline">v{sk.version}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      <Badge variant="secondary">复用 {sk.reuseCount} 次</Badge>
                      {(sk.tags ?? []).map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
                    </div>
                    <div className="text-xs text-muted-foreground break-all">存储路径：{sk.path}</div>
                    {sk.lessons.length > 0 && (
                      <div className="rounded-lg bg-amber-500/10 p-2 text-xs">
                        <div className="font-medium">自我学习回写</div>
                        {(sk.lessons ?? []).map((lesson) => <div key={lesson}>· {lesson}</div>)}
                      </div>
                    )}
                    <details className="text-xs">
                      <summary className="cursor-pointer text-primary">查看执行步骤</summary>
                      <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                        {(sk.steps ?? []).map((s) => <li key={s}>{s}</li>)}
                      </ol>
                    </details>
                  </div>
                ))}
              </div>
            </TabsContent>

            <TabsContent value="learning">
              <div className={`${panel} divide-y`}>
                {learnList.length === 0 ? (
                  <p className="p-6 text-center text-muted-foreground">用户反馈、自查自修和技能复用都会沉淀为经验条目</p>
                ) : learnList.map((entry) => (
                  <div key={entry.id} className="flex flex-wrap items-start justify-between gap-2 p-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary">
                          {entry.kind === 'feedback' ? `用户反馈 ${entry.rating}/5` : entry.kind === 'self-heal' ? '自查自修' : '技能复用'}
                        </Badge>
                        <span className="font-medium">{entry.skillName}</span>
                        {entry.appliedToSkill && <Badge variant="outline" className="text-emerald-700">已回写 SKILL.md</Badge>}
                      </div>
                      <div>{entry.summary}</div>
                    </div>
                    <span className="text-xs text-muted-foreground">{time(entry.at)}</span>
                  </div>
                ))}
              </div>
            </TabsContent>

            <TabsContent value="intake" className="space-y-4">
              <div className="grid gap-4 lg:grid-cols-2">
                <form onSubmit={submitIntake} className={`${panel} space-y-2 p-4`}>
                  <div className="font-medium flex items-center gap-1.5"><Send className="size-4" /> 模拟 IM 消息接单</div>
                  <p className={muted}>企业微信等 IM 或配置化多源同步可调用同一入口，自动提取标题、标签并拆解角色任务。</p>
                  <Input value={imFrom} onChange={(e) => setImFrom(e.target.value)} aria-label="IM 发送者" placeholder="@发送者" />
                  <Textarea value={imText} onChange={(e) => setImText(e.target.value)} rows={3}
                    aria-label="IM 消息内容" placeholder="第一行作为标题，后续作为需求说明" />
                  <Button type="submit" size="sm" disabled={intake.isPending || !imText.trim()}>
                    <Plus /> 从 IM 文本生成需求
                  </Button>
                  <div className="rounded-lg bg-muted/60 p-2 font-mono text-xs break-all">
                    POST /api/agentteams/enterprise/solo-dev/intake<br />
                    {`{"source":"im","from":"@user","text":"请为表单增加必填项校验"}`}
                  </div>
                </form>

                <div className={`${panel} space-y-2 p-4`}>
                  <div className="font-medium flex items-center gap-1.5"><Terminal className="size-4" /> 维护中的示例系统</div>
                  <p className={muted}>智能体执行的真实工作区文件（对象存储 solodev/workspace/），检查与自修都作用在它上面。</p>
                  <div className="max-h-72 space-y-2 overflow-auto">
                    {fileList.filter((f) => f.path.includes('todo-service/')).map((f) => (
                      <details key={f.path} className="rounded-lg border p-2 text-xs">
                        <summary className="cursor-pointer font-mono">{f.path.replace('solodev/workspace/', '')}</summary>
                        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">{f.content}</pre>
                      </details>
                    ))}
                    {fileList.length === 0 && <p className={muted}>提交第一条需求后初始化示例工程。</p>}
                  </div>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

function RequirementDetail({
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
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{req.title}</h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className={`rounded-md px-1.5 py-0.5 ${statusTone(req.status)}`}>{statusLabels[req.status]}</span>
            <span>{sourceLabels[req.source] ?? req.source}</span>
            {req.from && <span>· {req.from}</span>}
            <span>· {time(req.createdAt)}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {req.status !== 'done' && req.status !== 'needs_human' && (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={onStep}>推进一步</Button>
              <Button size="sm" disabled={busy} onClick={onRun}>
                {busy ? <LoaderCircle className="animate-spin" /> : <Play />} 一键跑完
              </Button>
            </>
          )}
        </div>
      </div>

      {req.body && <p className="rounded-lg bg-muted/50 p-2">{req.body}</p>}
      {req.blockReason && (
        <p role="alert" className="flex items-center gap-1.5 rounded-lg bg-red-500/10 p-2 text-red-700">
          <CircleAlert className="size-4" /> {req.blockReason}
        </p>
      )}
      {req.matchedSkills.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">命中可复用技能：</span>
          {(req.matchedSkills ?? []).map((name) => <Badge key={name} className="gap-1"><Sparkles className="size-3" />{name}</Badge>)}
        </div>
      )}

      <div>
        <div className="mb-2 font-medium">角色任务拆解</div>
        <ol className="space-y-2">
          {(req.plan ?? []).map((step) => (
            <li key={step.step} className="rounded-lg border p-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">#{step.step}</Badge>
                <span className="font-medium">{step.role}</span>
                <span>· {step.title}</span>
                {step.skillName && <Badge variant="secondary">{step.skillName}</Badge>}
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {(step.acceptance ?? []).map((a) => <li key={a}>{a}</li>)}
              </ul>
            </li>
          ))}
        </ol>
      </div>

      {req.runs.length > 0 && (
        <div>
          <div className="mb-2 font-medium">执行 / 回归 / 自修记录</div>
          <div className="space-y-2">
            {(req.runs ?? []).map((run, i) => (
              <div key={i} className="rounded-lg border p-2.5 text-xs">
                <div className="flex items-center gap-2">
                  {run.status === 'healed' ? <Wrench className="size-3.5 text-amber-600" />
                    : run.status === 'ok' ? <CheckCircle2 className="size-3.5 text-emerald-600" />
                      : <CircleAlert className="size-3.5 text-red-600" />}
                  <span className="font-medium">{run.stage}</span>
                  <Badge variant="outline">{run.status}</Badge>
                  <span className="ml-auto text-muted-foreground">{time(run.at)}</span>
                </div>
                {run.fix && <div className="mt-1 text-amber-700 dark:text-amber-300">自修：{run.fix}</div>}
                <ul className="mt-1 space-y-0.5 pl-1">
                  {(run.checks ?? []).map((c) => (
                    <li key={c.name} className={c.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                      {c.ok ? '✓' : '✗'} {c.name}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {req.status === 'done' && (
        <form onSubmit={onFeedback} className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <div className="font-medium">验收反馈 → 自我学习</div>
          <p className="text-xs text-muted-foreground">
            评分 ≤ 3 或填写纠正意见时，会把教训回写到「{req.skillName}」的 SKILL.md 并递增版本。
          </p>
          <div className="flex items-center gap-2">
            <NativeSelect value={rating} onChange={(e) => setRating(e.target.value)} aria-label="满意度评分">
              {[5, 4, 3, 2, 1].map((n) => <option key={n} value={String(n)}>{n} 分</option>)}
            </NativeSelect>
            <Input value={comment} onChange={(e) => setComment(e.target.value)}
              aria-label="纠正或评价" placeholder="例如：错误提示应定位到具体字段" />
            <Button type="submit" size="sm" disabled={feedbackBusy}>提交反馈</Button>
          </div>
        </form>
      )}
    </div>
  );
}
