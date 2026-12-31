'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  api,
  date,
  errorText,
  Form,
  Grid,
  muted,
  Page,
  panel,
  row,
  useData,
  useRefresh,
} from './shared';

type Session = {
  id: string;
  kind: string;
  displayName: string;
  userId: string;
  issued: string;
  expires: string;
};
type AutoscalePolicy = {
  enabled: boolean;
  minWorkers: number;
  maxWorkers: number;
  targetConcurrency: number;
  scaleIntervalSeconds: number;
};
type AutoscaleStatus = {
  policy: AutoscalePolicy;
  activeSessions: number;
  activeRequests?: number;
  workers: number;
  desiredWorkers: number;
};

export default function Sessions() {
  const list = useData<Session[]>('sessions');
  const autoscale = useData<AutoscaleStatus>('autoscale');
  const refresh = useRefresh();
  const [selected, setSelected] = useState<Session>();
  const [edit, setEdit] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const status = autoscale.data;
  const policy = status?.policy;
  const evaluate = async () => {
    setEvaluating(true);
    try {
      const result = await api<AutoscaleStatus>('autoscale/evaluate', 'POST');
      toast.success(
        `评估完成：活跃 Session ${result.activeSessions}，建议 Worker 副本 ${result.desiredWorkers}`,
      );
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setEvaluating(false);
    }
  };
  return (
    <Page queries={[list, autoscale]}>
      <Tabs defaultValue="sessions">
        <TabsList>
          <TabsTrigger value="sessions">登录会话</TabsTrigger>
          <TabsTrigger value="autoscale">自动弹性</TabsTrigger>
        </TabsList>
        <TabsContent value="sessions" className="space-y-4">
          {list.data && (
            <div className={panel}>
              <Grid
                headers={['成员', '会话类型', '登录时间', '到期时间', '操作']}
                empty="暂无有效会话"
                rows={list.data.map((s) => [
                  <span key="member">
                    {s.displayName}
                    <span className={muted + ' block'}>{s.userId}</span>
                  </span>,
                  s.kind === 'browser' ? '企业微信网页登录' : 'API 令牌',
                  date(s.issued),
                  date(s.expires),
                  <Button key="revoke" variant="outline" size="sm" onClick={() => setSelected(s)}>
                    强制退出
                  </Button>,
                ])}
              />
            </div>
          )}
        </TabsContent>
        <TabsContent value="autoscale" className="space-y-4">
          {status && policy && (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className={panel + ' p-4'}>
                  <div className={muted}>弹性状态</div>
                  <Badge variant="outline" className="mt-1">
                    {policy.enabled ? '已启用' : '未启用'}
                  </Badge>
                </div>
                <div className={panel + ' p-4'}>
                  <div className={muted}>活跃 Session</div>
                  <div className="mt-1 text-lg font-semibold">{status.activeSessions}</div>
                </div>
                <div className={panel + ' p-4'}>
                  <div className={muted}>Worker（当前 / 建议）</div>
                  <div className="mt-1 text-lg font-semibold">
                    {status.workers} / {status.desiredWorkers}
                  </div>
                </div>
                <div className={panel + ' p-4'}>
                  <div className={muted}>策略副本范围</div>
                  <div className="mt-1 text-lg font-semibold">
                    {policy.minWorkers} – {policy.maxWorkers}
                  </div>
                </div>
              </div>
              <section className={panel + ' p-4 space-y-3'}>
                <div className={row + ' justify-between'}>
                  <h3 className="font-medium">Session 自动弹性策略</h3>
                  <div className={row}>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={evaluating}
                      onClick={evaluate}
                    >
                      立即评估
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setEdit(true)}>
                      调整策略
                    </Button>
                  </div>
                </div>
                <Grid
                  headers={['最小 Worker 数', '最大 Worker 数', '目标并发', '扩缩容间隔']}
                  rows={[
                    [
                      policy.minWorkers,
                      policy.maxWorkers,
                      policy.targetConcurrency,
                      policy.scaleIntervalSeconds + ' 秒',
                    ],
                  ]}
                />
                <p className={muted}>
                  实验能力：仅根据活跃 Session 与在途请求计算建议副本数，不会实际创建、唤醒或休眠 Worker（当前为观察用途）。
                </p>
              </section>
            </>
          )}
        </TabsContent>
      </Tabs>
      {selected && (
        <Form
          title="强制退出"
          danger
          submit="确认退出"
          close={() => setSelected(undefined)}
          save={async () => {
            await api('sessions/' + selected.id, 'DELETE');
            setSelected(undefined);
            await refresh();
          }}
        >
          <p>
            确认结束 {selected.displayName}（{selected.userId}）的这次会话？
            {selected.kind === 'browser' && '该会话签发的 API 令牌也会失效。'}
          </p>
        </Form>
      )}
      {edit && policy && (
        <Form
          title="调整弹性策略"
          close={() => setEdit(false)}
          save={async (form) => {
            const next: AutoscalePolicy = {
              enabled: form.get('enabled') === 'on',
              minWorkers: Number(form.get('minWorkers')),
              maxWorkers: Number(form.get('maxWorkers')),
              targetConcurrency: Number(form.get('targetConcurrency')),
              scaleIntervalSeconds: Number(form.get('scaleIntervalSeconds')),
            };
            if (next.minWorkers < 0 || next.maxWorkers < 1 || next.maxWorkers < next.minWorkers)
              throw new Error('需满足 0 ≤ 最小 Worker 数 ≤ 最大 Worker 数，且最大 Worker 数至少为 1');
            if (next.maxWorkers > 128) throw new Error('最大 Worker 数不超过 128');
            if (next.targetConcurrency < 1) throw new Error('目标并发至少为 1');
            if (next.scaleIntervalSeconds < 1) throw new Error('扩缩容间隔必须大于 0 秒');
            await api('autoscale', 'PUT', next);
            setEdit(false);
            toast.success('弹性策略已更新');
            await refresh();
          }}
        >
          <label className={row}>
            <input type="checkbox" name="enabled" defaultChecked={policy.enabled} />
            启用自动弹性
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              最小 Worker 数
              <Input
                type="number"
                name="minWorkers"
                required
                min={0}
                max={128}
                defaultValue={policy.minWorkers}
              />
            </label>
            <label className="block">
              最大 Worker 数
              <Input
                type="number"
                name="maxWorkers"
                required
                min={1}
                max={128}
                defaultValue={policy.maxWorkers}
              />
            </label>
          </div>
          <label className="block">
            目标并发（每个 Worker）
            <Input
              type="number"
              name="targetConcurrency"
              required
              min={1}
              max={1000}
              defaultValue={policy.targetConcurrency}
            />
          </label>
          <label className="block">
            扩缩容检查间隔（秒）
            <Input
              type="number"
              name="scaleIntervalSeconds"
              required
              min={1}
              max={3600}
              defaultValue={policy.scaleIntervalSeconds}
            />
          </label>
          <p className={muted}>保存后新的策略立即生效。</p>
        </Form>
      )}
    </Page>
  );
}
