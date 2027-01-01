'use client';
import { useState } from 'react';
import { Copy, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { api, date, errorText, Form, Grid, muted, Page, panel, row, useData, useRefresh } from './shared';
import { ApiError } from '@/lib/api-error';

type ImOptions = {
  enabled: boolean;
  mock: boolean;
  platforms: string[];
  callbackBase?: string;
};

type RouteTarget = { kind: string; name: string; room?: string; human?: string };
type Route = {
  name: string;
  match: {
    default?: boolean;
    senderIds?: string[];
    chatIds?: string[];
    prefixes?: string[];
  };
  target: RouteTarget;
};
type Whitelist = { senderIds?: string[]; chatIds?: string[] };

type Channel = {
  id: string;
  platform: string;
  name?: string;
  enabled: boolean;
  options?: Record<string, string>;
  credentialFields?: string[];
  credentialsSet?: Record<string, boolean>;
  routes?: Route[];
  whitelist?: Whitelist;
  rateLimitPerMinute?: number;
  callbackPath: string;
  createdAt?: string;
  updatedAt?: string;
};

type HealthStatus = {
  ok: boolean;
  platform: string;
  configured: boolean;
  enabled: boolean;
  message?: string;
  checkedAt?: string;
};

type CredField = {
  key: string;
  label: string;
  required?: boolean;
  type?: 'text' | 'password' | 'url';
  placeholder?: string;
  hint?: string;
};
type OptionField = {
  key: string;
  label: string;
  placeholder?: string;
  choices?: { value: string; label: string }[];
};
type PlatformMeta = {
  key: string;
  label: string;
  description: string;
  creds: CredField[];
  options: OptionField[];
  sendKinds: { value: string; label: string }[];
};

const PLATFORMS: Record<string, PlatformMeta> = {
  wecom: {
    key: 'wecom',
    label: '企业微信',
    description: '自建应用回调接收消息；支持应用消息、群聊或群机器人 Webhook 发送。',
    creds: [
      { key: 'corpId', label: '企业 ID（CorpID）', required: true },
      { key: 'token', label: '回调 Token', required: true },
      {
        key: 'encodingAesKey',
        label: 'EncodingAESKey',
        required: true,
        placeholder: '43 位字符',
        hint: '43 位 EncodingAESKey，用于回调验签与消息解密。',
      },
      { key: 'agentId', label: '应用 AgentId', placeholder: '数字，例如 1000002' },
      { key: 'secret', label: '应用 Secret', type: 'password' },
      {
        key: 'webhookUrl',
        label: '群机器人 Webhook 地址',
        type: 'url',
        placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…',
        hint: '配置 agentId+secret 或 webhookUrl 至少一种发送路径。',
      },
    ],
    options: [
      { key: 'apiBase', label: 'API 地址', placeholder: 'https://qyapi.weixin.qq.com' },
      {
        key: 'sendMode',
        label: '发送模式',
        choices: [
          { value: '', label: '默认（应用 / 群聊 API）' },
          { value: 'webhook', label: '群机器人 Webhook' },
        ],
      },
    ],
    sendKinds: [
      { value: '', label: '默认' },
      { value: 'chat', label: '群聊（chat）' },
      { value: 'robot', label: '群机器人（robot）' },
    ],
  },
  dingtalk: {
    key: 'dingtalk',
    label: '钉钉',
    description: 'Outgoing 机器人回调接收消息，加签自定义机器人 Webhook 发送；不支持 Stream 模式。',
    creds: [
      { key: 'secret', label: '机器人加签密钥（Secret）', required: true, type: 'password' },
      {
        key: 'webhookUrl',
        label: '机器人 Webhook 地址',
        required: true,
        type: 'url',
        placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=…',
      },
    ],
    options: [],
    sendKinds: [{ value: '', label: '默认' }],
  },
  feishu: {
    key: 'feishu',
    label: '飞书 / Lark',
    description: '事件订阅回调（im.message.receive_v1）接收文本消息，开放平台接口发送回复。',
    creds: [
      { key: 'appId', label: 'App ID', required: true },
      { key: 'appSecret', label: 'App Secret', required: true, type: 'password' },
      { key: 'verificationToken', label: 'Verification Token', required: true, type: 'password' },
      {
        key: 'encryptKey',
        label: 'Encrypt Key',
        type: 'password',
        hint: '可选；配置后启用 X-Lark-Signature 校验与加密事件解密。',
      },
    ],
    options: [
      {
        key: 'apiBase',
        label: 'API 地址',
        placeholder: 'https://open.feishu.cn（Lark 国际版用 https://open.larksuite.com）',
      },
    ],
    sendKinds: [
      { value: '', label: '默认（chat_id）' },
      { value: 'chat_id', label: 'chat_id' },
      { value: 'open_id', label: 'open_id' },
      { value: 'user_id', label: 'user_id' },
      { value: 'union_id', label: 'union_id' },
    ],
  },
  wechat_official: {
    key: 'wechat_official',
    label: '微信公众号',
    description: '公众号消息回调（明文或安全模式），客服消息接口发送；个人微信无官方 API，不支持。',
    creds: [
      { key: 'appId', label: 'AppID', required: true },
      { key: 'appSecret', label: 'AppSecret', required: true, type: 'password' },
      { key: 'token', label: '回调 Token', required: true },
      {
        key: 'encodingAesKey',
        label: 'EncodingAESKey',
        type: 'password',
        hint: '安全模式必填（43 位）；仅明文模式可留空。客服回复受 48 小时交互窗口限制。',
      },
    ],
    options: [{ key: 'apiBase', label: 'API 地址', placeholder: 'https://api.weixin.qq.com' }],
    sendKinds: [{ value: '', label: '默认' }],
  },
  mock: {
    key: 'mock',
    label: '本地 Mock',
    description: '本地开发/测试通道，不访问网络；仅在显式开启 AGENTTEAMS_IM_MOCK=1 时可用。',
    creds: [
      {
        key: 'token',
        label: 'Mock 回调 Token',
        type: 'password',
        hint: '可选；配置后回调需携带 ?token= 或 X-Mock-Token。',
      },
    ],
    options: [],
    sendKinds: [
      { value: '', label: '默认' },
      { value: 'chat', label: '群聊（chat）' },
      { value: 'user', label: '用户（user）' },
    ],
  },
};

function platformMeta(key: string): PlatformMeta {
  return (
    PLATFORMS[key] ?? {
      key,
      label: key,
      description: '当前平台未内置表单元数据，凭据与选项请按后端适配器要求填写。',
      creds: [],
      options: [],
      sendKinds: [{ value: '', label: '默认' }],
    }
  );
}

type RouteDraft = {
  name: string;
  defaultRoute: boolean;
  senderIds: string;
  chatIds: string;
  prefixes: string;
  targetKind: string;
  targetName: string;
  human: string;
};

type EditState = {
  mode: 'create' | 'edit';
  id: string;
  platform: string;
  name: string;
  enabled: boolean;
  credentials: Record<string, string>;
  clearCredentials: Record<string, boolean>;
  options: Record<string, string>;
  routes: RouteDraft[];
  whitelistSenders: string;
  whitelistChats: string;
  rateLimit: string;
};

const CHANNEL_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function parseList(value: string): string[] {
  return [...new Set(value.split(/[,，\n]/).map((v) => v.trim()).filter(Boolean))];
}

function joinList(value?: string[]): string {
  return (value ?? []).join(', ');
}

function routeDraft(route?: Route): RouteDraft {
  const leaderDM = route?.target.kind === 'team' && route.target.room === 'leader-dm';
  return {
    name: route?.name ?? '',
    defaultRoute: route?.match.default === true,
    senderIds: joinList(route?.match.senderIds),
    chatIds: joinList(route?.match.chatIds),
    prefixes: joinList(route?.match.prefixes),
    targetKind: leaderDM ? 'leader-dm' : route?.target.kind ?? 'team',
    targetName: route?.target.name ?? '',
    human: route?.target.human ?? '',
  };
}

function emptyDraft(platform: string): EditState {
  return {
    mode: 'create',
    id: '',
    platform,
    name: '',
    enabled: false,
    credentials: {},
    clearCredentials: {},
    options: {},
    routes: [],
    whitelistSenders: '',
    whitelistChats: '',
    rateLimit: '60',
  };
}

function draftFromChannel(channel: Channel): EditState {
  return {
    mode: 'edit',
    id: channel.id,
    platform: channel.platform,
    name: channel.name ?? '',
    enabled: channel.enabled,
    credentials: {},
    clearCredentials: {},
    options: { ...(channel.options ?? {}) },
    routes: (channel.routes ?? []).map(routeDraft),
    whitelistSenders: joinList(channel.whitelist?.senderIds),
    whitelistChats: joinList(channel.whitelist?.chatIds),
    rateLimit: String(channel.rateLimitPerMinute ?? 60),
  };
}

function callbackURL(base: string, path: string): string {
  return base.replace(/\/+$/, '') + path;
}

function enabledInput(channel: Channel, enabled: boolean) {
  return {
    platform: channel.platform,
    name: channel.name ?? '',
    enabled,
    options: channel.options ?? {},
    routes: channel.routes ?? [],
    whitelist: channel.whitelist ?? { senderIds: [], chatIds: [] },
    rateLimitPerMinute: channel.rateLimitPerMinute ?? 60,
  };
}

function HealthCell({ id }: { id: string }) {
  const health = useData<HealthStatus>('im/channels/' + encodeURIComponent(id) + '/health');
  if (health.isLoading) return <span className={muted}>检查中…</span>;
  if (health.error) {
    return (
      <Badge variant="outline" title={health.error.message}>
        检查失败
      </Badge>
    );
  }
  const status = health.data;
  if (!status) return null;
  return (
    <span title={status.message}>
      <Badge variant={status.ok ? 'default' : 'outline'}>{status.ok ? '正常' : '异常'}</Badge>
      {status.message && <span className={muted + ' block max-w-xs whitespace-normal'}>{status.message}</span>}
    </span>
  );
}

function CredentialFields({
  draft,
  channel,
  meta,
  update,
}: {
  draft: EditState;
  channel?: Channel;
  meta: PlatformMeta;
  update: (_patch: Partial<EditState>) => void;
}) {
  if (!meta.creds.length) return null;
  return (
    <fieldset className="space-y-3">
      <legend className="font-medium">凭据</legend>
      <p className={muted}>
        凭据只写入不回显；已配置字段显示为已配置，留空保持不变。更新时省略字段保留原值，清空勾选后提交空字符串。
      </p>
      {meta.creds.map((field) => {
        const configured = channel?.credentialsSet?.[field.key] === true;
        const clearing = draft.clearCredentials[field.key] === true;
        const inputId = 'im-cred-' + field.key;
        return (
          <div key={field.key} className="space-y-1">
            <label htmlFor={inputId} className="block font-medium">
              {field.label}
              {field.required ? ' *' : ''}
              {configured && <span className={muted + ' ml-2'}>已配置</span>}
            </label>
            <Input
              id={inputId}
              type={field.type === 'url' ? 'text' : 'password'}
              autoComplete="off"
              value={draft.credentials[field.key] ?? ''}
              placeholder={configured ? '已配置，留空保持不变' : field.placeholder ?? '请输入'}
              disabled={clearing}
              onChange={(e) =>
                update({ credentials: { ...draft.credentials, [field.key]: e.target.value } })
              }
            />
            {configured && (
              <label className={row + ' text-xs text-muted-foreground'}>
                <input
                  type="checkbox"
                  aria-label={field.label + ' 清除已配置值'}
                  checked={clearing}
                  onChange={(e) =>
                    update({
                      clearCredentials: { ...draft.clearCredentials, [field.key]: e.target.checked },
                    })
                  }
                />
                清除已配置值（保存后生效）
              </label>
            )}
            {field.hint && <p className={muted}>{field.hint}</p>}
          </div>
        );
      })}
    </fieldset>
  );
}

export default function IM() {
  const optionsQuery = useData<ImOptions>('im/options');
  const enabled = optionsQuery.data?.enabled === true;
  const list = useData<{ channels: Channel[] }>('im/channels', enabled);
  const refresh = useRefresh();
  const [edit, setEdit] = useState<EditState>();
  const [remove, setRemove] = useState<Channel>();
  const [sendChannel, setSendChannel] = useState<Channel>();
  const [checking, setChecking] = useState<string>();
  const [toggling, setToggling] = useState<string>();
  const [send, setSend] = useState({ targetId: '', kind: '', text: '', replyTo: '' });

  const options = optionsQuery.data;
  const channels = list.data?.channels ?? [];
  const callbackBase =
    options?.callbackBase?.replace(/\/+$/, '') ||
    (typeof window === 'undefined' ? '' : window.location.origin);
  const availablePlatforms = (options?.platforms ?? []).map(platformMeta);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('回调地址已复制');
    } catch {
      toast.error('复制失败，请手动复制');
    }
  };

  const checkHealth = async (channel: Channel) => {
    setChecking(channel.id);
    try {
      const result = await api<HealthStatus>(
        'im/channels/' + encodeURIComponent(channel.id) + '/health',
      );
      if (result.ok) toast.success(result.message || '通道配置有效');
      else toast.warning(result.message || '通道健康检查未通过');
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setChecking(undefined);
    }
  };

  const toggle = async (channel: Channel) => {
    setToggling(channel.id);
    try {
      await api(
        'im/channels/' + encodeURIComponent(channel.id),
        'PUT',
        enabledInput(channel, !channel.enabled),
      );
      toast.success(channel.enabled ? '通道已停用' : '通道已启用');
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setToggling(undefined);
    }
  };

  const openCreate = () => {
    const first = availablePlatforms[0]?.key ?? '';
    if (!first) {
      toast.error('当前没有可用平台');
      return;
    }
    setEdit(emptyDraft(first));
  };

  const updateEdit = (patch: Partial<EditState>) => setEdit((prev) => (prev ? { ...prev, ...patch } : prev));

  const saveChannel = async (draft: EditState) => {
    const id = draft.mode === 'create' ? draft.id.trim() : draft.id;
    if (!CHANNEL_ID.test(id)) {
      throw new Error('通道 ID 只能包含小写字母、数字、下划线和连字符，且以字母或数字开头，最长 64 位');
    }
    const meta = platformMeta(draft.platform);
    if (!availablePlatforms.some((p) => p.key === draft.platform)) {
      throw new Error('请选择可用的 IM 平台');
    }
    const existing = draft.mode === 'edit' ? channels.find((c) => c.id === draft.id) : undefined;
    if (draft.mode === 'edit' && existing && existing.platform !== draft.platform) {
      throw new Error('已存在的通道不能修改平台类型');
    }

    const credentials: Record<string, string> = {};
    for (const field of meta.creds) {
      const configured = existing?.credentialsSet?.[field.key] === true;
      const value = (draft.credentials[field.key] ?? '').trim();
      if (draft.clearCredentials[field.key] && configured) {
        credentials[field.key] = '';
        continue;
      }
      if (value) {
        credentials[field.key] = value;
        continue;
      }
      if (field.required && !configured) {
        throw new Error('请填写' + field.label);
      }
    }
    if (draft.platform === 'wecom') {
      const hasValue = (key: string) =>
        !draft.clearCredentials[key] &&
        (Boolean((draft.credentials[key] ?? '').trim()) || existing?.credentialsSet?.[key] === true);
      const hasApp = hasValue('agentId') && hasValue('secret');
      const hasWebhook = hasValue('webhookUrl');
      if (!hasApp && !hasWebhook) {
        throw new Error('企业微信通道需要配置 agentId 与 secret，或填写 webhookUrl');
      }
    }

    const optionValues: Record<string, string> = {};
    for (const field of meta.options) {
      const value = (draft.options[field.key] ?? '').trim();
      if (value) optionValues[field.key] = value;
    }

    const routes: Route[] = [];
    const seen = new Set<string>();
    for (const [index, item] of draft.routes.entries()) {
      const name = item.name.trim();
      if (!name) throw new Error(`第 ${index + 1} 条路由缺少名称`);
      if (seen.has(name)) throw new Error(`路由名称重复：${name}`);
      seen.add(name);
      const targetName = item.targetName.trim();
      if (!targetName) throw new Error(`路由 ${name} 缺少目标名称`);
      if (item.targetKind === 'room' && !targetName.startsWith('!')) {
        throw new Error(`路由 ${name} 的 room 目标必须是 Matrix 房间 ID（以 ! 开头）`);
      }
      const target: RouteTarget =
        item.targetKind === 'leader-dm'
          ? { kind: 'team', name: targetName, room: 'leader-dm' }
          : { kind: item.targetKind, name: targetName };
      const human = item.human.trim();
      if (human) target.human = human;
      const match: Route['match'] = {};
      if (item.defaultRoute) match.default = true;
      const senderIds = parseList(item.senderIds);
      const chatIds = parseList(item.chatIds);
      const prefixes = parseList(item.prefixes);
      if (senderIds.length) match.senderIds = senderIds;
      if (chatIds.length) match.chatIds = chatIds;
      if (prefixes.length) match.prefixes = prefixes;
      routes.push({ name, match, target });
    }

    const rateLimit = Number(draft.rateLimit);
    if (!Number.isInteger(rateLimit) || rateLimit < 0 || rateLimit > 10000) {
      throw new Error('限流必须是 0 到 10000 之间的整数（0 表示不限流）');
    }

    const body: Record<string, unknown> = {
      platform: draft.platform,
      name: draft.name.trim(),
      enabled: draft.enabled,
      options: optionValues,
      routes,
      whitelist: {
        senderIds: parseList(draft.whitelistSenders),
        chatIds: parseList(draft.whitelistChats),
      },
      rateLimitPerMinute: rateLimit,
    };
    if (Object.keys(credentials).length) body.credentials = credentials;

    await api('im/channels/' + encodeURIComponent(id), 'PUT', body);
    setEdit(undefined);
    toast.success(draft.mode === 'create' ? '通道已创建' : '通道已保存');
    await refresh();
  };

  const sendMessage = async () => {
    const targetId = send.targetId.trim();
    const text = send.text.trim();
    if (!targetId) throw new Error('请填写目标 ID');
    if (!text) throw new Error('请填写消息内容');
    const result = await api<{ ok: boolean; messageId?: string }>('im/messages', 'POST', {
      channelId: sendChannel?.id,
      target: { id: targetId, ...(send.kind ? { kind: send.kind } : {}) },
      text,
      ...(send.replyTo.trim() ? { replyTo: send.replyTo.trim() } : {}),
    });
    setSendChannel(undefined);
    toast.success(result.messageId ? `测试消息已发送（${result.messageId}）` : '测试消息已发送');
  };

  const optionsUnavailable =
    optionsQuery.error instanceof ApiError &&
    (optionsQuery.error.status === 404 || optionsQuery.error.status === 405);

  if (optionsUnavailable || (optionsQuery.data && !optionsQuery.data.enabled)) {
    return (
      <Page queries={[]}>
        <div className={panel + ' space-y-2 p-4'}>
          <h2 className="font-semibold">IM 接入功能未启用</h2>
          <p>
            当前 Controller 未开启 IM 通道集成。请在部署配置中设置{' '}
            <code>AGENTTEAMS_IM_ENABLED=1</code> 并重启 Controller 后刷新本页。
          </p>
          <p className={muted}>
            支持企业微信、钉钉、飞书、微信公众号与显式 mock 平台；个人微信无官方 API，不在支持范围。仅支持文本消息。
          </p>
        </div>
      </Page>
    );
  }

  const editMeta = edit ? platformMeta(edit.platform) : undefined;
  const editChannel = edit ? channels.find((c) => c.id === edit.id) : undefined;
  const editCallback =
    edit && CHANNEL_ID.test(edit.id)
      ? callbackURL(callbackBase, '/api/v1/im/webhook/' + edit.id)
      : undefined;

  return (
    <Page
      queries={[optionsQuery, list]}
      actions={
        enabled && (
          <Button onClick={openCreate}>
            <Plus />
            新增通道
          </Button>
        )
      }
    >
      {options && (
        <div className="space-y-1">
          <p className={muted}>
            将企业 IM 平台的文本消息接入现有 Matrix 房间，并把 Agent 回复转发回原 IM 会话。凭据只写入不回显；
            健康检查仅校验本地配置，不会探测厂商 API 连通性。
          </p>
          {options.mock && (
            <p className="text-sm text-destructive">
              已开启 mock 平台（<code>AGENTTEAMS_IM_MOCK=1</code>），仅用于本地开发与测试，请勿在生产环境启用。
            </p>
          )}
        </div>
      )}
      {enabled && (
        <div className={panel}>
          <Grid
            headers={['通道', '平台', '启用状态', '健康状态', '回调地址', '操作']}
            empty="尚未配置 IM 通道"
            rows={channels.map((channel) => {
              const meta = platformMeta(channel.platform);
              const url = callbackURL(callbackBase, channel.callbackPath);
              return [
                <span key="id">
                  <span className="font-medium">{channel.name || channel.id}</span>
                  <code className={muted + ' block'}>{channel.id}</code>
                </span>,
                <span key="platform">
                  {meta.label}
                  <code className={muted + ' block'}>{channel.platform}</code>
                </span>,
                <Badge key="enabled" variant={channel.enabled ? 'default' : 'outline'}>
                  {channel.enabled ? '已启用' : '已停用'}
                </Badge>,
                <HealthCell key="health" id={channel.id} />,
                <span key="callback" className="flex items-start gap-2">
                  <code className="break-all text-xs">{url}</code>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={'复制 ' + channel.id + ' 回调地址'}
                    onClick={() => copy(url)}
                  >
                    <Copy />
                  </Button>
                </span>,
                <div key="actions" className={row}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={checking === channel.id}
                    onClick={() => checkHealth(channel)}
                  >
                    <RefreshCw className={checking === channel.id ? 'animate-spin' : ''} />
                    健康检查
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSend({ targetId: '', kind: '', text: '', replyTo: '' });
                      setSendChannel(channel);
                    }}
                  >
                    <Send />
                    测试发送
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setEdit(draftFromChannel(channel))}>
                    编辑
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={toggling === channel.id}
                    onClick={() => toggle(channel)}
                  >
                    {channel.enabled ? '停用' : '启用'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => setRemove(channel)}
                  >
                    <Trash2 />
                    删除
                  </Button>
                </div>,
              ];
            })}
          />
        </div>
      )}
      {channels.length > 0 && (
        <p className={muted}>
          最近更新时间：{date(channels[0].updatedAt ?? channels[0].createdAt)}。回调地址需能由对应 IM 平台访问到
          Controller 的 <code>/api/v1/im/webhook/&lt;id&gt;</code>（或配置 <code>AGENTTEAMS_IM_CALLBACK_BASE</code>
          ）。
        </p>
      )}

      {edit && editMeta && (
        <Form
          key={edit.mode + ':' + edit.id}
          wide
          title={edit.mode === 'create' ? '新增 IM 通道' : '编辑 IM 通道 · ' + edit.id}
          close={() => setEdit(undefined)}
          submit="保存"
          save={async () => saveChannel(edit)}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              通道 ID *
              <Input
                aria-label="通道 ID"
                required
                value={edit.id}
                disabled={edit.mode === 'edit'}
                placeholder="例如 wecom-support"
                onChange={(e) => updateEdit({ id: e.target.value })}
              />
            </label>
            <label className="block">
              平台 *
              <NativeSelect
                aria-label="平台"
                className="w-full rounded-md border bg-background p-2"
                value={edit.platform}
                disabled={edit.mode === 'edit'}
                onChange={(e) => updateEdit({ platform: e.target.value, credentials: {}, clearCredentials: {} })}
              >
                {availablePlatforms.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}（{p.key}）
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="block">
              显示名称
              <Input
                aria-label="显示名称"
                maxLength={100}
                value={edit.name}
                placeholder="例如 企业微信客服"
                onChange={(e) => updateEdit({ name: e.target.value })}
              />
            </label>
            <label className={row + ' sm:col-span-2'}>
              <input
                type="checkbox"
                aria-label="启用通道"
                checked={edit.enabled}
                onChange={(e) => updateEdit({ enabled: e.target.checked })}
              />
              启用通道（启用后才会接收回调和发送消息）
            </label>
          </div>
          <p className={muted}>{editMeta.description}</p>
          {editCallback && (
            <div className="space-y-1">
              <div className="font-medium">回调地址</div>
              <div className="flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all rounded-md border p-2 text-xs">{editCallback}</code>
                <Button type="button" size="sm" variant="outline" onClick={() => copy(editCallback)}>
                  <Copy />
                  复制
                </Button>
              </div>
              <p className={muted}>在对应 IM 平台后台填写该回调地址（需可达 Controller）。</p>
            </div>
          )}

          <CredentialFields draft={edit} channel={editChannel} meta={editMeta} update={updateEdit} />

          {editMeta.options.length > 0 && (
            <fieldset className="space-y-3">
              <legend className="font-medium">平台选项</legend>
              {editMeta.options.map((field) => {
                const inputId = 'im-option-' + field.key;
                return (
                  <label key={field.key} htmlFor={inputId} className="block">
                    {field.label}
                    {field.choices ? (
                      <NativeSelect
                        id={inputId}
                        className="mt-1 w-full rounded-md border bg-background p-2"
                        value={edit.options[field.key] ?? ''}
                        onChange={(e) =>
                          updateEdit({ options: { ...edit.options, [field.key]: e.target.value } })
                        }
                      >
                        {field.choices.map((choice) => (
                          <option key={choice.value} value={choice.value}>
                            {choice.label}
                          </option>
                        ))}
                      </NativeSelect>
                    ) : (
                      <Input
                        id={inputId}
                        className="mt-1"
                        value={edit.options[field.key] ?? ''}
                        placeholder={field.placeholder ?? ''}
                        onChange={(e) =>
                          updateEdit({ options: { ...edit.options, [field.key]: e.target.value } })
                        }
                      />
                    )}
                  </label>
                );
              })}
            </fieldset>
          )}

          <fieldset className="space-y-3">
            <legend className="font-medium">路由规则</legend>
            <p className={muted}>
              按顺序匹配，首条命中生效；条件全为空或勾选默认时为兜底路由。目标类型支持 room、team、leader-dm（team
              的 Leader 私聊房间）与 worker。
            </p>
            {edit.routes.map((route, index) => (
              <div key={index} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">路由 {index + 1}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => updateEdit({ routes: edit.routes.filter((_, i) => i !== index) })}
                  >
                    移除路由
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    路由名称 *
                    <Input
                      aria-label={`路由 ${index + 1} 名称`}
                      value={route.name}
                      placeholder="例如 vip 或 default"
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, name: e.target.value };
                        updateEdit({ routes });
                      }}
                    />
                  </label>
                  <label className="block">
                    目标类型 *
                    <NativeSelect
                      aria-label={`路由 ${index + 1} 目标类型`}
                      className="mt-1 w-full rounded-md border bg-background p-2"
                      value={route.targetKind}
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, targetKind: e.target.value };
                        updateEdit({ routes });
                      }}
                    >
                      <option value="team">team（团队房间）</option>
                      <option value="leader-dm">leader-dm（团队 Leader 私聊）</option>
                      <option value="worker">worker（Agent 房间）</option>
                      <option value="room">room（Matrix 房间 ID）</option>
                    </NativeSelect>
                  </label>
                  <label className="block">
                    目标名称 *
                    <Input
                      aria-label={`路由 ${index + 1} 目标名称`}
                      value={route.targetName}
                      placeholder={route.targetKind === 'room' ? '!roomid:server' : '团队或 Agent 名称'}
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, targetName: e.target.value };
                        updateEdit({ routes });
                      }}
                    />
                  </label>
                  <label className="block">
                    注入身份 Human（可选）
                    <Input
                      aria-label={`路由 ${index + 1} Human`}
                      value={route.human}
                      placeholder="留空按 senderId 自动匹配 Human"
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, human: e.target.value };
                        updateEdit({ routes });
                      }}
                    />
                  </label>
                  <label className="block">
                    匹配 senderIds（逗号分隔）
                    <Input
                      aria-label={`路由 ${index + 1} senderIds`}
                      value={route.senderIds}
                      placeholder="zhangsan, lisi"
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, senderIds: e.target.value };
                        updateEdit({ routes });
                      }}
                    />
                  </label>
                  <label className="block">
                    匹配 chatIds（逗号分隔）
                    <Input
                      aria-label={`路由 ${index + 1} chatIds`}
                      value={route.chatIds}
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, chatIds: e.target.value };
                        updateEdit({ routes });
                      }}
                    />
                  </label>
                  <label className="block">
                    文本前缀（逗号分隔，不区分大小写）
                    <Input
                      aria-label={`路由 ${index + 1} prefixes`}
                      value={route.prefixes}
                      placeholder="help, faq"
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, prefixes: e.target.value };
                        updateEdit({ routes });
                      }}
                    />
                  </label>
                  <label className={row + ' items-center pt-5'}>
                    <input
                      type="checkbox"
                      aria-label={`路由 ${index + 1} 默认路由`}
                      checked={route.defaultRoute}
                      onChange={(e) => {
                        const routes = [...edit.routes];
                        routes[index] = { ...route, defaultRoute: e.target.checked };
                        updateEdit({ routes });
                      }}
                    />
                    默认兜底路由
                  </label>
                </div>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => updateEdit({ routes: [...edit.routes, routeDraft()] })}
            >
              <Plus />
              添加路由
            </Button>
          </fieldset>

          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="font-medium">白名单与限流</legend>
            <label className="block">
              发送者白名单 senderIds（逗号分隔，留空不限制）
              <Input
                aria-label="发送者白名单"
                value={edit.whitelistSenders}
                onChange={(e) => updateEdit({ whitelistSenders: e.target.value })}
              />
            </label>
            <label className="block">
              会话白名单 chatIds（逗号分隔，留空不限制）
              <Input
                aria-label="会话白名单"
                value={edit.whitelistChats}
                onChange={(e) => updateEdit({ whitelistChats: e.target.value })}
              />
            </label>
            <label className="block">
              每分钟入站限流（0 表示不限流）
              <Input
                aria-label="每分钟入站限流"
                type="number"
                min={0}
                max={10000}
                step={1}
                value={edit.rateLimit}
                onChange={(e) => updateEdit({ rateLimit: e.target.value })}
              />
            </label>
          </fieldset>
        </Form>
      )}

      {sendChannel && (
        <Form
          key={'send:' + sendChannel.id}
          title={'测试发送 · ' + (sendChannel.name || sendChannel.id)}
          close={() => setSendChannel(undefined)}
          submit="发送测试消息"
          save={sendMessage}
        >
          <p className={muted}>
            通过 <code>POST /api/v1/im/messages</code> 向该通道目标发送一条文本消息，不依赖房间绑定。通道需处于启用状态。
          </p>
          <label className="block">
            目标类型
            <NativeSelect
              aria-label="目标类型"
              className="mt-1 w-full rounded-md border bg-background p-2"
              value={send.kind}
              onChange={(e) => setSend({ ...send, kind: e.target.value })}
            >
              {platformMeta(sendChannel.platform).sendKinds.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="block">
            目标 ID *
            <Input
              aria-label="目标 ID"
              required
              value={send.targetId}
              placeholder="会话 ID / 用户 ID / 群聊 ID"
              onChange={(e) => setSend({ ...send, targetId: e.target.value })}
            />
          </label>
          <label className="block">
            消息内容 *
            <Textarea
              aria-label="消息内容"
              required
              maxLength={4000}
              value={send.text}
              placeholder="输入要发送的测试文本…"
              onChange={(e) => setSend({ ...send, text: e.target.value })}
            />
          </label>
          <label className="block">
            回复消息 ID（可选）
            <Input
              aria-label="回复消息 ID"
              value={send.replyTo}
              onChange={(e) => setSend({ ...send, replyTo: e.target.value })}
            />
          </label>
        </Form>
      )}

      {remove && (
        <Form
          title="确认删除通道"
          danger
          submit="确认删除"
          close={() => setRemove(undefined)}
          save={async () => {
            await api('im/channels/' + encodeURIComponent(remove.id), 'DELETE');
            setRemove(undefined);
            toast.success('通道已删除');
            await refresh();
          }}
        >
          <p>
            将删除通道 <b>{remove.name || remove.id}</b>（<code>{remove.id}</code>）并清除其已保存的凭据，操作不可恢复。
          </p>
        </Form>
      )}
    </Page>
  );
}
