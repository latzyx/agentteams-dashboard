'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { onlineManager, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Clock, LoaderCircle, RefreshCw, Square, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { ApiError } from '@/lib/api-error';
import {
  durableRunLabels, isDurableRunActive, isDurableRunBlocking, soloDevApi, soloDevError, statusLabels,
  type SoloDurableRun, type SoloRequirement,
} from '@/lib/solo-dev-api';
import { formatTime, nextActionLabel } from './solo-dev-ui';
import { clearRunIntent, getOrCreateRunIntent, intentStorageKey, readRunIntent, type RunIntentScope } from './solo-dev-run-intent';

const runQuery = (scope: RunIntentScope) => ['solo-dev', 'durable-runs', scope.user, scope.controller, scope.project, scope.requirement] as const;
const knownRejected = (err: unknown) => err instanceof ApiError && [400, 401, 403, 404, 405, 409, 413, 422].includes(err.status);
const noPolling = (err: unknown) => err instanceof ApiError && [401, 403, 404, 405].includes(err.status);

function runMessage(run: SoloDurableRun) {
  if (run.status === 'queued') return '已收到后台运行编号，任务正在排队。';
  if (run.status === 'running') return run.cancelRequested ? '取消请求已记录，等待后台确认。' : '后台正在执行，关闭页面不会终止该记录。';
  if (run.status === 'succeeded' && run.requirementStatus === 'awaiting_review') return '后台准备证据已结束；工单仍待独立审核，未发布或部署。';
  if (run.status === 'succeeded') return run.skillPublicationPending ? '服务端已确认内嵌运行完成，技能草稿已保存，尚未发布共享技能。' : '服务端已确认本次内嵌运行完成。';
  if (run.status === 'cancelled') return '服务端已确认本次运行取消。';
  if (run.status === 'needs_review') return '运行结果需人工核对，不应自动重试。';
  return '服务端记录本次运行失败。';
}

export function DurableRunPanel({
  requirement, project, externalEnvironment, environmentKnown, externalBound, stepBusy, onStep, onLegacyRun,
}: {
  requirement: SoloRequirement; project: string; externalEnvironment: boolean; environmentKnown: boolean; externalBound: boolean;
  stepBusy: boolean; onStep: () => void; onLegacyRun: () => void;
}) {
  const username = useAgentTeamsStore(s => s.sessionUser);
  const mode = useAgentTeamsStore(s => s.sessionMode);
  const user = username ? `${mode ?? 'session'}:${username}` : '';
  const controllerUrl = useAgentTeamsStore(s => s.controllerUrl);
  // Avoid recording URL query credentials or userinfo in the intent pointer.
  const controller = useMemo(() => {
    try { const url = new URL(controllerUrl); return url.origin + url.pathname; }
    catch { return 'configured-controller'; }
  }, [controllerUrl]);
  const scope = useMemo<RunIntentScope>(() => ({ user, controller, project, requirement: requirement.id }), [user, controller, project, requirement.id]);
  const client = useQueryClient();
  const currentScope = useRef(intentStorageKey(scope));
  useLayoutEffect(() => {
    currentScope.current = intentStorageKey(scope);
    return () => { currentScope.current = ""; };
  }, [scope]);
  const isCurrentScope = (target: RunIntentScope) => currentScope.current === intentStorageKey(target);
  const [intent, setIntent] = useState<string | null>(() => readRunIntent(scope));
  const [notice, setNotice] = useState<{ message: string; warning?: boolean } | null>(null);
  const busyLock = useRef(false);

  useEffect(() => {
    setIntent(readRunIntent(scope));
    setNotice(null);
    const onStorage = (event: StorageEvent) => {
      if (event.key === intentStorageKey(scope) || event.key === null) setIntent(readRunIntent(scope));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [scope]);

  const localFixture=requirement.delivery?.mode==='local_verified_fixture';
  const query = useQuery({
    queryKey: runQuery(scope),
    enabled: !!scope.user && !localFixture,
    queryFn: ({ signal }) => soloDevApi.durableRuns(scope.requirement, scope.project, signal),
    staleTime: 0, retry: false, refetchOnMount: 'always', refetchOnReconnect: 'always', refetchOnWindowFocus: 'always',
    refetchInterval: q => {
      if (q.state.error && noPolling(q.state.error)) return false;
      if (intent || q.state.data?.some(isDurableRunActive)) return 2000;
      // Read-only polling discovers new executions from other tabs / operators.
      return 5000;
    },
  });
  const runs = query.data ?? [];
  const blocking = runs.some(isDurableRunBlocking);
  const requirementsEnd = ['done','needs_human','awaiting_review','delivered','approved_for_delivery'].includes(requirement.status)
    || runs[0]?.status === 'succeeded' || ['done','needs_human','awaiting_review','delivered','approved_for_delivery'].includes(runs[0]?.requirementStatus??'');
  const authoritative = query.isSuccess && !query.isError && !query.isFetching && !query.isPaused;
  const fingerprint = runs.map(r => r.id + ':' + r.status + ':' + r.stepsCompleted + ':' + r.requirementStatus).join('|');
  useEffect(() => {
    if (!query.isSuccess || !fingerprint) return;
    // The requirement and skill projections remain server-derived, even when
    // a different browser or process advances the background execution.
    void client.invalidateQueries({ queryKey: ['solo-dev', 'requirements', scope.project] });
    void client.invalidateQueries({ queryKey: ['solo-dev', 'overview', scope.project] });
    void client.invalidateQueries({ queryKey: ['solo-dev', 'skills', scope.project] });
    void client.invalidateQueries({ queryKey: ['solo-dev', 'learning', scope.project] });
  }, [client, scope.project, fingerprint, query.isSuccess]);

  const observeServerRun = (target: RunIntentScope, record: SoloDurableRun) => {
    // This record came from the authenticated Controller write response. Keep
    // it visible until the list refreshes, preventing a new execution in the
    // interval between a confirmed admission and the next authoritative GET.
    client.setQueryData<SoloDurableRun[]>(runQuery(target), previous => {
      const newer = previous?.find(run => run.id === record.id && Date.parse(run.updatedAt) > Date.parse(record.updatedAt));
      if (newer) return previous;
      const current = previous ?? [];
      return [record, ...current.filter(run => run.id !== record.id)].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id));
    });
  };
  const refreshRun = (target: RunIntentScope) => {
    void client.invalidateQueries({ queryKey: runQuery(target) });
    void client.invalidateQueries({ queryKey: ['solo-dev', 'requirements', target.project] });
  };

  const submit = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: (args: { scope: RunIntentScope; key: string; replay: boolean }) =>
      soloDevApi.submitDurableRun(args.scope.requirement, args.scope.project, args.key),
    onSuccess: (run, args) => {
      observeServerRun(args.scope, run);
      clearRunIntent(args.scope, args.key);
      if (isCurrentScope(args.scope)) {
        setIntent(readRunIntent(args.scope));
        setNotice({ message: `${runMessage(run)} 运行编号：${run.id}` });
      }
      refreshRun(args.scope);
    },
    onError: (err, args) => {
      // A definite rejection of a fresh key cannot have admitted that run.
      // A replay could refer to an older admission: keep its pointer until
      // confirmed, including after authorization is restored.
      if (!args.replay && knownRejected(err)) clearRunIntent(args.scope, args.key);
      if (isCurrentScope(args.scope)) {
        setIntent(readRunIntent(args.scope));
        setNotice({ warning: true, message: !args.replay && knownRejected(err)
          ? `后台提交被拒绝：${soloDevError(err)}`
          : '提交回执未确认。请查询服务端记录或使用相同编号重新获取回执，不要创建新任务。' });
      }
      refreshRun(args.scope);
    },
    onSettled: () => { busyLock.current = false; },
  });
  const cancel = useMutation({
    retry: false, networkMode: 'always',
    mutationFn: (args: { scope: RunIntentScope; runId: string }) =>
      soloDevApi.cancelDurableRun(args.scope.requirement, args.runId, args.scope.project),
    onSuccess: (run, args) => {
      observeServerRun(args.scope, run);
      if (isCurrentScope(args.scope)) setNotice({ message: runMessage(run) });
      refreshRun(args.scope);
    },
    onError: (err, args) => {
      if (isCurrentScope(args.scope)) setNotice({ warning: true, message: knownRejected(err)
        ? `取消请求被拒绝：${soloDevError(err)}`
        : '取消回执未确认，正在重新查询同一运行编号；不能视为已取消。' });
      refreshRun(args.scope);
    },
    onSettled: () => { busyLock.current = false; },
  });

  const canCreate = authoritative && !blocking && !requirementsEnd && !externalEnvironment && environmentKnown && !!scope.user;
  const canReplay = authoritative && !!intent && !!scope.user;
  const busy = submit.isPending || cancel.isPending || stepBusy;
  const start = () => {
    if (busyLock.current || busy || !authoritative) return;
    if (!onlineManager.isOnline()) { setNotice({ warning: true, message: '当前离线，请恢复连接后手动提交，不会自动重放。' }); return; }
    const pendingKey = readRunIntent(scope);
    if (!pendingKey && !canCreate) return;
    try {
      const args = getOrCreateRunIntent(scope, runs[0]?.id);
      setIntent(args.key);
      setNotice(null);
      busyLock.current = true;
      submit.mutate({ scope, ...args });
    } catch (err) { setNotice({ warning: true, message: soloDevError(err) }); }
  };

  const canLegacy = authoritative && !blocking && !intent && !busy && !requirementsEnd && environmentKnown && !externalEnvironment && !!scope.user;
  const requestCancel = (run: SoloDurableRun) => {
    if (!authoritative || busy || busyLock.current || !onlineManager.isOnline() || !isDurableRunActive(run) || run.cancelRequested) return;
    busyLock.current = true;
    setNotice(null);
    cancel.mutate({ scope, runId: run.id });
  };

  if(localFixture) return <section aria-label="受控本地项目执行" className="space-y-2 text-xs"><h3 className="font-semibold">受控本地项目执行</h3><p className="rounded border bg-muted/30 p-2">该工单使用管理员预配置的受控本地 Git 项目；验证与交付在主栏独立证据面板办理，不使用内嵌后台任务或旧同步流转。</p></section>;
  return (
    <section className="space-y-3" aria-label="持久化后台执行">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold">后台运行</h3>
        <Button size="sm" variant="ghost" aria-label="刷新后台运行" disabled={query.isFetching || !scope.user}
          onClick={() => { void query.refetch(); }}>
          <RefreshCw className={query.isFetching ? 'size-3.5 animate-spin' : 'size-3.5'} />
        </Button>
      </div>
      <p className="rounded-md bg-muted/40 p-2 text-xs leading-relaxed text-muted-foreground">
        持久化后台只准备 Controller 内嵌示例与静态检查证据，之后需独立审核。不执行真实外部 CLI/Git、UAT 或生产发布。
      </p>
      {!environmentKnown && <p className="text-xs text-status-waiting">运行环境尚未确认，暂停新任务和同步流转。</p>}
      {externalEnvironment && <p className="text-xs text-status-waiting">检测到外部运行环境。缺少独立执行及测试证据协议，真实外部流转已暂停。{!externalBound && "请先绑定项目运行环境。"}</p>}
      {!scope.user && <p role="alert" className="text-xs text-status-failed">等待当前登录身份确认。</p>}
      {query.isPaused && !query.isError && <p role="status" className="text-xs text-status-waiting">当前连接不可用，显示的是上次读取记录，操作已暂停。</p>}
      {query.isError && (
        <p role="alert" className="rounded-md bg-status-failed/10 p-2 text-xs text-status-failed">
          无法确认后台运行状态：{soloDevError(query.error)}。历史记录如有显示仅为上次读取，操作已暂停。{query.error instanceof ApiError && [404, 405].includes(query.error.status) && ' 请核对项目和工单是否存在，并确认 Controller 已升级支持后台运行接口。'}
        </p>
      )}
      {notice && <p role={notice.warning ? 'alert' : 'status'} className={`rounded-md p-2 text-xs ${notice.warning ? 'bg-status-waiting/10 text-status-waiting' : 'bg-muted/40'}`}>{notice.message}</p>}
      {intent && (
        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 p-2 text-xs leading-relaxed">
          <CircleAlert className="size-3.5 shrink-0" /> 尚有提交编号等待确认。重新获取回执将使用同一编号，不会重新创建运行。
        </p>
      )}
      {(canReplay || !requirementsEnd || intent) && (
        <Button size="sm" className="w-full" onClick={start} disabled={busy || (!canCreate && !canReplay)}>
          {submit.isPending ? <LoaderCircle className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
          {intent ? '使用原编号重新获取回执' : runs[0] && ['failed', 'cancelled'].includes(runs[0].status) ? '重新发起后台运行' : '提交后台运行'}
        </Button>
      )}
      {runs.some(r => r.status === 'needs_review') && <p role="alert" className="text-xs text-status-waiting">存在待人工核对的运行，自动流转与重复执行已暂停。</p>}
      {query.isPending && scope.user ? <p className="text-xs text-muted-foreground">读取服务端运行记录…</p> : runs.length > 0 ? (
        <ol className="space-y-2" aria-label="服务端运行历史">
          {runs.map(run => (
            <li key={run.id} className="space-y-1.5 rounded-lg border p-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="outline">{durableRunLabels[run.status]}</Badge>
                <span className="ml-auto text-muted-foreground">尝试 {run.attempt}/{run.maxAttempts}</span>
              </div>
              <code className="block break-all text-[11px]">{run.id}</code>
              <div className="text-muted-foreground">已推进 {run.stepsCompleted} 步 · {statusLabels[run.requirementStatus]}</div>
              <div className="flex items-start gap-1 text-muted-foreground"><Clock className="mt-0.5 size-3 shrink-0" /> {formatTime(run.createdAt)}{run.finishedAt ? ' → ' + formatTime(run.finishedAt) : ''}</div>
              {run.startedAt && <div className="text-muted-foreground">开始：{formatTime(run.startedAt)}</div>}
              {run.skillPublicationPending && <p className="text-status-waiting">技能草稿已持久化，尚未发布共享技能库。</p>}
              {run.error && <p className="break-words text-status-failed">{run.error}</p>}
              {run.cancelRequested && isDurableRunActive(run) && <p className="text-status-waiting">已请求取消，等待后台确认</p>}
              {isDurableRunActive(run) && !run.cancelRequested && <Button size="sm" variant="outline" disabled={busy || !authoritative}
                onClick={() => requestCancel(run)} aria-label={`取消运行 ${run.id}`}><Square className="size-3" /> 请求取消</Button>}
            </li>
          ))}
        </ol>
      ) : authoritative && <p className="text-xs text-muted-foreground">服务端暂无后台运行记录。</p>}
      {!requirementsEnd && (
        <div className="space-y-2 border-t pt-3">
          <Button size="sm" variant="outline" className="w-full" disabled={!canLegacy} onClick={onStep}>{nextActionLabel(requirement.status)}（同步单步）</Button>
          {externalEnvironment && <Button size="sm" variant="outline" className="w-full" disabled={!canLegacy} onClick={onLegacyRun}>外部流转（证据协议待完善）</Button>}
        </div>
      )}
    </section>
  );
}
