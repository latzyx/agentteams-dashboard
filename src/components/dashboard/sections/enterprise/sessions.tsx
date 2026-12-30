'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { api, date, Form, Grid, muted, Page, panel, useData, useRefresh } from './shared';

type Session = {
  id: string;
  kind: string;
  displayName: string;
  userId: string;
  issued: string;
  expires: string;
};
export default function Sessions() {
  const list = useData<Session[]>('sessions');
  const [selected, setSelected] = useState<Session>();
  const refresh = useRefresh();
  return (
    <Page queries={[list]}>
      {list.data && (
        <div className={panel}>
          <Grid
            headers={['成员', '会话类型', '登录时间', '到期时间', '操作']}
            empty="暂无有效会话"
            rows={list.data.map((s) => [
              <>
                {s.displayName}
                <div className={muted}>{s.userId}</div>
              </>,
              s.kind === 'browser' ? '企业微信网页登录' : 'API 令牌',
              date(s.issued),
              date(s.expires),
              <Button variant="outline" size="sm" onClick={() => setSelected(s)}>
                强制退出
              </Button>,
            ])}
          />
        </div>
      )}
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
    </Page>
  );
}
