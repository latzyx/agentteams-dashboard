'use client';
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Shield, UserCog } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { NativeSelect } from '@/components/ui/native-select';
import { useHumans } from '@/hooks/use-agentteams-humans';
import { useUpdateHuman } from '@/hooks/use-agentteams-mutations';
import type { HumanResponse, UpdateHumanRequest } from '@/lib/agentteams-api';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { formatErrorMessage } from '@/lib/api-error';
import {
  date,
  departmentTree,
  Form,
  Grid,
  muted,
  Page,
  panel,
  row,
  spread,
  useData,
  useRefresh,
  type Department,
  type Resources,
} from './shared';

type Me = {
  name: string;
  permissionLevel: number;
  accessibleTeams?: string[];
  accessibleWorkers?: string[];
  capabilities?: string[];
};
type Rule = { departmentId: number; teams?: string[]; workers?: string[]; permissionLevel?: number };
type Directory = {
  departments: Department[];
  rules: Rule[];
  syncedAt?: string;
  incomplete?: boolean;
  pendingRules?: Rule[];
};

const LEVEL_LABELS: Record<number, string> = {
  1: 'L1 管理员',
  2: 'L2 团队成员',
  3: 'L3 Worker 级',
};
const LEVEL_SUMMARIES: Record<number, string> = {
  1: '拥有全部企业能力的读写权限，可管理权限配置、组织、额度、仓库与企业运行配置。',
  2: '按可访问团队（accessibleTeams）只读查看额度/用量与 Git 仓库，按任务归属使用 Git prepare/commit；不可修改企业策略。',
  3: '按可访问 Agent（accessibleWorkers）只读查看本人与授权 Agent 的额度/用量；不可修改企业策略。',
};
const CAPABILITIES: { value: string; label: string }[] = [
  { value: 'full_access', label: '全部能力（full_access）' },
  { value: 'channel_secrets', label: '渠道凭据写入（channel_secrets）' },
  { value: 'external_sources', label: '外部来源与凭据（external_sources）' },
  { value: 'approval_policy', label: '审批策略修改（approval_policy）' },
  { value: 'file_sync', label: '个人文件同步（file_sync）' },
  { value: 'secret_reveal', label: '查看密钥（secret_reveal）' },
];
const CAPABILITY_LABELS = Object.fromEntries(CAPABILITIES.map((item) => [item.value, item.label]));

const roleMatrixRows: string[][] = [
  ['权限配置与管理员授权', '读写', '—', '—'],
  ['组织架构（企业微信通讯录同步）', '读写', '—', '—'],
  ['额度与用量', '读写', '授权团队只读', '本人与授权 Agent 只读'],
  ['Git 仓库', '读写', '允许团队只读', '—'],
  ['任务 Git（prepare/commit）', '全部任务', '任务归属与团队范围', '任务归属与团队范围'],
  ['我的服务（Endpoint）', '全部服务与调用密钥', '主部门已启用服务', '主部门已启用服务'],
  ['MCP 工具授权', '读写', '—', '—'],
  ['IM 接入', '读写', '—', '—'],
  ['云托管 / 自定义镜像 / 远程纳管 / 自动弹性', '读写', '—', '—'],
  ['登录会话与临时令牌', '查看并撤销会话', '仅签发本人临时令牌', '仅签发本人临时令牌'],
  ['额外能力（capabilities）', '默认拥有全部', '按授权启用', '按授权启用'],
];

function levelLabel(level?: number) {
  const value = level ?? 2;
  return LEVEL_LABELS[value] ?? `L${value}`;
}
function isAdminLevel(level?: number) {
  return (level ?? 2) === 1;
}
function scopeText(human: HumanResponse) {
  const level = human.permissionLevel ?? 2;
  if (level === 1) return '全部资源';
  const teams = human.accessibleTeams ?? [];
  const workers = human.accessibleWorkers ?? [];
  if (teams.length) return '团队 · ' + teams.join('、');
  if (workers.length) return 'Agent · ' + workers.join('、');
  return '未设置范围';
}
function isSuspended(human: HumanResponse) {
  return String(human.phase) === 'Suspended';
}
function capabilityList(human: HumanResponse) {
  return Array.isArray(human.capabilities) ? human.capabilities : [];
}

export default function Permissions() {
  const resources = useData<Resources>('resources');
  const me = useData<Me>('me');
  const humans = useHumans();
  const org = useData<Directory>('organization', !!resources.data?.wecom);
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  const updateHuman = useUpdateHuman();
  const userLevel = useAgentTeamsStore((s) => s.userLevel);
  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState('all');
  const [editing, setEditing] = useState<HumanResponse>();
  const [granting, setGranting] = useState<HumanResponse | 'pick'>();

  const managed = useMemo(
    () => (humans.data ?? []).filter((human) => !human.systemAdmin),
    [humans.data],
  );
  const activeMembers = managed.filter((human) => !isSuspended(human));
  const admins = activeMembers.filter((human) => isAdminLevel(human.permissionLevel));
  const filtered = managed.filter((human) => {
    const query = search.trim().toLowerCase();
    const matchesSearch =
      !query ||
      [human.name, human.displayName, human.email, human.matrixUserID].some((value) =>
        value?.toLowerCase().includes(query),
      );
    const level = String(human.permissionLevel ?? 2);
    return matchesSearch && (levelFilter === 'all' || levelFilter === level);
  });

  const teamNames = useMemo(() => resources.data?.teams ?? [], [resources.data?.teams]);
  const workerNames = useMemo(
    () => (resources.data?.workers ?? []).map((worker) => worker.name),
    [resources.data?.workers],
  );
  const sharedWorkerPermissions = useMemo(
    () =>
      Object.fromEntries(
        (resources.data?.workers ?? [])
          .filter((worker) => worker.shared)
          .map((worker) => [worker.name, worker.permission ?? '']),
      ) as Record<string, string>,
    [resources.data?.workers],
  );
  const orgTree = departmentTree(org.data?.departments ?? []);
  const orgRules = org.data?.incomplete ? org.data.pendingRules ?? [] : org.data?.rules ?? [];
  const deptNames = new Map(orgTree.map((node) => [node.id, node.path]));

  const afterChange = async () => {
    await Promise.all([
      refresh(),
      queryClient.invalidateQueries({ queryKey: ['agentteams-humans'] }),
    ]);
  };

  const savePermission = async (
    human: HumanResponse,
    data: { permissionLevel: number; accessibleTeams: string[]; accessibleWorkers: string[]; capabilities: string[] },
  ) => {
    const payload: UpdateHumanRequest = {
      permissionLevel: data.permissionLevel as 1 | 2 | 3,
      accessibleTeams: data.accessibleTeams,
      accessibleWorkers: data.accessibleWorkers,
      capabilities: data.capabilities,
    };
    await updateHuman.mutateAsync({ name: human.name, data: payload });
    await afterChange();
  };

  const grantAdmin = async (human: HumanResponse) => {
    await updateHuman.mutateAsync({
      name: human.name,
      data: { permissionLevel: 1, accessibleTeams: [], accessibleWorkers: [], capabilities: [] },
    });
    await afterChange();
  };

  const meLevel = me.data?.permissionLevel ?? (userLevel >= 3 ? 1 : userLevel === 2 ? 2 : 3);
  const meIsAdmin = meLevel === 1;
  const meTeams = me.data?.accessibleTeams ?? [];
  const meWorkers = me.data?.accessibleWorkers ?? [];
  const meCapabilities = me.data?.capabilities ?? [];
  const checks: [string, boolean, string][] = [
    ['管理权限配置与管理员授权', meIsAdmin, meIsAdmin ? '可读写' : '无权限'],
    ['修改额度策略', meIsAdmin, meIsAdmin ? '可读写' : '只读或无权限'],
    [
      '读取额度与用量',
      true,
      meIsAdmin
        ? '全部主体'
        : meTeams.length || meWorkers.length
          ? `仅授权范围（团队 ${meTeams.length} · Agent ${meWorkers.length}）`
          : '仅本人',
    ],
    [
      '读取 Git 仓库',
      meIsAdmin || meTeams.length > 0,
      meIsAdmin ? '全部仓库' : meTeams.length ? '允许你所在团队访问的仓库' : '无可见仓库',
    ],
    ['管理 MCP 工具授权 / IM 接入 / 托管与弹性', meIsAdmin, meIsAdmin ? '可读写' : '无权限'],
    ['签发临时 API 令牌', true, '仅限当前账号权限范围'],
  ];

  const grantCandidates = managed.filter(
    (human) => !isAdminLevel(human.permissionLevel) && !isSuspended(human),
  );
  const grantTarget = typeof granting === 'object' ? granting : undefined;

  return (
    <Page queries={[resources, me, humans, org]}>
      <section className={panel + ' space-y-3 p-4'} aria-label="当前身份与权限验证">
        <div className={spread + ' flex-wrap gap-2'}>
          <h3 className="flex items-center gap-2 font-medium">
            <Shield className="size-4 text-muted-foreground" />
            当前身份与权限验证
          </h3>
          <span className={muted}>
            数据来自 Controller <code>GET /api/v1/me</code>；权限变更在下一次请求生效，点击「刷新」可重新验证。
          </span>
        </div>
        {me.data ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border p-3">
                <div className={muted}>账号</div>
                <div className="mt-1 font-medium break-all">{me.data.name}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className={muted}>权限级别</div>
                <div className="mt-1">
                  <Badge variant="outline">{levelLabel(me.data.permissionLevel)}</Badge>
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className={muted}>可访问团队</div>
                <div className="mt-1 break-words">
                  {me.data.permissionLevel === 1 ? '全部（管理员）' : meTeams.join('、') || '未设置'}
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className={muted}>可访问 Agent</div>
                <div className="mt-1 break-words">
                  {me.data.permissionLevel === 1 ? '全部（管理员）' : meWorkers.join('、') || '未设置'}
                </div>
              </div>
            </div>
            {!!meCapabilities.length && (
              <p className={muted}>
                额外能力：
                {meCapabilities.map((cap) => CAPABILITY_LABELS[cap] ?? cap).join('、')}
              </p>
            )}
            <Grid
              headers={['能力校验', '当前结果', '说明']}
              rows={checks.map(([name, ok, note]) => [
                name,
                <Badge key="result" variant={ok ? 'secondary' : 'outline'}>
                  {ok ? '允许' : '不可用'}
                </Badge>,
                note,
              ])}
            />
          </>
        ) : (
          <p className={muted}>正在读取当前身份…</p>
        )}
      </section>

      <section className={panel + ' space-y-3 p-4'} aria-label="角色级别与权限边界">
        <div>
          <h3 className="font-medium">角色级别与权限边界</h3>
          <p className={muted}>
            权限级别遵循 Human CR 的 permissionLevel（1 &gt; 2 &gt; 3）。前端按级别隐藏入口并禁用写操作，最终校验由 Controller 与 Dashboard 代理执行。
          </p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {[1, 2, 3].map((level) => (
            <div key={level} className="rounded-lg border p-3">
              <div className="flex items-center gap-2">
                <Badge variant="outline">{LEVEL_LABELS[level]}</Badge>
              </div>
              <p className={muted + ' mt-2'}>{LEVEL_SUMMARIES[level]}</p>
            </div>
          ))}
        </div>
        <Grid
          headers={['能力', 'L1 管理员', 'L2 团队成员', 'L3 Worker 级']}
          rows={roleMatrixRows}
        />
      </section>

      <section className={panel + ' space-y-3 p-4'} aria-label="管理员授权">
        <div className={spread + ' flex-wrap gap-2'}>
          <div>
            <h3 className="font-medium">管理员授权（L1）</h3>
            <p className={muted}>
              管理员可管理全部企业能力与权限配置。授权后会清空该用户原有的团队 / Agent 范围与额外能力（管理员默认拥有全部能力）。
            </p>
          </div>
          <Button
            disabled={!humans.data || !grantCandidates.length}
            onClick={() => setGranting('pick')}
          >
            <Plus />
            授权管理员
          </Button>
        </div>
        <Grid
          headers={['管理员', '账号', '状态', '操作']}
          empty="暂无 L1 管理员；请至少授权一名管理员"
          rows={admins.map((human) => [
            human.displayName || human.name,
            human.name,
            human.phase || '—',
            <Button
              key="edit"
              size="sm"
              variant="outline"
              disabled={!resources.data}
              onClick={() => setEditing(human)}
            >
              调整权限
            </Button>,
          ])}
        />
      </section>

      <section className={panel + ' space-y-3 p-4'} aria-label="用户权限与可见范围">
        <div className={spread + ' flex-wrap gap-2'}>
          <div>
            <h3 className="font-medium">用户权限与可见范围</h3>
            <p className={muted}>
              配置每个成员的权限级别、可访问团队（L2）、可访问 Agent（L3）与额外能力。保存后立即生效并写入审计。
            </p>
          </div>
          <div className={row}>
            <input
              type="search"
              aria-label="搜索用户"
              placeholder="搜索用户、姓名或邮箱"
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <NativeSelect
              aria-label="按权限级别筛选"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={levelFilter}
              onChange={(event) => setLevelFilter(event.target.value)}
            >
              <option value="all">全部级别</option>
              <option value="1">L1 管理员</option>
              <option value="2">L2 团队成员</option>
              <option value="3">L3 Worker 级</option>
            </NativeSelect>
          </div>
        </div>
        <Grid
          headers={['用户', '权限级别', '访问范围', '额外能力', '操作']}
          empty={humans.data ? '没有匹配的用户' : '正在读取用户…'}
          rows={filtered.map((human) => {
            const level = human.permissionLevel ?? 2;
            const caps = capabilityList(human);
            return [
              <span key="user">
                <span className="font-medium">{human.displayName || human.name}</span>
                {human.displayName && human.displayName !== human.name && (
                  <span className={muted + ' block'}>{human.name}</span>
                )}
              </span>,
              <Badge key="level" variant="outline">
                {levelLabel(level)}
              </Badge>,
              scopeText(human),
              level === 1 ? (
                <span key="caps" className={muted}>
                  全部（角色默认）
                </span>
              ) : caps.length ? (
                caps.map((cap) => (
                  <Badge key={cap} variant="secondary" className="mr-1">
                    {CAPABILITY_LABELS[cap] ?? cap}
                  </Badge>
                ))
              ) : (
                <span key="caps" className={muted}>
                  —
                </span>
              ),
              <div key="actions" className={row}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!resources.data}
                  onClick={() => setEditing(human)}
                >
                  编辑权限
                </Button>
                {level !== 1 && !isSuspended(human) && (
                  <Button size="sm" variant="ghost" onClick={() => setGranting(human)}>
                    设为管理员
                  </Button>
                )}
              </div>,
            ];
          })}
        />
      </section>

      <section className={panel + ' space-y-3 p-4'} aria-label="企业微信组织授权规则">
        <div className={spread + ' flex-wrap gap-2'}>
          <div>
            <h3 className="font-medium">企业微信组织授权规则</h3>
            <p className={muted}>
              按成员主部门应用团队 / Agent / 管理员授权；修改需在组织架构页预览并确认同步后生效。
            </p>
          </div>
          <a className="text-primary underline" href="#console/resources/organization">
            前往组织架构配置
          </a>
        </div>
        {resources.data?.wecom ? (
          org.data ? (
            <>
              <Grid
                headers={['部门', '访问范围', '说明']}
                empty="尚未配置部门授权规则"
                rows={orgRules.map((rule) => [
                  deptNames.get(rule.departmentId) ?? `已移除部门 #${rule.departmentId}`,
                  rule.permissionLevel === 1
                    ? '管理员'
                    : rule.teams?.length
                      ? '团队 · ' + rule.teams.join('、')
                      : rule.workers?.length
                        ? 'Agent · ' + rule.workers.join('、')
                        : '未授权',
                  rule.permissionLevel === 1
                    ? '部门内成员同步为 L1 管理员'
                    : rule.teams?.length
                      ? '部门内成员同步为 L2，仅可访问所选团队'
                      : rule.workers?.length
                        ? '部门内成员同步为 L3，仅可访问所选 Agent'
                        : '部门内成员仅保留未授权级别',
                ])}
              />
              <p className={muted}>
                上次同步：{date(org.data.syncedAt)}
                {org.data.incomplete ? ' · 上次同步未完成，请在组织架构页重新预览' : ''}
              </p>
            </>
          ) : (
            <p className={muted}>正在读取组织授权规则…</p>
          )
        ) : (
          <p className={muted}>当前部署未启用企业微信通讯录同步；请直接在上方按用户配置权限级别与可见范围。</p>
        )}
      </section>

      {editing && (
        <PermissionDialog
          key={editing.name}
          human={editing}
          teamNames={teamNames}
          workerNames={workerNames}
          sharedWorkerPermissions={sharedWorkerPermissions}
          loaded={!!resources.data}
          pending={updateHuman.isPending}
          onClose={() => setEditing(undefined)}
          onSave={async (data) => {
            await savePermission(editing, data);
            setEditing(undefined);
          }}
        />
      )}

      {granting !== undefined && (
        <Form
          title="管理员授权"
          close={() => setGranting(undefined)}
          submit="确认授权"
          disabled={!grantTarget && !grantCandidates.length}
          save={async (form) => {
            const target =
              grantTarget ??
              managed.find((human) => human.name === String(form.get('human') ?? ''));
            if (!target) throw new Error('请选择要授权的用户');
            if (form.get('confirm') !== 'on') throw new Error('请确认管理员授权范围');
            await grantAdmin(target);
            setGranting(undefined);
          }}
        >
          {grantTarget ? (
            <p>
              将 <b>{grantTarget.displayName || grantTarget.name}</b>（{grantTarget.name}）设为 L1 管理员，并清空其原有访问范围与额外能力。
            </p>
          ) : (
            <label className="block">
              选择用户
              <NativeSelect
                aria-label="选择用户"
                name="human"
                required
                className="mt-1 w-full rounded-md border bg-background p-2"
                defaultValue={grantCandidates[0]?.name ?? ''}
              >
                {grantCandidates.map((human) => (
                  <option key={human.name} value={human.name}>
                    {human.displayName || human.name}（{human.name}）
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          <div className="space-y-1 rounded-lg border border-dashed p-3">
            <p className="font-medium">管理员将获得：</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              <li>全部企业能力的读写权限与权限配置管理</li>
              <li>组织架构同步、额度策略、Git 仓库与 MCP 工具授权管理</li>
              <li>IM 接入、云托管、自定义镜像、远程纳管与自动弹性管理</li>
            </ul>
          </div>
          <label className={row}>
            <input type="checkbox" name="confirm" required />
            已确认将该用户设为 L1 管理员并覆盖其原有权限配置
          </label>
        </Form>
      )}
    </Page>
  );
}

function CheckList({
  options,
  selected,
  onChange,
  empty,
  disabled,
}: {
  options: { value: string; label: string; missing?: boolean }[];
  selected: string[];
  onChange: (_next: string[]) => void;
  empty: string;
  disabled?: boolean;
}) {
  const toggle = (value: string, checked: boolean) => {
    onChange(checked ? [...selected.filter((item) => item !== value), value] : selected.filter((item) => item !== value));
  };
  return (
    <div className="max-h-44 space-y-1 overflow-auto rounded-lg border p-3">
      {options.length ? (
        options.map((option) => (
          <label key={option.value} className={row}>
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              disabled={disabled}
              onChange={(event) => toggle(option.value, event.target.checked)}
            />
            {option.label}
            {option.missing && <Badge variant="outline">已不存在</Badge>}
          </label>
        ))
      ) : (
        <p className={muted}>{empty}</p>
      )}
    </div>
  );
}

function PermissionDialog({
  human,
  teamNames,
  workerNames,
  sharedWorkerPermissions,
  loaded,
  pending,
  onClose,
  onSave,
}: {
  human: HumanResponse;
  teamNames: string[];
  workerNames: string[];
  sharedWorkerPermissions: Record<string, string>;
  loaded: boolean;
  pending: boolean;
  onClose: () => void;
  onSave: (_data: {
    permissionLevel: number;
    accessibleTeams: string[];
    accessibleWorkers: string[];
    capabilities: string[];
  }) => Promise<void>;
}) {
  const initialLevel = human.permissionLevel ?? 2;
  const [level, setLevel] = useState(initialLevel);
  const [teams, setTeams] = useState<string[]>(human.accessibleTeams ?? []);
  const [workers, setWorkers] = useState<string[]>(human.accessibleWorkers ?? []);
  const [capabilities, setCapabilities] = useState<string[]>(capabilityList(human));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const teamOptions = Array.from(new Set([...teamNames, ...teams])).map((name) => ({
    value: name,
    label: teamNames.includes(name) ? name : `${name}（当前配置）`,
    missing: loaded && !teamNames.includes(name),
  }));
  const workerOptions = Array.from(new Set([...workerNames, ...workers])).map((name) => ({
    value: name,
    label: workerNames.includes(name)
      ? `${name}${
          sharedWorkerPermissions[name] !== undefined
            ? `（团队共享${sharedWorkerPermissions[name] ? ' · ' + sharedWorkerPermissions[name] : ''}）`
            : ''
        }`
      : `${name}（当前配置）`,
    missing: loaded && !workerNames.includes(name),
  }));
  const capabilityOptions = Array.from(new Set([...CAPABILITIES.map((item) => item.value), ...capabilities])).map(
    (value) => ({
      value,
      label: CAPABILITY_LABELS[value] ?? value,
    }),
  );

  const staleTeams = loaded ? teams.filter((name) => !teamNames.includes(name)) : [];
  const staleWorkers = loaded ? workers.filter((name) => !workerNames.includes(name)) : [];
  const busy = pending || saving;

  const submit = async () => {
    if (busy) return;
    if (!loaded) {
      setError('团队与 Agent 资源尚未加载完成，请稍后再试');
      return;
    }
    if (level === 2 && staleTeams.length) {
      setError('可访问团队包含已不存在的项，请取消勾选后再保存');
      return;
    }
    if (level === 3 && staleWorkers.length) {
      setError('可访问 Agent 包含已不存在的项，请取消勾选后再保存');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        permissionLevel: level,
        accessibleTeams: level === 2 ? teams : [],
        accessibleWorkers: level === 3 ? workers : [],
        capabilities: level === 1 ? [] : capabilities,
      });
    } catch (err) {
      setError(formatErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCog className="size-4 text-muted-foreground" />
            编辑用户权限 · {human.displayName || human.name}
          </DialogTitle>
          <DialogDescription>
            {human.name} · 修改后立即生效；管理员（L1）默认拥有全部能力。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          {error && (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-2 text-destructive">
              {error}
            </p>
          )}
          {!loaded && <p className={muted}>正在读取团队与 Agent 资源…</p>}

          <label className="block space-y-1.5">
            权限级别
            <NativeSelect
              aria-label="权限级别"
              className="w-full rounded-md border bg-background p-2"
              value={level}
              disabled={busy}
              onChange={(event) => setLevel(Number(event.target.value))}
            >
              {[1, 2, 3].map((value) => (
                <option key={value} value={value}>
                  {LEVEL_LABELS[value]}
                </option>
              ))}
            </NativeSelect>
            <p className={muted}>{LEVEL_SUMMARIES[level]}</p>
          </label>

          {level === 1 ? (
            <p className="rounded-lg border p-3 text-muted-foreground">
              管理员拥有全部资源访问权限；保存后将清空可访问团队、可访问 Agent 与额外能力。
            </p>
          ) : (
            <>
              {level === 2 && (
                <div className="space-y-1.5">
                  <p>可访问团队（accessibleTeams）</p>
                  <CheckList
                    options={teamOptions}
                    selected={teams}
                    onChange={setTeams}
                    empty="暂无可选团队，请先在团队页创建团队。"
                    disabled={busy}
                  />
                  <p className={muted}>
                    L2 成员仅可读取所授权团队的额度/用量、Git 仓库等范围资源；未选择团队时只能读取本人数据。
                  </p>
                </div>
              )}
              {level === 3 && (
                <div className="space-y-1.5">
                  <p>可访问 Agent（accessibleWorkers）</p>
                  <CheckList
                    options={workerOptions}
                    selected={workers}
                    onChange={setWorkers}
                    empty="暂无可选 Agent，请先创建 Worker。"
                    disabled={busy}
                  />
                  <p className={muted}>
                    L3 成员按授权的 Agent 范围只读查看额度/用量等数据；未选择 Agent 时仅可读取本人数据。
                  </p>
                </div>
              )}
              <div className="space-y-1.5">
                <p>额外能力（capabilities，可选）</p>
                <CheckList
                  options={capabilityOptions}
                  selected={capabilities}
                  onChange={setCapabilities}
                  empty="暂无可选能力"
                  disabled={busy}
                />
                <p className={muted}>
                  额外能力按白名单授予敏感操作权限（不影响权限级别与团队 / Agent 范围）。
                </p>
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !loaded}>
            {busy ? '保存中…' : '保存权限'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
