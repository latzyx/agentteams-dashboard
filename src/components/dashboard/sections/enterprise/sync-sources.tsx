'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { CalendarClock, Pencil, PlayCircle, Plus, History, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  api,
  date,
  errorText,
  Form,
  Grid,
  muted,
  panel,
  row,
  spread,
  useData,
  useRefresh,
  type Resources,
} from './shared';

export type SyncRun = {
  id: string;
  sourceId: string;
  trigger: string;
  status: string;
  dryRun: boolean;
  actor?: string;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  departments: number;
  members: number;
  diff: {
    departmentsAdded?: { id: number; name: string }[];
    departmentsUpdated?: { id: number; name: string }[];
    departmentsRemoved?: { id: number; name: string }[];
    changes: { action: string; before?: { name: string; userId: string }; after: { name: string; userId: string } }[];
  };
  error?: string;
};

export type SyncSourceView = {
  id: string;
  name?: string;
  kind: string;
  provider: string;
  enabled: boolean;
  options?: Record<string, string>;
  mapping: Record<string, string>;
  scope: { departmentIds?: string[]; includeDisabled?: boolean };
  schedule: { intervalSeconds?: number };
  credentialFields?: string[];
  revision: string;
  lastRunAt?: string;
  lastStatus?: string;
  lastError?: string;
  credentialsSet?: Record<string, boolean>;
  lastRun?: SyncRun;
};

type FieldDef = { key: string; label: string; type?: 'text' | 'password' | 'textarea'; placeholder?: string };

const CATALOG: Record<
  string,
  Record<string, { label: string; options: FieldDef[]; credentials: FieldDef[]; mapping?: boolean; hint?: string }>
> = {
  im: {
    wecom: {
      label: '企业微信',
      options: [
        { key: 'apiBase', label: 'API 地址', placeholder: '默认 https://qyapi.weixin.qq.com' },
        { key: 'rootDepartmentId', label: '根部门 ID', placeholder: '默认 1' },
      ],
      credentials: [
        { key: 'corpId', label: 'CorpID' },
        { key: 'corpSecret', label: '应用 Secret', type: 'password' },
      ],
    },
    dingtalk: {
      label: '钉钉',
      options: [
        { key: 'apiBase', label: 'API 地址', placeholder: '默认 https://oapi.dingtalk.com' },
        { key: 'rootDepartmentId', label: '根部门 ID', placeholder: '默认 1' },
        { key: 'timeoutSeconds', label: '超时秒数', placeholder: '默认 15' },
      ],
      credentials: [
        { key: 'appKey', label: '应用 AppKey' },
        { key: 'appSecret', label: '应用 AppSecret', type: 'password' },
      ],
    },
    feishu: {
      label: '飞书 / Lark',
      options: [
        { key: 'apiBase', label: 'API 地址', placeholder: '默认 https://open.feishu.cn' },
        { key: 'rootDepartmentId', label: '根部门 ID', placeholder: '默认 0（虚拟根部门）' },
        { key: 'timeoutSeconds', label: '超时秒数', placeholder: '默认 15' },
      ],
      credentials: [
        { key: 'appId', label: '应用 App ID' },
        { key: 'appSecret', label: '应用 App Secret', type: 'password' },
      ],
    },
    mock: { label: 'Mock（仅模拟模式）', options: [], credentials: [] },
  },
  database: {
    postgres: {
      label: 'PostgreSQL',
      options: [
        { key: 'host', label: '主机' },
        { key: 'port', label: '端口', placeholder: '默认 5432' },
        { key: 'database', label: '数据库' },
        { key: 'user', label: '用户名' },
        { key: 'departmentsQuery', label: '部门查询 SQL', type: 'textarea' },
        { key: 'usersQuery', label: '用户查询 SQL', type: 'textarea' },
        { key: 'sslmode', label: 'sslmode', placeholder: '默认 disable' },
        { key: 'timeoutSeconds', label: '超时秒数', placeholder: '默认 30' },
        { key: 'maxRows', label: '最大行数', placeholder: '默认 20000' },
      ],
      credentials: [
        { key: 'password', label: '密码', type: 'password' },
        { key: 'dsn', label: '或完整 DSN（优先）' },
      ],
      mapping: true,
    },
    mysql: {
      label: 'MySQL',
      options: [
        { key: 'host', label: '主机' },
        { key: 'port', label: '端口', placeholder: '默认 3306' },
        { key: 'database', label: '数据库' },
        { key: 'user', label: '用户名' },
        { key: 'departmentsQuery', label: '部门查询 SQL', type: 'textarea' },
        { key: 'usersQuery', label: '用户查询 SQL', type: 'textarea' },
        { key: 'timeoutSeconds', label: '超时秒数', placeholder: '默认 30' },
        { key: 'maxRows', label: '最大行数', placeholder: '默认 20000' },
      ],
      credentials: [
        { key: 'password', label: '密码', type: 'password' },
        { key: 'dsn', label: '或完整 DSN（优先）' },
      ],
      mapping: true,
    },
    kingbase: {
      label: '人大金仓 KingbaseES',
      options: [
        { key: 'host', label: '主机' },
        { key: 'port', label: '端口', placeholder: '默认 5432' },
        { key: 'database', label: '数据库' },
        { key: 'user', label: '用户名' },
        { key: 'departmentsQuery', label: '部门查询 SQL', type: 'textarea' },
        { key: 'usersQuery', label: '用户查询 SQL', type: 'textarea' },
        { key: 'sslmode', label: 'sslmode', placeholder: '默认 disable' },
        { key: 'timeoutSeconds', label: '超时秒数', placeholder: '默认 30' },
        { key: 'maxRows', label: '最大行数', placeholder: '默认 20000' },
      ],
      credentials: [
        { key: 'password', label: '密码', type: 'password' },
        { key: 'dsn', label: '或完整 DSN（优先）' },
      ],
      mapping: true,
    },
    sqlserver: {
      label: 'SQL Server',
      options: [
        { key: 'host', label: '主机' },
        { key: 'port', label: '端口', placeholder: '默认 1433' },
        { key: 'database', label: '数据库' },
        { key: 'user', label: '用户名' },
        { key: 'encrypt', label: 'encrypt', placeholder: '如 disable（默认协商）' },
        { key: 'departmentsQuery', label: '部门查询 SQL', type: 'textarea' },
        { key: 'usersQuery', label: '用户查询 SQL', type: 'textarea' },
        { key: 'timeoutSeconds', label: '超时秒数', placeholder: '默认 30' },
        { key: 'maxRows', label: '最大行数', placeholder: '默认 20000' },
      ],
      credentials: [
        { key: 'password', label: '密码', type: 'password' },
        { key: 'dsn', label: '或完整 DSN（优先）' },
      ],
      mapping: true,
    },
  },
  api: {
    http: {
      label: 'HTTP JSON API',
      options: [
        { key: 'url', label: '接口地址（返回 departments/users）' },
        { key: 'departmentsUrl', label: '部门接口地址（与用户接口二选一组）' },
        { key: 'usersUrl', label: '用户接口地址' },
        { key: 'method', label: '请求方法', placeholder: 'GET 或 POST，默认 GET' },
        { key: 'departmentsPath', label: '部门列表 JSON 路径', placeholder: '默认 departments' },
        { key: 'usersPath', label: '用户列表 JSON 路径', placeholder: '默认 users' },
        { key: 'apiKeyHeader', label: 'API Key 请求头', placeholder: '默认 X-API-Key' },
        { key: 'timeoutSeconds', label: '超时秒数', placeholder: '默认 15' },
      ],
      credentials: [
        { key: 'token', label: 'Bearer Token', type: 'password' },
        { key: 'apiKey', label: 'API Key', type: 'password' },
        { key: 'username', label: 'Basic 用户名' },
        { key: 'password', label: 'Basic 密码', type: 'password' },
      ],
      mapping: true,
    },
  },
};

const KIND_LABELS: Record<string, string> = { im: 'IM', database: '数据库', api: 'API' };
const STATUS_LABELS: Record<string, string> = { succeeded: '成功', failed: '失败', preview: '预览' };
const CHANGE_LABELS: Record<string, string> = {
  create: '新增',
  transfer: '调岗',
  update: '更新',
  suspend: '停用',
  restore: '恢复',
  missing: '不再可见',
};

const scheduleText = (src: SyncSourceView) =>
  src.schedule.intervalSeconds
    ? '每 ' + Math.round(src.schedule.intervalSeconds / 60) + ' 分钟'
    : '手动';

export default function SyncSources({ resources }: { resources: Resources }) {
  const list = useData<SyncSourceView[]>('sync-sources', !!resources);
  const [editor, setEditor] = useState<SyncSourceView | null | undefined>(undefined);
  const [previewRun, setPreviewRun] = useState<SyncRun>();
  const [runsFor, setRunsFor] = useState<SyncSourceView>();
  const refresh = useRefresh();
  const sources = list.data ?? [];
  return (
    <section className={panel} aria-label="数据同步源">
      <div className={spread + ' p-4'}>
        <div>
          <h3 className="font-medium">数据同步源</h3>
          <p className={muted}>
            从 IM、数据库或 API 定期同步部门与人员，结果直接合并进上方组织架构，与现有成员统一管理。
          </p>
        </div>
        <Button size="sm" onClick={() => setEditor(null)}>
          <Plus className="size-4" />
          新增同步源
        </Button>
      </div>
      {list.error ? (
        <p role="alert" className="px-4 pb-4 text-destructive">
          {list.error.message}
        </p>
      ) : (
        <Grid
          headers={['同步源', '类型', '调度', '最近执行', '操作']}
          empty="尚未配置同步源。可从企业微信、数据库或 HTTP API 同步组织架构。"
          rows={sources.map((src) => [
            <>
              <span className="font-medium">{src.name || src.id}</span>
              <div className={muted}>{src.id}</div>
            </>,
            <>
              <Badge variant="outline">{KIND_LABELS[src.kind] ?? src.kind}</Badge> {src.provider}
              {!src.enabled && <Badge variant="secondary">已停用</Badge>}
            </>,
            scheduleText(src),
            src.lastRun ? (
              <>
                <Badge variant={src.lastStatus === 'failed' ? 'destructive' : 'outline'}>
                  {(src.lastStatus && STATUS_LABELS[src.lastStatus]) ?? src.lastStatus ?? ''}
                </Badge>{' '}
                {date(src.lastRun.finishedAt)} · {src.lastRun.members} 人
                {src.lastRun.error && (
                  <div className={muted} title={src.lastRun.error}>
                    {src.lastRun.error.slice(0, 80)}
                  </div>
                )}
              </>
            ) : (
              '从未执行'
            ),
            <div className={row} key="ops">
              <Button
                size="sm"
                variant="outline"
                disabled={!src.enabled}
                onClick={() =>
                  runSource(src, false).catch((err) => toast.error(errorText(err)))
                }
              >
                <PlayCircle className="size-4" />
                执行
              </Button>
              <Button size="sm" variant="outline" onClick={() => previewSource(src).then(setPreviewRun).catch((err) => toast.error(errorText(err)))}>
                预览
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRunsFor(src)}>
                <History className="size-4" />
                历史
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditor(src)}>
                <Pencil className="size-4" />
                编辑
              </Button>
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => removeSource(src).catch((err) => toast.error(errorText(err)))}>
                <Trash2 className="size-4" />
                删除
              </Button>
            </div>,
          ])}
        />
      )}
      {editor !== undefined && (
        <SourceEditor
          initial={editor}
          close={() => setEditor(undefined)}
          saved={async () => {
            setEditor(undefined);
            await refresh();
          }}
        />
      )}
      {previewRun && (
        <RunDialog
          title={
            '同步预览 · ' +
            (sources.find((s) => s.id === previewRun.sourceId)?.name || previewRun.sourceId)
          }
          run={previewRun}
          close={() => setPreviewRun(undefined)}
        />
      )}
      {runsFor && <RunsDialog source={runsFor} close={() => setRunsFor(undefined)} />}
    </section>
  );

  async function runSource(src: SyncSourceView, dryRun: boolean) {
    const run = await api<SyncRun>(`sync-sources/${src.id}/sync`, 'POST', { dryRun });
    if (dryRun) {
      setPreviewRun(run);
      return;
    }
    toast.success(
      run.status === 'succeeded'
        ? `同步完成：${run.departments} 个部门 · ${run.members} 人`
        : '同步失败：' + (run.error || '未知错误'),
    );
    await refresh();
  }

  async function previewSource(src: SyncSourceView) {
    return api<SyncRun>(`sync-sources/${src.id}/sync`, 'POST', { dryRun: true });
  }

  async function removeSource(src: SyncSourceView) {
    if (!window.confirm(`删除同步源「${src.name || src.id}」？已同步的人员与部门会保留在组织架构中。`)) return;
    await api(`sync-sources/${src.id}?revision=${encodeURIComponent(src.revision)}`, 'DELETE');
    toast.success('已删除同步源');
    await refresh();
  }
}

function RunDialog({ title, run, close }: { title: string; run: SyncRun; close: () => void }) {
  return (
    <Form wide title={title} close={close} submit={undefined}>
      <p>
        {STATUS_LABELS[run.status] ?? run.status} · {run.departments} 个部门 · {run.members} 人在职 ·{' '}
        {run.diff.changes?.length ?? 0} 条人员变更
        {run.dryRun && '（预览，未应用）'}
      </p>
      {run.error && (
        <p role="alert" className="text-destructive">
          {run.error}
        </p>
      )}
      {!!run.diff.departmentsRemoved?.length && (
        <p>将移除部门 {run.diff.departmentsRemoved.map((d) => d.name).join('、')}</p>
      )}
      {!!run.diff.changes?.length && (
        <Grid
          headers={['变更', '成员']}
          rows={run.diff.changes.map((c) => [CHANGE_LABELS[c.action] ?? c.action, c.after.name + ' · ' + c.after.userId])}
        />
      )}
    </Form>
  );
}

function RunsDialog({ source, close }: { source: SyncSourceView; close: () => void }) {
  const runs = useData<SyncRun[]>(`sync-sources/${source.id}/runs`);
  return (
    <Form wide title={'执行历史 · ' + (source.name || source.id)} close={close} submit={undefined}>
      {runs.error ? (
        <p role="alert" className="text-destructive">
          {runs.error.message}
        </p>
      ) : (
        <Grid
          headers={['时间', '触发', '状态', '规模', '错误']}
          empty="尚未执行过"
          rows={(runs.data ?? []).map((run) => [
            date(run.finishedAt || run.startedAt),
            run.trigger === 'schedule' ? '定时' : '手动',
            <Badge key="s" variant={run.status === 'failed' ? 'destructive' : 'outline'}>
              {STATUS_LABELS[run.status] ?? run.status}
              {run.dryRun ? '（预览）' : ''}
            </Badge>,
            `${run.departments} 部门 · ${run.members} 人`,
            run.error ? <span key="e">{run.error.slice(0, 120)}</span> : '—',
          ])}
        />
      )}
    </Form>
  );
}

function SourceEditor({
  initial,
  close,
  saved,
}: {
  initial: SyncSourceView | null;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const editing = initial != null;
  const [kind, setKind] = useState(initial?.kind ?? 'im');
  const [provider, setProvider] = useState(initial?.provider ?? 'wecom');
  const def = CATALOG[kind]?.[provider] ?? { label: provider, options: [], credentials: [] };
  return (
    <Form
      wide
      title={editing ? '编辑同步源 · ' + (initial.name || initial.id) : '新增同步源'}
      close={close}
      save={async (form) => {
        const mappingRaw = String(form.get('mapping') ?? '').trim();
        let mapping: Record<string, string> = {};
        if (mappingRaw) {
          try {
            mapping = JSON.parse(mappingRaw);
          } catch {
            throw new Error('字段映射必须为有效 JSON 对象');
          }
        }
        const options: Record<string, string> = {};
        for (const f of def.options) {
          const v = String(form.get('opt:' + f.key) ?? '').trim();
          if (v) options[f.key] = v;
        }
        const credentials: Record<string, string> = {};
        for (const f of def.credentials) {
          const v = String(form.get('cred:' + f.key) ?? '');
          if (v.trim()) credentials[f.key] = v.trim();
        }
        const body = {
          name: String(form.get('name') ?? '').trim(),
          kind,
          provider,
          enabled: form.has('enabled'),
          schedule: { intervalSeconds: Number(form.get('interval') ?? 0) || 0 },
          scope: {
            departmentIds: String(form.get('scopeDepts') ?? '')
              .split(/[,;\s]+/)
              .filter(Boolean),
            includeDisabled: form.has('includeDisabled'),
          },
          options,
          credentials,
          mapping,
        };
        if (editing) {
          await api<SyncSourceView>(`sync-sources/${initial.id}`, 'PUT', { ...body, revision: initial.revision });
        } else {
          const id = String(form.get('id') ?? '').trim();
          await api<SyncSourceView>('sync-sources', 'POST', id ? { ...body, id } : body);
        }
        toast.success(editing ? '同步源已更新' : '同步源已创建');
        await saved();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          名称
          <Input name="name" defaultValue={initial?.name ?? ''} placeholder="如 人事系统同步" />
        </label>
        <label className="block">
          类型
          <NativeSelect
            className="w-full rounded-md border bg-background p-2"
            value={kind}
            disabled={editing}
            onChange={(e) => {
              setKind(e.target.value);
              setProvider(Object.keys(CATALOG[e.target.value] ?? {})[0] ?? '');
            }}
          >
            {Object.entries(CATALOG).map(([k]) => (
              <option key={k} value={k}>
                {KIND_LABELS[k] ?? k}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="block">
          Provider
          <NativeSelect
            className="w-full rounded-md border bg-background p-2"
            value={provider}
            disabled={editing}
            onChange={(e) => setProvider(e.target.value)}
          >
            {Object.entries(CATALOG[kind] ?? {}).map(([p, d]) => (
              <option key={p} value={p}>
                {d.label}
              </option>
            ))}
          </NativeSelect>
        </label>
        {!editing && (
          <label className="block">
            ID
            <Input name="id" placeholder="留空自动生成" />
          </label>
        )}
      </div>
      <div className={row}>
        <label className={row}>
          <input type="checkbox" name="enabled" defaultChecked={initial?.enabled ?? true} />
          启用
        </label>
        <label className={row}>
          <input type="checkbox" name="includeDisabled" defaultChecked={initial?.scope.includeDisabled ?? false} />
          同步停用人员
        </label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          定时间隔（秒，0 为手动）
          <Input name="interval" type="number" min={0} defaultValue={initial?.schedule.intervalSeconds ?? 0} />
        </label>
        <label className="block">
          同步范围部门 ID（逗号分隔，留空为全部）
          <Input name="scopeDepts" defaultValue={(initial?.scope.departmentIds ?? []).join(',')} />
        </label>
      </div>
      {!!def.options.length && (
        <div className="space-y-3 rounded-lg border p-3">
          <h4 className="font-medium">连接配置</h4>
          {def.options.map((f) => (
            <label className="block" key={f.key}>
              {f.label}
              {f.type === 'textarea' ? (
                <Textarea name={'opt:' + f.key} rows={3} defaultValue={initial?.options?.[f.key] ?? ''} placeholder={f.placeholder} />
              ) : (
                <Input name={'opt:' + f.key} defaultValue={initial?.options?.[f.key] ?? ''} placeholder={f.placeholder} />
              )}
            </label>
          ))}
        </div>
      )}
      {!!def.credentials.length && (
        <div className="space-y-3 rounded-lg border p-3">
          <h4 className="font-medium">凭据</h4>
          {editing && <p className={muted}>凭据加密存储；编辑时留空表示保持已配置值不变。</p>}
          {def.credentials.map((f) => (
            <label className="block" key={f.key}>
              {f.label}
              {editing && initial?.credentialsSet?.[f.key] && (
                <Badge variant="secondary" className="ml-2">
                  已配置
                </Badge>
              )}
              <Input name={'cred:' + f.key} type={f.type ?? 'text'} placeholder={editing ? '留空保持不变' : ''} />
            </label>
          ))}
        </div>
      )}
      {def.mapping && (
        <label className="block">
          字段映射（JSON，可选）
          <Textarea
            name="mapping"
            rows={4}
            defaultValue={
              initial && Object.keys(initial.mapping ?? {}).length ? JSON.stringify(initial.mapping, null, 2) : ''
            }
            placeholder='{"departmentId":"dept_id","userId":"user_id"}'
          />
        </label>
      )}
      <p className={muted + ' flex items-center gap-1'}>
        <CalendarClock className="size-3" />
        同步结果合并进组织架构：成员与部门与现有数据统一展示，多源之间互不覆盖。
      </p>
    </Form>
  );
}
