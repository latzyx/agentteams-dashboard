'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, date, Form, Grid, muted, Page, panel, useData, useRefresh } from './shared';

type CustomImage = {
  name: string;
  image: string;
  digest?: string;
  endpoint?: string;
  status: string;
  createdAt: string;
};

const statusLabel: Record<string, string> = {
  ready: '就绪',
  active: '运行中',
  running: '运行中',
  pending: '启动中',
  error: '异常',
  failed: '异常',
  stopped: '已停止',
};

export default function ImageAgents() {
  const list = useData<CustomImage[]>('images');
  const refresh = useRefresh();
  const [create, setCreate] = useState(false);
  const [remove, setRemove] = useState<CustomImage>();
  return (
    <Page
      queries={[list]}
      actions={
        <Button disabled={!list.data} onClick={() => setCreate(true)}>
          <Plus />
          托管自定义镜像
        </Button>
      }
    >
      <p className={muted}>
        实验能力：仅登记自定义镜像元数据并作为 Endpoint 部署目标，不会构建镜像或创建/运行容器；平台暂不负责 HTTPS 入口、健康检查、访问凭据或副本弹性。建议使用 sha256 摘要固定镜像。
      </p>
      {list.data && (
        <div className={panel}>
          <Grid
            headers={['名称', '镜像', '镜像摘要', 'Endpoint', '状态', '创建时间', '操作']}
            empty="尚未托管自定义镜像 Agent"
            rows={list.data.map((agent) => [
              agent.name,
              <span key="image" className="break-all">
                {agent.image}
              </span>,
              <code key="digest" className="break-all">
                {agent.digest || '—'}
              </code>,
              agent.endpoint || '—',
              <Badge key="status" variant="outline">
                {statusLabel[agent.status] ?? agent.status ?? '未知'}
              </Badge>,
              agent.createdAt ? date(agent.createdAt) : '—',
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
          wide
          title="托管自定义镜像 Agent"
          close={() => setCreate(false)}
          submit="保存"
          save={async (form) => {
            const payload = {
              name: String(form.get('name')).trim(),
              image: String(form.get('image')).trim(),
              digest: String(form.get('digest') ?? '').trim() || undefined,
              endpoint: String(form.get('endpoint') ?? '').trim() || undefined,
            };
            if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(payload.name))
              throw new Error('名称需以小写字母或数字开头，只能含小写字母、数字及连字符');
            if (!payload.image || payload.image.length > 512)
              throw new Error('镜像地址不能为空且不超过 512 个字符');
            if (payload.endpoint && !isHttpUrl(payload.endpoint))
              throw new Error('Endpoint 需为有效的 http(s) 地址');
            await api('images', 'POST', payload);
            setCreate(false);
            toast.success('自定义镜像已托管');
            await refresh();
          }}
        >
          <label className="block">
            名称
            <Input name="name" maxLength={48} required placeholder="例如 support-v1" />
          </label>
          <label className="block">
            镜像地址
            <Input
              name="image"
              required
              placeholder="registry.example.org/support@sha256:…"
            />
          </label>
          <label className="block">
            镜像摘要（可选）
            <Input name="digest" placeholder="sha256:…，留空时从镜像地址提取" />
          </label>
          <label className="block">
            Endpoint（可选）
            <Input name="endpoint" placeholder="https://support.example.org" />
          </label>
          <p className={muted}>
            镜像需监听 8443 提供 HTTPS，提供 GET /health 与 POST /v1/chat/completions，并校验 Bearer
            令牌。平台会为每个名称生成独立凭据与证书。
          </p>
        </Form>
      )}
      {remove && (
        <Form
          title="移除自定义镜像 Agent"
          danger
          close={() => setRemove(undefined)}
          submit="确认移除"
          save={async () => {
            await api('images/' + encodeURIComponent(remove.name), 'DELETE');
            setRemove(undefined);
            toast.success('自定义镜像 Agent 已移除');
            await refresh();
          }}
        >
          <p>移除后将停止并清理 {remove.name} 的托管工作负载，已发布版本引用该目标时会调用失败。</p>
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
