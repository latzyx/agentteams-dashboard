'use client';
import { useState } from 'react';
import { Plus, Rocket } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Badge } from '@/components/ui/badge';
import {
  api,
  Checks,
  date,
  departmentTree,
  type Department,
  type Endpoint,
  endpointURL,
  Form,
  Grid,
  muted,
  Page,
  panel,
  type Resources,
  row,
  Secret,
  split,
  spread,
  useData,
  useRefresh,
} from './shared';

type Edit = {
  action:
    | 'stage'
    | 'publish'
    | 'disable'
    | 'rollback'
    | 'worker-key'
    | 'access'
    | 'key-create'
    | 'key-revoke';
  endpoint?: Endpoint;
  version?: string;
  keyId?: string;
};
export default function Releases() {
  const resources = useData<Resources>('resources');
  const org = useData<{ departments: Department[] }>('organization', !!resources.data?.wecom);
  const list = useData<Endpoint[]>('endpoints');
  const refresh = useRefresh();
  const [name, setName] = useState('');
  const [edit, setEdit] = useState<Edit>();
  const [secret, setSecret] = useState('');
  const selected = list.data?.find((e) => e.name === name) ?? list.data?.[0];
  const departments = departmentTree(org.data?.departments ?? []);
  const targets: [string, string][] = [];
  const sharedManaged = new Set(
    (resources.data?.sharedAgents ?? [])
      .filter((item) => item.agentKind === 'managed')
      .map((item) => item.agentName),
  );
  for (const [id, kind] of Object.entries(resources.data?.targets ?? {})) {
    if (kind === 'managed' || kind === 'remote')
      targets.push([
        'target/' + id,
        (kind === 'managed' ? '托管镜像' : '远程 Agent') +
          ' · ' +
          id +
          (kind === 'managed' && sharedManaged.has(id) ? ' · 团队共享' : ''),
      ]);
  }
  for (const w of resources.data?.workers ?? [])
    if (w.published)
      targets.push(['worker/' + w.name, 'Worker · ' + w.name + (w.shared ? ' · 团队共享' : '')]);
  const [dest, setDest] = useState('');
  const target = dest || targets[0]?.[0] || '';
  const start = (newEndpoint = false) => {
    setDest('');
    setEdit({ action: 'stage', endpoint: newEndpoint ? undefined : selected });
  };
  const titles = {
    stage: edit?.endpoint ? '创建新版本' : '新建 Endpoint',
    publish: '确认发布',
    disable: '确认下线',
    rollback: '确认回滚',
    'worker-key': '更换 Worker 凭据',
    access: '访问设置',
    'key-create': '签发调用密钥',
    'key-revoke': '确认吊销密钥',
  };
  const e = selected;
  return (
    <Page
      queries={[list, resources, org]}
      actions={
        <Button onClick={() => start(true)} disabled={!resources.data}>
          <Plus />
          新建 Endpoint
        </Button>
      }
    >
      {e ? (
        <div className={split}>
          <aside className={panel + ' p-3 space-y-1 self-start'}>
            <h3 className="p-2 text-muted-foreground">Endpoint · {list.data?.length}</h3>
            {list.data?.map((item) => (
              <button
                key={item.name}
                className={
                  spread +
                  ' w-full text-left p-2 rounded-lg hover:bg-accent ' +
                  (item === e ? 'bg-accent font-medium' : '')
                }
                aria-pressed={item === e}
                onClick={() => setName(item.name)}
              >
                <span className="truncate">{item.name}</span>
                <Badge variant="outline">{item.enabled ? '在线' : item.active ? '已下线' : '待发布'}</Badge>
              </button>
            ))}
          </aside>
          <section className={panel + ' p-5 space-y-5'}>
            <div className={spread}>
              <h3 className={row + ' text-base font-semibold'}>
                {e.name}
                {e.enabled && <Badge variant="secondary">{e.active}</Badge>}
              </h3>
              <div className={row}>
                <Button
                  size="sm" onClick={() => start()}>
                  <Plus />
                  新版本
                </Button>
                {e.previous && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEdit({ action: 'rollback', endpoint: e })}
                  >
                    回滚至 {e.previous}
                  </Button>
                )}
                {e.enabled && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-destructive"
                    onClick={() => setEdit({ action: 'disable', endpoint: e })}
                  >
                    下线
                  </Button>
                )}
              </div>
            </div>
            <code className="block rounded-md p-3 bg-muted break-all">{endpointURL(e.name)}</code>
            <div className={spread}>
              <p className={muted}>
                并发上限 {e.maxConcurrent} ·{' '}
                {e.departments?.length
                  ? e.departments
                      .map((id) => departments.find((d) => d.id === id)?.path ?? '已移除部门 #' + id)
                      .join('、')
                  : '仅管理员及调用密钥'}
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={org.isFetching}
                onClick={() => setEdit({ action: 'access', endpoint: e })}
              >
                访问设置
              </Button>
            </div>
            <h4 className="font-medium">版本记录</h4>
            <Grid
              headers={['版本', '部署目标', '创建时间', '操作']}
              rows={[...e.versions].reverse().map((v) => {
                const active = e.enabled && e.active === v.version;
                return [
                  <>
                    {v.version} {active && <Badge variant="secondary">生产</Badge>}
                    <div className={muted}>{v.note}</div>
                  </>,
                  <>
                    {v.worker || v.target}
                    {v.image && (
                      <div title={v.image} className={muted}>
                        镜像 · {v.image.split('@sha256:').pop()?.slice(0, 12)}
                      </div>
                    )}
                  </>,
                  date(v.createdAt),
                  <div key="actions" className={row}>
                    {!active && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEdit({ action: 'publish', version: v.version, endpoint: e })}
                      >
                        <Rocket />
                        发布
                      </Button>
                    )}
                    {v.worker && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEdit({ action: 'worker-key', version: v.version, endpoint: e })}
                      >
                        更换凭据
                      </Button>
                    )}
                  </div>,
                ];
              })}
            />
            <div className={spread}>
              <h4 className="font-medium">调用密钥</h4>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEdit({ action: 'key-create', endpoint: e })}
              >
                <Plus />
                签发密钥
              </Button>
            </div>
            <Grid
              headers={['用途', '编号', '到期时间', '操作']}
              empty="尚未签发调用密钥"
              rows={(e.keys ?? []).map((k) => [
                k.label,
                k.id,
                date(k.expires),
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  key="revoke" onClick={() => setEdit({ action: 'key-revoke', endpoint: e, keyId: k.id })}
                >
                  吊销
                </Button>,
              ])}
            />
          </section>
        </div>
      ) : (
        list.data && (
          <div className={panel + ' py-16 text-center'}>
            尚无 Endpoint。选择可用的 Worker、远程 Agent 或托管镜像来创建首个版本。
          </div>
        )
      )}
      {edit && (
        <Form
          title={titles[edit.action]}
          close={() => setEdit(undefined)}
          danger={['disable', 'key-revoke'].includes(edit.action)}
          submit={edit.action === 'stage' ? '创建候选版本' : titles[edit.action]}
          disabled={edit.action === 'stage' && !target}
          save={async (form) => {
            const endpoint = edit.endpoint?.name ?? String(form.get('name')).trim();
            if (!/^[a-z][a-z0-9-]{0,47}$/.test(endpoint))
              throw new Error('名称需以小写字母开头，只能含小写字母、数字及连字符');
            const fields: Record<string, unknown> = {
              action: edit.action,
              revision: edit.endpoint?.revision ?? '',
              version: edit.version,
              keyId: edit.keyId,
            };
            if (edit.action === 'stage') {
              const [kind, value] = target.split('/');
              Object.assign(fields, {
                [kind]: value,
                version: form.get('version'),
                note: form.get('note'),
                workerKey: form.get('workerKey') ?? '',
              });
            }
            if (edit.action === 'worker-key') fields.workerKey = form.get('workerKey');
            if (edit.action === 'access')
              Object.assign(fields, {
                maxConcurrent: Number(form.get('max')),
                departments: form.getAll('items').map(Number),
              });
            if (edit.action === 'key-create')
              Object.assign(fields, { label: form.get('label'), expiresInDays: Number(form.get('days')) });
            const result = await api<{ apiKey?: string }>('endpoints/' + endpoint, 'POST', fields);
            setEdit(undefined);
            setName(endpoint);
            if (result.apiKey) setSecret(result.apiKey);
            else toast.success('已更新 ' + endpoint);
            await refresh();
          }}
        >
          {edit.endpoint && <p className={muted}>Endpoint · {edit.endpoint.name}</p>}
          {edit.action === 'stage' &&
            (target ? (
              <>
                {!edit.endpoint && (
                  <label className="block">
                    Endpoint 名称
                    <Input name="name" maxLength={48} required placeholder="例如 support" />
                  </label>
                )}
                <label className="block">
                  版本号
                  <Input name="version" maxLength={64} required placeholder="例如 v1.0.0" />
                </label>
                <label className="block">
                  部署目标
                  <NativeSelect
                    className="w-full rounded-md border bg-background p-2"
                    value={target}
                    onChange={(event) => setDest(event.target.value)}
                  >
                    {targets.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className="block">
                  发布说明
                  <Input name="note" maxLength={500} placeholder="可选，请勿填写凭据" />
                </label>
                <p className={muted}>新版本先保存为候选，手动发布并通过健康检查后才会接收流量。</p>
              </>
            ) : (
              <p>请先为 Worker 开启 API 发布，或在部署配置里登记远程 Agent 或托管镜像。</p>
            ))}
          {(edit.action === 'worker-key' || (edit.action === 'stage' && target.startsWith('worker/'))) && (
            <label key={target} className="block">
              Worker API 调用密钥
              <Input name="workerKey" type="password" autoComplete="off" required />
            </label>
          )}
          {edit.action === 'access' && (
            <>
              <label className="block">
                每个 Controller 实例并发上限
                <Input
                  type="number"
                  name="max"
                  required
                  min={1}
                  max={256}
                  defaultValue={edit.endpoint?.maxConcurrent}
                />
              </label>
              <p>允许直接调用的主部门</p>
              <Checks
                values={departments.map((d) => [d.id, d.path])}
                selected={edit.endpoint?.departments ?? []}
              />
              <p className={muted}>不含下级部门。留空时仅管理员和持有调用密钥的系统可访问。</p>
            </>
          )}
          {edit.action === 'key-create' && (
            <>
              <label className="block">
                用途
                <Input name="label" required maxLength={100} />
              </label>
              <label className="block">
                有效天数
                <Input type="number" name="days" required min={1} max={365} defaultValue={30} />
              </label>
            </>
          )}
          {edit.action === 'key-revoke' && (
            <p>将立即停用密钥 {edit.endpoint?.keys?.find((k) => k.id === edit.keyId)?.label}。</p>
          )}
          {edit.action === 'disable' && <p>下线后停止接收新请求。已签发密钥仍然保留。</p>}
          {(edit.action === 'publish' || edit.action === 'rollback') && (
            <p>健康检查通过后，所有新请求将切换至 {edit.version ?? edit.endpoint?.previous}。</p>
          )}
        </Form>
      )}
      {secret && (
        <Secret value={secret} close={() => setSecret('')} tip="仅显示一次，请保存到调用方的密钥管理系统。" />
      )}
    </Page>
  );
}
