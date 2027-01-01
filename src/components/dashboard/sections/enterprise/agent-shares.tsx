'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Pencil, Plus, Share2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import {
  AGENT_SHARE_KINDS,
  AGENT_SHARE_PERMISSIONS,
  agentKindLabel,
  agentShareKey,
  createAgentShare,
  deleteAgentShare,
  isValidShareName,
  listAgentShares,
  listAgentSharesForAgent,
  listTeamAgents,
  normalizeSharedAgentList,
  sharePermissionLabel,
  updateAgentShare,
  type AgentShare,
  type AgentShareKind,
  type AgentSharePermission,
  type AgentShareUpdateInput,
} from '@/lib/agent-shares-api';
import {
  date,
  errorText,
  Form,
  Grid,
  muted,
  Page,
  panel,
  row,
  spread,
  useData,
  useRefresh,
  type Resources,
} from './shared';

type Me = {
  name: string;
  permissionLevel: number;
  accessibleTeams?: string[];
  accessibleWorkers?: string[];
};

type AgentChoice = {
  agentKind: AgentShareKind;
  agentName: string;
  shared: boolean;
  permission?: string;
};

type CreateDraft = {
  agentKind: AgentShareKind;
  agentName: string;
  permission: AgentSharePermission;
  teams: string[];
};

function ShareActions({
  share,
  admin,
  onEdit,
  onRemove,
}: {
  share: AgentShare;
  admin: boolean;
  onEdit: (_share: AgentShare) => void;
  onRemove: (_share: AgentShare) => void;
}) {
  if (!admin) return <span className={muted}>只读</span>;
  return (
    <div className={row}>
      <Button size="sm" variant="outline" onClick={() => onEdit(share)}>
        <Pencil />
        修改权限
      </Button>
      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => onRemove(share)}>
        <Trash2 />
        取消共享
      </Button>
    </div>
  );
}

function PermissionControl({
  value,
  onChange,
}: {
  value: AgentSharePermission;
  onChange: (_next: AgentSharePermission) => void;
}) {
  return (
    <NativeSelect
      aria-label="共享权限"
      className="w-full rounded-md border bg-background p-2"
      value={value}
      onChange={(event) => onChange(event.target.value as AgentSharePermission)}
    >
      {AGENT_SHARE_PERMISSIONS.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
    </NativeSelect>
  );
}

function EditShareDialog({
  share,
  onClose,
  onSaved,
}: {
  share: AgentShare;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [permission, setPermission] = useState<AgentSharePermission>(share.permission);
  return (
    <Form
      title={`修改共享权限 · ${share.agentName} → ${share.team}`}
      close={onClose}
      submit="保存权限"
      save={async () => {
        const payload: AgentShareUpdateInput = { permission, revision: share.revision };
        await updateAgentShare(share.agentKind, share.agentName, share.team, payload);
        toast.success('共享权限已更新，变更已写入操作审计');
        await onSaved();
      }}
    >
      <p>
        调整 <b>{agentKindLabel(share.agentKind)} · {share.agentName}</b> 对团队 <b>{share.team}</b>{' '}
        的共享权限。当前 revision：<code>{share.revision || '—'}</code>
      </p>
      <label className="block">
        权限
        <PermissionControl value={permission} onChange={setPermission} />
      </label>
      <p className={muted}>
        <b>read</b>：团队仅可看见该智能体并读取其 MCP 策略，不可调用；<b>use</b>：可见并可调用 Endpoint 与 MCP 工具代理。
        保存时携带 revision 做乐观锁校验，若返回 409 冲突会提示刷新后重试。
      </p>
    </Form>
  );
}

function RemoveShareDialog({
  share,
  onClose,
  onRemoved,
}: {
  share: AgentShare;
  onClose: () => void;
  onRemoved: () => Promise<void>;
}) {
  return (
    <Form
      title="取消共享"
      close={onClose}
      danger
      submit="确认取消共享"
      save={async () => {
        await deleteAgentShare(share.agentKind, share.agentName, share.team, share.revision);
        toast.success('已取消共享，变更已写入操作审计');
        await onRemoved();
      }}
    >
      <p>
        将取消 <b>{agentKindLabel(share.agentKind)} · {share.agentName}</b> 对团队{' '}
        <b>{share.team}</b> 的共享（当前权限 {share.permission}）。
      </p>
      <p className={muted}>
        删除请求会携带 revision（<code>{share.revision || '—'}</code>）并写入操作审计（enterprise_agent_share_delete）；
        若共享已被其他操作修改（409），请刷新后重试。
      </p>
    </Form>
  );
}

export default function AgentShares() {
  const me = useData<Me>('me');
  const resources = useData<Resources>('resources');
  const refresh = useRefresh();
  const userLevel = useAgentTeamsStore((state) => state.userLevel);
  const user = useAgentTeamsStore((state) => state.sessionUser);

  const shares = useQuery({
    queryKey: ['agentteams-enterprise', user, 'agent-shares'],
    queryFn: ({ signal }) => listAgentShares(signal),
    retry: false,
    staleTime: 10_000,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const meLevel = me.data?.permissionLevel ?? (userLevel >= 3 ? 1 : userLevel === 2 ? 2 : 3);
  const admin = meLevel === 1;

  const sharedAgents = useMemo(
    () => normalizeSharedAgentList(resources.data?.sharedAgents ?? []),
    [resources.data?.sharedAgents],
  );

  const workerChoices = useMemo(
    () =>
      (resources.data?.workers ?? []).map((worker) => ({
        agentKind: 'worker' as const,
        agentName: worker.name,
        shared: !!worker.shared,
        permission: worker.permission,
      })),
    [resources.data?.workers],
  );

  const managedChoices = useMemo(() => {
    const names = new Set<string>();
    const targets = resources.data?.deployTargets ?? resources.data?.targets ?? {};
    for (const [name, kind] of Object.entries(targets)) {
      if (kind === 'managed') names.add(name);
    }
    for (const item of sharedAgents) {
      if (item.agentKind === 'managed') names.add(item.agentName);
    }
    return Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map((agentName) => ({
        agentKind: 'managed' as const,
        agentName,
        shared: sharedAgents.some((item) => item.agentKind === 'managed' && item.agentName === agentName),
        permission: sharedAgents.find((item) => item.agentKind === 'managed' && item.agentName === agentName)
          ?.permission,
      }));
  }, [resources.data?.deployTargets, resources.data?.targets, sharedAgents]);

  const agentChoices = useMemo(() => {
    const map = new Map<string, AgentChoice>();
    for (const choice of [...workerChoices, ...managedChoices]) {
      map.set(agentShareKey(choice), choice);
    }
    for (const item of sharedAgents) {
      const key = agentShareKey(item);
      const existing = map.get(key);
      map.set(key, {
        agentKind: item.agentKind,
        agentName: item.agentName,
        shared: existing?.shared ?? true,
        permission: item.permission,
      });
    }
    for (const share of shares.data ?? []) {
      const key = agentShareKey(share);
      if (!map.has(key)) {
        map.set(key, {
          agentKind: share.agentKind,
          agentName: share.agentName,
          shared: false,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => a.agentKind.localeCompare(b.agentKind) || a.agentName.localeCompare(b.agentName),
    );
  }, [workerChoices, managedChoices, sharedAgents, shares.data]);

  const resourceSharedRows = useMemo(() => {
    const map = new Map<string, { agentKind: AgentShareKind; agentName: string; permission: string; teams: string[]; detail: string }>();
    for (const item of sharedAgents) {
      map.set(agentShareKey(item), {
        agentKind: item.agentKind,
        agentName: item.agentName,
        permission: item.permission,
        teams: item.teams,
        detail: 'sharedAgents',
      });
    }
    for (const worker of resources.data?.workers ?? []) {
      if (!worker.shared) continue;
      const key = agentShareKey({ agentKind: 'worker', agentName: worker.name });
      if (!map.has(key)) {
        map.set(key, {
          agentKind: 'worker',
          agentName: worker.name,
          permission: worker.permission ?? '',
          teams: [],
          detail: 'workers.shared',
        });
      }
    }
    return Array.from(map.values());
  }, [sharedAgents, resources.data?.workers]);

  // Agent view: select one agent and load GET /agent-shares/{kind}/{name}.
  const [selectedAgentKey, setSelectedAgentKey] = useState('');
  const activeAgentKey = agentChoices.some((choice) => agentShareKey(choice) === selectedAgentKey)
    ? selectedAgentKey
    : agentChoices[0]
      ? agentShareKey(agentChoices[0])
      : '';
  const activeAgent = agentChoices.find((choice) => agentShareKey(choice) === activeAgentKey);
  const agentShares = useQuery({
    queryKey: ['agentteams-enterprise', user, 'agent-shares', activeAgent?.agentKind, activeAgent?.agentName],
    queryFn: ({ signal }) =>
      listAgentSharesForAgent(activeAgent!.agentKind, activeAgent!.agentName, signal),
    enabled: !!activeAgent,
    retry: false,
    staleTime: 10_000,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
  });

  // Team view: select one team and load GET /teams/{team}/agents.
  const teamChoices = useMemo(() => {
    const names = new Set<string>();
    if (admin) {
      for (const name of resources.data?.teams ?? []) names.add(name);
    } else {
      for (const name of me.data?.accessibleTeams ?? []) names.add(name);
    }
    for (const share of shares.data ?? []) names.add(share.team);
    for (const item of sharedAgents) for (const team of item.teams) names.add(team);
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [admin, resources.data?.teams, me.data?.accessibleTeams, shares.data, sharedAgents]);

  const [selectedTeam, setSelectedTeam] = useState('');
  const activeTeam = teamChoices.includes(selectedTeam) ? selectedTeam : (teamChoices[0] ?? '');
  const teamShares = useQuery({
    queryKey: ['agentteams-enterprise', user, 'team-agents', activeTeam],
    queryFn: ({ signal }) => listTeamAgents(activeTeam, signal),
    enabled: !!activeTeam,
    retry: false,
    staleTime: 10_000,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const [create, setCreate] = useState<CreateDraft>();
  const [editing, setEditing] = useState<AgentShare>();
  const [removing, setRemoving] = useState<AgentShare>();

  const createAgentNames = useMemo(() => {
    if (!create) return [] as string[];
    return create.agentKind === 'worker'
      ? workerChoices.map((choice) => choice.agentName)
      : managedChoices.map((choice) => choice.agentName);
  }, [create, workerChoices, managedChoices]);

  const allTeams = useMemo(() => resources.data?.teams ?? [], [resources.data?.teams]);

  const openCreate = () => {
    const agentKind: AgentShareKind = workerChoices.length ? 'worker' : 'managed';
    const names = agentKind === 'worker' ? workerChoices : managedChoices;
    setCreate({
      agentKind,
      agentName: names[0]?.agentName ?? '',
      permission: 'read',
      teams: [],
    });
  };

  const closeAfterChange = async () => {
    await refresh();
    setEditing(undefined);
    setRemoving(undefined);
  };

  return (
    <Page
      queries={[me, resources, shares]}
      actions={
        admin && (
          <Button onClick={openCreate} disabled={!resources.data}>
            <Plus />
            新增共享
          </Button>
        )
      }
    >
      <section className={panel + ' space-y-2 p-4'} aria-label="企业智能体团队共享说明">
        <div className={spread + ' flex-wrap gap-2'}>
          <h3 className="flex items-center gap-2 font-medium">
            <Share2 className="size-4 text-muted-foreground" />
            企业智能体团队共享
          </h3>
          {admin ? (
            <Badge variant="outline">管理员 · 可新增、修改与取消共享</Badge>
          ) : (
            <Badge variant="outline">只读视图 · 仅管理员可修改共享</Badge>
          )}
        </div>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>
            范围叠加并集：有效可见范围 = 既有范围（accessibleWorkers / accessibleTeams / 团队成员与标签）∪
            分享给所在团队的共享，共享不会削弱既有权限。
          </li>
          <li>
            <b>read</b> 仅可见（出现在资源与 MCP 策略中，不可调用）；<b>use</b> 可见且可调用 Endpoint 与 MCP 工具代理。
          </li>
          <li>
            通过共享智能体产生的用量计入借用团队（多个团队时按字典序取首个），并沿 Endpoint/Worker → 团队 → 组织继承最严额度。
          </li>
          <li>新增、修改权限、取消共享均写入操作审计（enterprise_agent_share_create / update / delete）。</li>
        </ul>
        {!admin && (
          <p className={muted}>
            当前账号不是 L1 管理员，仅展示你所在团队或自有范围内可见的共享（由 Controller 按权限过滤）；后端返回的 403/404
            会如实显示。
          </p>
        )}
      </section>

      <section className={panel + ' space-y-3 p-4'} aria-label="资源中的团队共享">
        <div>
          <h3 className="font-medium">资源中的团队共享</h3>
          <p className={muted}>
            来自 <code>GET /resources</code> 的 <code>shared</code> / <code>permission</code> 字段与{' '}
            <code>sharedAgents</code>，标明「团队共享」来源的智能体。
          </p>
        </div>
        <Grid
          headers={['智能体', '类型', '共享权限', '共享团队', '来源']}
          empty="当前没有通过团队共享可见的智能体"
          rows={resourceSharedRows.map((item) => [
            <span key="agent" className="font-medium">
              {item.agentName}
            </span>,
            agentKindLabel(item.agentKind),
            item.permission ? sharePermissionLabel(item.permission) : '—',
            item.teams.length ? item.teams.join('、') : '—',
            <span key="source" className={row}>
              <Badge variant="secondary">团队共享</Badge>
              <code className={muted + ' text-xs'}>{item.detail}</code>
            </span>,
          ])}
        />
      </section>

      <Tabs defaultValue="agent" className="space-y-3">
        <TabsList>
          <TabsTrigger value="agent">按智能体查看</TabsTrigger>
          <TabsTrigger value="team">按团队查看</TabsTrigger>
        </TabsList>

        <TabsContent value="agent" className="space-y-3">
          <section className={panel + ' space-y-3 p-4'} aria-label="按智能体查看已共享团队">
            <div className={spread + ' flex-wrap gap-2'}>
              <div>
                <h3 className="font-medium">按智能体查看已共享的团队</h3>
                <p className={muted}>
                  选择智能体后调用 <code>GET /agent-shares/{'{kind}'}/{'{name}'}</code> 查看其已共享团队与权限。
                </p>
              </div>
              {agentChoices.length > 0 && (
                <label className={row}>
                  <span className={muted}>智能体</span>
                  <NativeSelect
                    aria-label="选择智能体"
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    value={activeAgentKey}
                    onChange={(event) => setSelectedAgentKey(event.target.value)}
                  >
                    {agentChoices.map((choice) => (
                      <option key={agentShareKey(choice)} value={agentShareKey(choice)}>
                        {agentKindLabel(choice.agentKind)} · {choice.agentName}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              )}
            </div>
            {agentChoices.length === 0 ? (
              <p className={muted}>尚未共享任何智能体</p>
            ) : agentShares.error ? (
              <p role="alert" className="text-destructive">
                {errorText(agentShares.error)}
              </p>
            ) : (
              <Grid
                headers={['团队', '权限', 'Revision', '更新时间', '操作']}
                empty={agentShares.isFetching ? '正在读取共享…' : '该智能体尚未共享给任何团队'}
                rows={(agentShares.data ?? []).map((share) => [
                  share.team,
                  <Badge key="permission" variant={share.permission === 'use' ? 'default' : 'outline'}>
                    {sharePermissionLabel(share.permission)}
                  </Badge>,
                  <code key="revision" className="text-xs">
                    {share.revision || '—'}
                  </code>,
                  date(share.updatedAt),
                  <ShareActions
                    key="actions"
                    share={share}
                    admin={admin}
                    onEdit={setEditing}
                    onRemove={setRemoving}
                  />,
                ])}
              />
            )}
          </section>
        </TabsContent>

        <TabsContent value="team" className="space-y-3">
          <section className={panel + ' space-y-3 p-4'} aria-label="按团队查看共享智能体">
            <div className={spread + ' flex-wrap gap-2'}>
              <div>
                <h3 className="font-medium">按团队查看共享的智能体</h3>
                <p className={muted}>
                  选择团队后调用 <code>GET /teams/{'{team}'}/agents</code> 查看该团队可用的共享智能体；
                  非管理员仅能查询自己所属团队。
                </p>
              </div>
              {teamChoices.length > 0 && (
                <label className={row}>
                  <span className={muted}>团队</span>
                  <NativeSelect
                    aria-label="选择团队"
                    className="h-9 rounded-md border bg-background px-2 text-sm"
                    value={activeTeam}
                    onChange={(event) => setSelectedTeam(event.target.value)}
                  >
                    {teamChoices.map((team) => (
                      <option key={team} value={team}>
                        {team}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              )}
            </div>
            {teamChoices.length === 0 ? (
              <p className={muted}>没有可查看的团队</p>
            ) : teamShares.error ? (
              <p role="alert" className="text-destructive">
                {errorText(teamShares.error)}
              </p>
            ) : (
              <Grid
                headers={['智能体', '类型', '权限', '更新时间', '操作']}
                empty={teamShares.isFetching ? '正在读取共享…' : '该团队暂无共享智能体'}
                rows={(teamShares.data ?? []).map((share) => [
                  <span key="agent" className="font-medium">
                    {share.agentName}
                  </span>,
                  agentKindLabel(share.agentKind),
                  <Badge key="permission" variant={share.permission === 'use' ? 'default' : 'outline'}>
                    {sharePermissionLabel(share.permission)}
                  </Badge>,
                  date(share.updatedAt),
                  <ShareActions
                    key="actions"
                    share={share}
                    admin={admin}
                    onEdit={setEditing}
                    onRemove={setRemoving}
                  />,
                ])}
              />
            )}
          </section>
        </TabsContent>
      </Tabs>

      {create && (
        <Form
          title="新增智能体共享"
          close={() => setCreate(undefined)}
          submit="确认共享"
          save={async () => {
            const agentName = create.agentName.trim();
            if (!isValidShareName(agentName)) {
              throw new Error('智能体名称需为合法 DNS 名称（小写字母、数字与连字符）');
            }
            if (!create.teams.length) throw new Error('请至少选择一个共享团队');
            const created: string[] = [];
            let failure: string | undefined;
            for (const team of create.teams) {
              if (!isValidShareName(team)) {
                failure = `团队名称无效：${team}`;
                break;
              }
              try {
                await createAgentShare({
                  agentKind: create.agentKind,
                  agentName,
                  team,
                  permission: create.permission,
                });
                created.push(team);
              } catch (err) {
                failure = `团队 ${team}：${errorText(err)}`;
                break;
              }
            }
            if (created.length) {
              toast.success(`已共享给 ${created.length} 个团队，变更已写入操作审计`);
              await refresh();
            }
            if (failure) {
              throw new Error(created.length ? `部分完成（${created.join('、')}），${failure}` : failure);
            }
            setCreate(undefined);
          }}
        >
          <label className="block">
            智能体类型
            <NativeSelect
              aria-label="智能体类型"
              className="w-full rounded-md border bg-background p-2"
              value={create.agentKind}
              onChange={(event) => {
                const agentKind = event.target.value as AgentShareKind;
                const names = agentKind === 'worker' ? workerChoices : managedChoices;
                setCreate({ ...create, agentKind, agentName: names[0]?.agentName ?? '' });
              }}
            >
              {AGENT_SHARE_KINDS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="block">
            智能体
            {createAgentNames.length ? (
              <NativeSelect
                aria-label="智能体"
                className="w-full rounded-md border bg-background p-2"
                value={create.agentName}
                onChange={(event) => setCreate({ ...create, agentName: event.target.value })}
              >
                {createAgentNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <Input
                aria-label="智能体"
                placeholder="请输入 worker 或托管 Agent 名称"
                value={create.agentName}
                onChange={(event) => setCreate({ ...create, agentName: event.target.value })}
              />
            )}
          </label>
          <label className="block">
            共享权限
            <PermissionControl
              value={create.permission}
              onChange={(permission) => setCreate({ ...create, permission })}
            />
          </label>
          <div className="space-y-2">
            <p>共享给团队（可多选）</p>
            <div className="max-h-44 space-y-1 overflow-auto rounded-lg border p-3">
              {allTeams.length ? (
                allTeams.map((team) => (
                  <label key={team} className={row}>
                    <input
                      type="checkbox"
                      checked={create.teams.includes(team)}
                      onChange={(event) => {
                        const teams = event.target.checked
                          ? [...create.teams.filter((item) => item !== team), team]
                          : create.teams.filter((item) => item !== team);
                        setCreate({ ...create, teams });
                      }}
                    />
                    {team}
                  </label>
                ))
              ) : (
                <p className={muted}>暂无可共享的团队</p>
              )}
            </div>
          </div>
          <p className={muted}>
            保存会为每个所选团队创建一个共享记录（POST /agent-shares），并写入操作审计
            enterprise_agent_share_create；重复共享同一团队将返回 409。
          </p>
        </Form>
      )}

      {editing && (
        <EditShareDialog
          key={agentShareKey(editing) + ':' + editing.team}
          share={editing}
          onClose={() => setEditing(undefined)}
          onSaved={closeAfterChange}
        />
      )}

      {removing && (
        <RemoveShareDialog
          key={agentShareKey(removing) + ':' + removing.team}
          share={removing}
          onClose={() => setRemoving(undefined)}
          onRemoved={closeAfterChange}
        />
      )}
    </Page>
  );
}
