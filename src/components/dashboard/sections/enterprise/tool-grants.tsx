'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { NativeSelect } from '@/components/ui/native-select';
import {
  api,
  Checks,
  Form,
  Grid,
  muted,
  Page,
  panel,
  type Resources,
  row,
  useData,
  useRefresh,
} from './shared';

type Policy = { server: string; worker: string; tools: string[]; revision: string };
export default function ToolGrants() {
  const resources = useData<Resources>('resources');
  const policies = useData<Policy[]>('mcp');
  const refresh = useRefresh();
  const [edit, setEdit] = useState<{ server: string; worker: string; remove?: boolean }>();
  const servers = Object.keys(resources.data?.targets ?? {}).filter(
    (s) => resources.data?.targets[s] === 'mcp',
  );
  const workers = resources.data?.workers ?? [];
  const sharedWorkerPermission = new Map(
    workers.filter((w) => w.shared).map((w) => [w.name, w.permission ?? ''] as const),
  );
  const discovery = useData<string[]>(
    'mcp/' + encodeURIComponent(edit?.server ?? '') + '/tools',
    !!edit?.server && !edit.remove,
  );
  const policy = policies.data?.find((p) => p.worker === edit?.worker && p.server === edit?.server);
  return (
    <Page
      queries={[resources, policies]}
      actions={
        <Button
          disabled={!policies.data || !resources.data}
          onClick={() => setEdit({ server: servers[0], worker: workers[0]?.name })}
        >
          新建授权
        </Button>
      }
    >
      {policies.data && (
        <div className={panel}>
          <Grid
            headers={['MCP 服务', 'Agent', '允许的工具', '操作']}
            empty="尚未授权任何工具"
            rows={policies.data.map((p) => [
              p.server,
              <span key="agent">
                {p.worker}
                {sharedWorkerPermission.has(p.worker) && (
                  <Badge variant="secondary" className="ml-1">
                    团队共享
                  </Badge>
                )}
              </span>,
              p.tools?.join('、') || '已撤销',
              <div key="actions" className={row}>
                <Button size="sm" variant="outline" onClick={() => setEdit(p)}>
                  调整
                </Button>
                {!!p.tools?.length && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => setEdit({ ...p, remove: true })}
                  >
                    撤销
                  </Button>
                )}
              </div>,
            ])}
          />
        </div>
      )}
      {edit && (
        <Form
          title={edit.remove ? '撤销授权' : 'MCP 工具授权'}
          close={() => setEdit(undefined)}
          danger={edit.remove}
          submit={edit.remove ? '确认撤销' : '保存授权'}
          disabled={
            !edit.remove &&
            (!edit.worker || !discovery.data?.length || discovery.isFetching || !!discovery.error)
          }
          save={async (form) => {
            const tools = edit.remove ? [] : form.getAll('items').map(String);
            if (!edit.remove && !tools.length) throw new Error('请至少选择一个工具');
            await api(
              'mcp/' + encodeURIComponent(edit.server) + '/' + encodeURIComponent(edit.worker),
              'PUT',
              { revision: policy?.revision ?? '', tools },
            );
            setEdit(undefined);
            toast.success('工具授权已更新');
            await refresh();
          }}
        >
          {edit.remove ? (
            <p>
              撤销 {edit.worker} 对 {edit.server} 的全部工具访问权限。
            </p>
          ) : !servers.length || !workers.length ? (
            <p>请先登记 MCP 服务并创建 Worker。</p>
          ) : (
            <>
              <label className="block">
                MCP 服务
                <NativeSelect
                  className="w-full rounded-md border bg-background p-2"
                  value={edit.server}
                  onChange={(e) => setEdit({ ...edit, server: e.target.value })}
                >
                  {servers.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </NativeSelect>
              </label>
              <label className="block">
                Agent
                <NativeSelect
                  className="w-full rounded-md border bg-background p-2"
                  value={edit.worker}
                  onChange={(e) => setEdit({ ...edit, worker: e.target.value })}
                >
                  {workers.map((w) => (
                    <option key={w.name} value={w.name}>
                      {w.name}
                      {w.shared ? `（团队共享${w.permission ? ' · ' + w.permission : ''}）` : ''}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <p>允许调用的工具</p>
              {discovery.error ? (
                <p role="alert">{discovery.error.message}</p>
              ) : discovery.data ? (
                <Checks
                  key={edit.server + '/' + edit.worker}
                  values={discovery.data.map((n) => [n, n])}
                  selected={policy?.tools ?? []}
                />
              ) : (
                <p>正在读取工具…</p>
              )}
              <p className={muted}>
                保存后该 Agent 仅可调用所选 MCP 工具；未授权的工具调用会在执行链路被拒绝。
              </p>
            </>
          )}
        </Form>
      )}
    </Page>
  );
}
