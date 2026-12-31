'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import {
  api,
  date,
  type Endpoint,
  endpointURL,
  Form,
  Grid,
  muted,
  Page,
  panel,
  Secret,
  useData,
  useRefresh,
} from './shared';

type Edit =
  | { kind: 'create'; endpoint?: string }
  | { kind: 'revoke'; endpoint: Endpoint; keyId: string };

export default function InboundAuth() {
  const list = useData<Endpoint[]>('endpoints');
  const refresh = useRefresh();
  const [edit, setEdit] = useState<Edit>();
  const [secret, setSecret] = useState('');
  const endpoints = list.data ?? [];
  const keys = endpoints.flatMap((endpoint) =>
    (endpoint.keys ?? []).map((key) => ({ endpoint, key })),
  );
  return (
    <Page
      queries={[list]}
      actions={
        <Button disabled={!endpoints.length} onClick={() => setEdit({ kind: 'create' })}>
          <Plus />
          签发调用密钥
        </Button>
      }
    >
      <p className={muted}>
        入站调用需在请求头携带 Endpoint 调用密钥（<code>atep_</code>）；登录用户也可在「我的服务」签发短期令牌（
        <code>ates_</code>）。MCP 工具级授权请在「MCP 工具授权」中按 Agent 配置。
      </p>
      {list.data && (
        <div className={panel}>
          <Grid
            headers={['Endpoint', '用途', '密钥编号', '到期时间', '状态', '操作']}
            empty="尚无调用密钥。先创建并发布 Endpoint，再为其签发入站调用密钥。"
            rows={keys.map(({ endpoint, key }) => [
              <span key="endpoint">
                {endpoint.name}
                <span className="block break-all text-xs text-muted-foreground">
                  {endpointURL(endpoint.name)}
                </span>
              </span>,
              key.label,
              <code key="id">{key.id}</code>,
              date(key.expires),
              <Badge key="status" variant="outline">
                {endpoint.enabled ? '在线' : '已下线'}
              </Badge>,
              <Button
                key="revoke"
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={() => setEdit({ kind: 'revoke', endpoint, keyId: key.id })}
              >
                吊销
              </Button>,
            ])}
          />
        </div>
      )}
      {endpoints.length > 0 && !keys.length && (
        <p className={muted}>当前 Endpoint：{endpoints.map((e) => e.name).join('、')}</p>
      )}
      {edit?.kind === 'create' && (
        <Form
          title="签发入站调用密钥"
          close={() => setEdit(undefined)}
          submit="签发"
          save={async (form) => {
            const name = edit.endpoint ?? String(form.get('endpoint'));
            const endpoint = endpoints.find((e) => e.name === name);
            if (!endpoint) throw new Error('请选择 Endpoint');
            const result = await api<{ apiKey?: string }>(
              'endpoints/' + encodeURIComponent(name),
              'POST',
              {
                action: 'key-create',
                revision: endpoint.revision ?? '',
                label: String(form.get('label')).trim(),
                expiresInDays: Number(form.get('days')),
              },
            );
            if (!result.apiKey) throw new Error('未返回密钥，请刷新后重试');
            setEdit(undefined);
            setSecret(result.apiKey);
            await refresh();
          }}
        >
          <label className="block">
            Endpoint
            <NativeSelect
              name="endpoint"
              required
              className="w-full rounded-md border bg-background p-2"
              defaultValue={edit.endpoint}
              disabled={!!edit.endpoint}
            >
              {endpoints.map((e) => (
                <option key={e.name} value={e.name}>
                  {e.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="block">
            用途
            <Input name="label" required maxLength={100} placeholder="例如 工单系统生产调用" />
          </label>
          <label className="block">
            有效天数
            <Input type="number" name="days" required min={1} max={365} defaultValue={30} />
          </label>
          <p className={muted}>密钥只适用于所选 Endpoint，签发后仅显示一次。</p>
        </Form>
      )}
      {edit?.kind === 'revoke' && (
        <Form
          title="确认吊销密钥"
          danger
          submit="确认吊销"
          close={() => setEdit(undefined)}
          save={async () => {
            await api('endpoints/' + encodeURIComponent(edit.endpoint.name), 'POST', {
              action: 'key-revoke',
              revision: edit.endpoint.revision ?? '',
              keyId: edit.keyId,
            });
            setEdit(undefined);
            toast.success('密钥已吊销');
            await refresh();
          }}
        >
          <p>
            将立即停用 {edit.endpoint.name} 的密钥{' '}
            {edit.endpoint.keys?.find((k) => k.id === edit.keyId)?.label ?? edit.keyId}。
          </p>
        </Form>
      )}
      {secret && (
        <Secret
          value={secret}
          close={() => setSecret('')}
          tip="请立即保存到调用方的密钥管理系统，关闭后无法再次查看。"
        />
      )}
    </Page>
  );
}
