'use client';
import { useState } from 'react';
import { Cloud, Plus, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, date, errorText, Form, Grid, muted, Page, panel, row, useData, useRefresh } from './shared';

type Vpc = {
  id: string;
  name: string;
  cidr: string;
  region: string;
  provider: string;
  status: string;
  createdAt: string;
};
type CloudInfo = {
  provider: string;
  region: string;
  hosting: string;
  vpcs: Vpc[];
};

const statusLabel: Record<string, string> = {
  connected: '已连接',
  pending: '连接中',
  disconnected: '未连接',
  error: '连接异常',
};
const providerLabel: Record<string, string> = {
  mock: '本地 Mock',
  aliyun: '阿里云',
  aws: 'AWS',
  tencent: '腾讯云',
  k8s: 'Kubernetes',
};

export default function Hosting() {
  const cloud = useData<CloudInfo>('cloud');
  const refresh = useRefresh();
  const [create, setCreate] = useState(false);
  const [remove, setRemove] = useState<Vpc>();
  const [checking, setChecking] = useState<string>();
  const data = cloud.data;
  const list = data?.vpcs ?? [];
  const check = async (vpc: Vpc) => {
    setChecking(vpc.id);
    try {
      const result = await api<{ status?: string; latencyMs?: number }>(
        'cloud/vpcs/' + encodeURIComponent(vpc.id) + '/connectivity',
      );
      toast.success(
        `连通性检测完成：${statusLabel[result.status ?? ''] ?? result.status ?? '未知'}${
          result.latencyMs != null ? '，延迟 ' + result.latencyMs + ' ms' : ''
        }`,
      );
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setChecking(undefined);
    }
  };
  return (
    <Page
      queries={[cloud]}
      actions={
        <Button disabled={!data} onClick={() => setCreate(true)}>
          <Plus />
          接入 VPC
        </Button>
      }
    >
      {data && (
        <p className={muted}>
          {data.provider === 'mock'
            ? '当前使用本地 Mock 适配层，云托管与 VPC 连通性为模拟结果，可在部署配置中切换为真实云厂商适配器。'
            : '已连接云厂商适配层，VPC 连通性由对应适配器检测。'}
        </p>
      )}
      {data && (
        <section className={panel + ' p-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4'}>
          <div>
            <div className={muted}>云托管适配器</div>
            <div className={row + ' mt-1 font-medium'}>
              <Cloud className="size-4 text-muted-foreground" />
              {providerLabel[data.provider] ?? data.provider}
            </div>
          </div>
          <div>
            <div className={muted}>区域</div>
            <div className="mt-1 font-medium">{data.region || '—'}</div>
          </div>
          <div>
            <div className={muted}>托管模式</div>
            <div className="mt-1 font-medium">{data.hosting || '—'}</div>
          </div>
          <div>
            <div className={muted}>已接入 VPC</div>
            <div className="mt-1 text-lg font-semibold">{list.length}</div>
          </div>
        </section>
      )}
      <div className={panel}>
        <Grid
          headers={['名称', '区域', 'CIDR', '云厂商', '状态', '接入时间', '操作']}
          empty="尚未接入 VPC"
          rows={list.map((vpc) => [
            <span key="name">
              {vpc.name}
              <span className={muted}>{vpc.id}</span>
            </span>,
            vpc.region,
            vpc.cidr,
            providerLabel[vpc.provider] ?? vpc.provider,
            <Badge key="status" variant="outline">
              {statusLabel[vpc.status] ?? vpc.status}
            </Badge>,
            vpc.createdAt ? date(vpc.createdAt) : '—',
            <div key="actions" className={row}>
              <Button
                size="sm"
                variant="outline"
                disabled={checking === vpc.id}
                onClick={() => check(vpc)}
              >
                <RefreshCw className={checking === vpc.id ? 'animate-spin' : ''} />
                检测
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={() => setRemove(vpc)}
              >
                移除
              </Button>
            </div>,
          ])}
        />
      </div>
      {create && (
        <Form
          title="接入 VPC"
          close={() => setCreate(false)}
          submit="保存"
          save={async (form) => {
            const payload = {
              name: String(form.get('name')).trim(),
              region: String(form.get('region')).trim(),
              cidr: String(form.get('cidr')).trim(),
            };
            if (!payload.name) throw new Error('请填写名称');
            if (payload.name.length > 64) throw new Error('名称不超过 64 个字符');
            if (!payload.region) payload.region = 'local';
            if (!payload.cidr) payload.cidr = '10.0.0.0/8';
            await api('cloud/vpcs', 'POST', payload);
            setCreate(false);
            toast.success('VPC 已接入');
            await refresh();
          }}
        >
          <label className="block">
            名称
            <Input name="name" maxLength={64} required placeholder="例如 prod-hangzhou" />
          </label>
          <label className="block">
            区域
            <Input name="region" maxLength={64} defaultValue={data?.region ?? 'local'} />
          </label>
          <label className="block">
            CIDR
            <Input name="cidr" maxLength={32} defaultValue="10.0.0.0/8" placeholder="例如 10.0.0.0/16" />
          </label>
          <p className={muted}>
            通过当前云适配器接入 VPC 并检测连通性，可在部署配置中切换云厂商适配器。当前适配器为{' '}
            {data?.provider ?? 'mock'}。
          </p>
        </Form>
      )}
      {remove && (
        <Form
          title="移除 VPC"
          danger
          close={() => setRemove(undefined)}
          submit="确认移除"
          save={async () => {
            await api('cloud/vpcs/' + encodeURIComponent(remove.id), 'DELETE');
            setRemove(undefined);
            toast.success('VPC 已移除');
            await refresh();
          }}
        >
          <p>确认移除 VPC「{remove.name}」？引用该 VPC 的远程纳管目标将无法访问。</p>
        </Form>
      )}
    </Page>
  );
}
