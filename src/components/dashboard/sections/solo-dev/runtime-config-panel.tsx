'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, LoaderCircle, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  soloDevApi, soloDevError,
  type SoloConfigInput, type SoloConfigView,
} from '@/lib/solo-dev-api';
import { formatTime, hasValidTime, panel } from './solo-dev-ui';

const emptyConfigForm: SoloConfigInput = {
  execLayer: '', execRoot: '', execRuntime: '', execAdapter: '', refineAdapter: '',
};

const configSourceLabels: Record<string, string> = {
  stored: '后台已配置', env: '环境变量', default: '默认',
};

const configFields: { key: keyof SoloConfigInput; label: string; hint: string }[] = [
  { key: 'execLayer', label: '执行层', hint: 'embedded 仅用文档内工作区；git-sandbox 为每个系统绑定独立 Git 仓库并开分支执行' },
  { key: 'execRoot', label: 'git-sandbox 根目录', hint: 'git-sandbox 镜像与 worktree 的根目录（绝对路径），启用 git-sandbox 时必填' },
  { key: 'execRuntime', label: '运行时', hint: 'builtin 为内置确定性执行器；harness 把开发验证委派给已注册的 Harness 适配器' },
  { key: 'execAdapter', label: 'harness 适配器', hint: 'harness 运行时使用的适配器名，须来自已注册列表' },
  { key: 'refineAdapter', label: '技能精炼提案器', hint: '技能精炼实验自动生成候选编辑；未指定时由管理员人工提交提案' },
];

function configFormFrom(view?: SoloConfigView): SoloConfigInput {
  const cfg = view?.config ?? {};
  return {
    execLayer: cfg.execLayer ?? '',
    execRoot: cfg.execRoot ?? '',
    execRuntime: cfg.execRuntime ?? '',
    execAdapter: cfg.execAdapter ?? '',
    refineAdapter: cfg.refineAdapter ?? '',
  };
}

function formKey(form: SoloConfigInput): string {
  return JSON.stringify(form);
}

function configSourceTone(source?: string): string {
  if (source === 'stored') return 'bg-status-info/15 text-status-info';
  if (source === 'env') return 'bg-status-waiting/15 text-status-waiting';
  return 'bg-muted text-muted-foreground';
}

export function RuntimeConfigPanel() {
  const client = useQueryClient();
  const config = useQuery({
    queryKey: ['solo-dev', 'config'],
    queryFn: soloDevApi.config,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [form, setForm] = useState<SoloConfigInput>(emptyConfigForm);
  const [saveError, setSaveError] = useState('');
  useEffect(() => {
    if (config.data) setForm(configFormFrom(config.data));
  }, [config.data]);

  const savedForm = useMemo(() => configFormFrom(config.data), [config.data]);
  const dirty = formKey(form) !== formKey(savedForm);

  const save = useMutation({
    mutationFn: (input: SoloConfigInput) => soloDevApi.saveConfig(input),
    onSuccess: (view) => {
      setSaveError('');
      client.setQueryData(['solo-dev', 'config'], view);
      setForm(configFormFrom(view));
      // 配置热生效会影响所有系统的运行环境展示（绑定、绑定可用性），一并刷新
      client.invalidateQueries({
        queryKey: ['solo-dev'],
        predicate: (query) => query.queryKey[1] !== 'config',
      });
      toast.success('运行配置已保存并热生效');
    },
    onError: (err) => {
      const message = soloDevError(err);
      setSaveError(message);
      toast.error(message);
    },
  });

  const view = config.data;
  const stored = view?.config ?? {};
  const effective = view?.effective;
  const sources = effective?.sources ?? {};
  const warnings = effective?.warnings ?? [];
  const envNames = view?.envNames ?? {};
  const adapters = view?.registered?.execAdapters ?? [];
  const proposers = view?.registered?.refineProposers ?? [];
  const adapterChoices = form.execAdapter && !adapters.includes(form.execAdapter)
    ? [...adapters, form.execAdapter] : adapters;
  const proposerChoices = form.refineAdapter && !proposers.includes(form.refineAdapter)
    ? [...proposers, form.refineAdapter] : proposers;
  const layerForHint = form.execLayer || (sources.execLayer === 'env' ? effective?.execLayer ?? '' : '');
  const harnessRisk = form.execRuntime === 'harness' &&
    (layerForHint !== 'git-sandbox' || !form.execAdapter.trim() || !adapters.includes(form.execAdapter));
  const envRoot = sources.execRoot === 'env' ? effective?.execRoot ?? '' : '';
  const sandboxRisk = form.execLayer === 'git-sandbox' && !form.execRoot.trim() && !envRoot;
  const setField = <K extends keyof SoloConfigInput>(key: K, value: SoloConfigInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || save.isPending) return;
    save.mutate(form);
  };

  return (
    <div className="space-y-3">
      {warnings.length > 0 && (
        <div role="alert" className="space-y-1 rounded-lg border border-status-waiting/30 bg-status-waiting/10 p-3 text-xs text-status-waiting">
          <div className="flex items-center gap-1.5 font-medium">
            <CircleAlert className="size-4" /> 生效告警（已按安全默认回退）
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-xs">
            {warnings.map((w) => <li key={w}>{w}</li>)}
          </ul>
        </div>
      )}
      {saveError && (
        <p role="alert" className="rounded-lg border border-status-failed/30 bg-status-failed/5 p-3 text-xs text-status-failed">{saveError}</p>
      )}
      {config.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-failed/30 bg-status-failed/5 p-3 text-xs text-status-failed">
          <span>{soloDevError(config.error)}（运行配置读写均需管理员权限）</span>
          <Button size="sm" variant="outline" onClick={() => config.refetch()} disabled={config.isFetching}>重试</Button>
        </div>
      )}

      {!view && config.isFetching && (
        <section className={`${panel} space-y-2 p-4`} aria-label="加载运行配置">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </section>
      )}

      {view && (
        <>
          <section className={`${panel} space-y-3 p-4`} aria-label="当前生效配置">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-sm font-medium">当前生效值（全局，对所有系统生效）</div>
                <p className="text-xs text-muted-foreground">优先级：后台已配置 &gt; 环境变量 &gt; 默认值；字段留空即清除该字段的后台覆盖。</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => config.refetch()} disabled={config.isFetching}>
                刷新
              </Button>
            </div>
            <div className="overflow-hidden rounded-lg border divide-y">
              {configFields.map((field) => (
                <div key={field.key} className="grid gap-1 p-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-center">
                  <div>
                    <div className="text-muted-foreground">{field.label}</div>
                    <div className="text-[11px] text-muted-foreground/80">{field.hint}</div>
                  </div>
                  <span className="break-all font-mono text-xs">{effective?.[field.key] || '未设置'}</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className={`rounded-md px-1.5 py-0.5 ${configSourceTone(sources[field.key])}`}>
                      {configSourceLabels[sources[field.key]] ?? sources[field.key] ?? '—'}
                    </span>
                    {envNames[field.key] && (
                      <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{envNames[field.key]}</code>
                    )}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span>已注册 harness 适配器：{adapters.length ? adapters.join('、') : '无'}</span>
              <span>已注册精炼提案器：{proposers.length ? proposers.join('、') : '无'}</span>
            </div>
          </section>

          <form onSubmit={submit} className={`${panel} space-y-4 p-4`} aria-label="后台维护配置">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-sm font-medium"><SlidersHorizontal className="size-4" /> 后台维护配置</div>
                <p className="text-xs text-muted-foreground">保存后立即热生效（重建执行层与提案器），无需重启 Controller；留空即回落环境变量 / 默认。</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {dirty && <Badge variant="secondary">有未保存修改</Badge>}
                {hasValidTime(stored.updatedAt) ? (
                  <span>
                    最近保存：{formatTime(stored.updatedAt)}{stored.updatedBy ? ` · ${stored.updatedBy}` : ''}
                  </span>
                ) : (
                  <span>尚未在后台保存过配置</span>
                )}
              </div>
            </div>

            <div className="grid gap-3 lg:grid-cols-2">
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">执行层（execLayer）</span>
                <NativeSelect value={form.execLayer} onChange={(e) => setField('execLayer', e.target.value)}
                  aria-label="执行层" className="w-full">
                  <option value="">跟随环境变量 / 默认</option>
                  <option value="embedded">embedded（内置工作区）</option>
                  <option value="git-sandbox">git-sandbox（独立仓库 + 沙箱）</option>
                  <option value="off">off（禁用执行层）</option>
                </NativeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">运行时（execRuntime）</span>
                <NativeSelect value={form.execRuntime} onChange={(e) => setField('execRuntime', e.target.value)}
                  aria-label="运行时" className="w-full">
                  <option value="">跟随环境变量 / 默认（builtin）</option>
                  <option value="builtin">builtin（内置确定性执行器）</option>
                  <option value="harness">harness（外部适配器）</option>
                </NativeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">git-sandbox 根目录（execRoot）</span>
                <Input value={form.execRoot} onChange={(e) => setField('execRoot', e.target.value)}
                  aria-label="git-sandbox 根目录" placeholder="如 /data/solodev-rt" className="font-mono" />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">harness 适配器（execAdapter）</span>
                <NativeSelect value={form.execAdapter} onChange={(e) => setField('execAdapter', e.target.value)}
                  aria-label="harness 适配器" className="w-full">
                  <option value="">未指定（回落 builtin）</option>
                  {adapterChoices.map((name) => (
                    <option key={name} value={name}>{name}{adapters.includes(name) ? '' : '（未注册）'}</option>
                  ))}
                </NativeSelect>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">技能精炼提案器（refineAdapter）</span>
                <NativeSelect value={form.refineAdapter} onChange={(e) => setField('refineAdapter', e.target.value)}
                  aria-label="技能精炼提案器" className="w-full">
                  <option value="">未指定（人工提案）</option>
                  {proposerChoices.map((name) => (
                    <option key={name} value={name}>{name}{proposers.includes(name) ? '' : '（未注册）'}</option>
                  ))}
                </NativeSelect>
              </label>
            </div>

            {sandboxRisk && (
              <p className="rounded-lg bg-status-waiting/10 px-2.5 py-2 text-xs text-status-waiting">
                git-sandbox 需要根目录：填写 execRoot，或由环境变量 {envNames.execRoot ?? 'AGENTTEAMS_SOLODEV_EXEC_ROOT'} 提供；两者都没有时保存会被拒绝（400）。
              </p>
            )}
            {harnessRisk && (
              <p className="rounded-lg bg-status-waiting/10 px-2.5 py-2 text-xs text-status-waiting">
                {adapters.length === 0 ? '当前没有已注册的 harness 适配器；' : ''}
                harness 仅在 git-sandbox 执行层且选择已注册适配器时生效，不满足的组合保存后会回落 builtin 并在生效告警中说明。
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={!dirty || save.isPending}>
                {save.isPending ? <LoaderCircle className="animate-spin" /> : <Save />} 保存并热生效
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={!dirty || save.isPending}
                onClick={() => { setSaveError(''); setForm(savedForm); }}>
                <RotateCcw /> 还原为已保存
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={save.isPending}
                onClick={() => { setSaveError(''); setForm(emptyConfigForm); }}>
                清空全部覆盖（保存后回落环境 / 默认）
              </Button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}
