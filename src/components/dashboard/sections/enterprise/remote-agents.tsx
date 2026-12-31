'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { api, date, Form, Grid, muted, Page, panel, useData, useRefresh } from './shared';

type RemoteAgent = {
  name: string;
  runtime: string;
  endpoint: string;
  token?: string;
  vpcId?: string;
  keepRuntime: boolean;
  status: string;
  registeredAt: string;
};
type CloudInfo = { vpcs: { id: string; name: string }[] };

const statusLabel: Record<string, string> = {
  registered: '已纳管',
  active: '已纳管',
  connected: '已连接',
  healthy: '健康',
  pending: '待检测',
  error: '异常',
};

export default function RemoteAgents() {
  const list = useData<RemoteAgent[]>('remote-agents');
  const cloud = useData<CloudInfo>('cloud');
  const refresh = useRefresh();
  const [create, setCreate] = useState(false);
  const [remove, setRemove] = useState<RemoteAgent>();
  const vpcs = cloud.data?.vpcs ?? [];
  return (
    <Page
      queries={[list, cloud]}
      actions={
        <Button disabled={!list.data} onClick={() => setCreate(true)}>
          <Plus />
          纳管远程 Agent
        </Button>
      }
    >
      <p className={muted}>
        远程纳管保留 Agent 原有运行环境与部署方式，登记端点、运行环境与访问凭据，并将其作为 Endpoint 部署目标供平台调用。
      </p>
      {list.data && (
        <div className={panel}>
          <Grid
            headers={['名称', '运行环境', '端点地址', 'VPC', '状态', '纳管时间', '操作']}
            empty="尚未纳管远程 Agent"
            rows={list.data.map((agent) => [
              agent.name,
              <span key="runtime">
                {agent.runtime}
                {agent.keepRuntime && (
                  <span className={muted + ' block'}>
                    <Badge variant="secondary">保留原运行环境</Badge>
                  </span>
                )}
              </span>,
              <span key="endpoint" className="break-all">
                {agent.endpoint}
              </span>,
              vpcs.find((v) => v.id === agent.vpcId)?.name ?? agent.vpcId ?? '—',
              <Badge key="status" variant="outline">
                {statusLabel[agent.status] ?? agent.status ?? '未知'}
              </Badge>,
              agent.registeredAt ? date(agent.registeredAt) : '—',
              <Button
                key="remove"
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={() => setRemove(agent)}
              >
                移除
              </Button>,
            ])}
          />
        </div>
      )}
      {create && (
        <Form
          title="纳管远程 Agent"
          close={() => setCreate(false)}
          submit="保存"
          save={async (form) => {
            const payload = {
              name: String(form.get('name')).trim(),
              runtime: String(form.get('runtime')).trim(),
              endpoint: String(form.get('endpoint')).trim(),
              token: String(form.get('token') ?? '').trim(),
              vpcId: String(form.get('vpcId') ?? ''),
            };
            if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(payload.name))
              throw new Error('名称需以小写字母或数字开头，只能含小写字母、数字及连字符');
            if (!isHttpUrl(payload.endpoint)) throw new Error('端点地址需为有效的 http(s) 地址');
            await api('remote-agents', 'POST', payload);
            setCreate(false);
            toast.success('远程 Agent 已纳管');
            await refresh();
          }}
        >
          <label className="block">
            名称
            <Input name="name" maxLength={48} required placeholder="例如 help-v1" />
          </label>
          <label className="block">
            运行环境
            <Input
              name="runtime"
              maxLength={64}
              defaultValue="external"
              placeholder="例如 openclaw / codex / dify"
            />
          </label>
          <label className="block">
            端点地址
            <Input
              name="endpoint"
              type="url"
              required
              placeholder="https://help.example.org/v1/chat/completions"
            />
          </label>
          <label className="block">
            Bearer 令牌
            <Input name="token" type="password" autoComplete="off" placeholder="可选" />
          </label>
          <label className="block">
            接入 VPC（可选）
            <NativeSelect
              name="vpcId"
              className="w-full rounded-md border bg-background p-2"
              defaultValue=""
            >
              <option value="">不接入 VPC</option>
              {vpcs.map((vpc) => (
                <option key={vpc.id} value={vpc.id}>
                  {vpc.name}（{vpc.id}）
                </option>
              ))}
            </NativeSelect>
          </label>
          <p className={muted}>
            纳管后保留原运行环境（不迁移、不重启上游 Agent），凭据仅用于平台调用且不会在页面中回显。
          </p>
        </Form>
      )}
      {remove && (
        <Form
          title="移除远程 Agent"
          danger
          close={() => setRemove(undefined)}
          submit="确认移除"
          save={async () => {
            await api('remote-agents/' + encodeURIComponent(remove.name), 'DELETE');
            setRemove(undefined);
            toast.success('远程 Agent 已移除');
            await refresh();
          }}
        >
          <p>移除后，引用 {remove.name} 的 Endpoint 版本将无法调用，需要重新创建版本。</p>
        </Form>
      )}
    </Page>
  );
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !!url.host;
  } catch {
    return false;
  }
}
