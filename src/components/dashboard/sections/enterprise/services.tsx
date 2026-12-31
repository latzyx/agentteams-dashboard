'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { api, date, type Endpoint, endpointURL, Form, Grid, Page, panel, Secret, useData } from './shared';

type Message = { role: 'user' | 'assistant'; content: string };
export default function Services() {
  const list = useData<Endpoint[]>('endpoints');
  const sessionUser = useAgentTeamsStore((s) => s.sessionUser);
  const sessionMode = useAgentTeamsStore((s) => s.sessionMode);
  const userLevel = useAgentTeamsStore((s) => s.userLevel);
  // Backend contract: any authenticated caller can mint a temporary API
  // token. Show the button for WeCom member sessions and admin-level
  // sessions (mirrors the enterprise surface's navigation gating).
  const canIssueToken = Boolean(sessionUser) && (sessionMode === 'wecom' || userLevel >= 3);
  const [service, setService] = useState<Endpoint>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState('');
  const [token, setToken] = useState<{ token: string; expires: string }>();
  const [issue, setIssue] = useState(false);
  return (
    <Page
      queries={[list]}
      actions={canIssueToken && <Button onClick={() => setIssue(true)}>获取临时 API 令牌</Button>}
    >
      {list.data && (
        <div className={panel}>
          <Grid
            headers={['服务名称', '生产版本', '调用地址', '操作']}
            empty="暂时没有可用服务，请联系管理员确认主部门和访问权限。"
            rows={list.data
              .filter((e) => e.enabled)
              .map((e) => [
                e.name,
                e.active,
                <code key="url" className="break-all">{endpointURL(e.name)}</code>,
                <Button
                  key="chat"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setMessages([]);
                    setPrompt('');
                    setService(e);
                  }}
                >
                  发起对话
                </Button>,
              ])}
          />
        </div>
      )}
      {issue && (
        <Form
          title="临时 API 令牌"
          close={() => setIssue(false)}
          submit="签发"
          save={async () => {
            const result = await api<{ token: string; expires: string }>('session/token', 'POST');
            setToken(result);
            setIssue(false);
          }}
        >
          <p>令牌使用你的账号权限，有效期最长 30 分钟。退出登录后立即失效。</p>
        </Form>
      )}
      {token && (
        <Secret
          value={token.token}
          close={() => setToken(undefined)}
          tip={'有效期至 ' + date(token.expires) + '。请勿发送给他人。'}
        />
      )}
      {service && (
        <Form
          wide
          title={service.name + ' · ' + service.active}
          close={() => setService(undefined)}
          submit="发送"
          save={async () => {
            if (!prompt.trim()) throw new Error('请输入问题');
            const history: Message[] = [...messages.slice(-62), { role: 'user', content: prompt.trim() }];
            const result = await api<{ choices?: { message?: { content?: string } }[] }>(
              'endpoints/' + encodeURIComponent(service.name) + '/v1/chat/completions',
              'POST',
              { model: service.name, messages: history },
            );
            const text = result.choices?.[0]?.message?.content;
            if (typeof text !== 'string') throw new Error('服务未返回文本');
            setMessages([...history, { role: 'assistant', content: text }]);
            setPrompt('');
          }}
        >
          <div aria-live="polite" className="space-y-3">
            {messages.map((m, i) => (
              <div key={i} className="rounded-md bg-muted p-3 break-words whitespace-pre-wrap">
                <b>{m.role === 'user' ? '你' : service.name}</b>
                <p>{m.content}</p>
              </div>
            ))}
          </div>
          <Textarea
            aria-label="发送给 Agent"
            required
            maxLength={20000}
            value={prompt}
            placeholder="输入问题…"
            onChange={(e) => setPrompt(e.target.value)}
          />
        </Form>
      )}
    </Page>
  );
}
