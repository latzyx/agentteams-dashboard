'use client';
import { useState } from 'react';
import { Folder, Network, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Badge } from '@/components/ui/badge';
import {
  api,
  Checks,
  date,
  departmentTree,
  type Department,
  errorText,
  Form,
  Grid,
  muted,
  Page,
  panel,
  type Resources,
  row,
  split,
  spread,
  useData,
  useRefresh,
} from './shared';
import SyncSources from './sync-sources';

type Rule = { departmentId: number; teams?: string[]; workers?: string[]; permissionLevel?: number };
type Member = Rule & {
  name: string;
  userId: string;
  human: string;
  position?: string;
  phase?: string;
  active: boolean;
  leader: boolean;
  sourceId?: string;
};
type Directory = {
  departments: Department[];
  members: Member[];
  rules: Rule[];
  incomplete?: boolean;
  pendingRules?: Rule[];
  syncNotice?: string;
  syncedAt?: string;
};
type Plan = {
  revision: string;
  departments: Department[];
  changes: { action: string; before?: Member; after: Member }[];
  removed: Department[];
  total: number;
  rules: Rule[];
  issues: string[];
  needsConfirmation: boolean;
};
const labels: Record<string, string> = {
  create: '新增',
  transfer: '调岗',
  update: '更新',
  suspend: '停用',
  restore: '恢复',
  missing: '不再可见',
};
const grant = (m?: Rule) =>
  m?.permissionLevel === 1
    ? '系统管理员'
    : m?.teams?.length
      ? '团队 · ' + m.teams.join('、')
      : m?.workers?.length
        ? 'Agent · ' + m.workers.join('、')
        : '未授权';
const status = (m: Member) =>
  !m.active ? '已停用' : m.phase === 'Active' ? '在职' : m.phase === 'Failed' ? '开通失败' : '开通中';

export default function Organization() {
  const resources = useData<Resources>('resources');
  // The organization page shows the merged directory: WeCom legacy sync OR
  // any configured multi-source sync source unlocks it.
  const hasOrgData = !!resources.data?.wecom || (resources.data?.syncSources ?? 0) > 0;
  const org = useData<Directory>('organization', hasOrgData);
  const [dept, setDept] = useState(0),
    [page, setPage] = useState(0);
  const [nested, setNested] = useState(false),
    [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState(''),
    [search, setSearch] = useState('');
  const [detail, setDetail] = useState<Member>();
  const [editing, setEditing] = useState(false);
  const [plan, setPlan] = useState<Plan>();
  const client = useQueryClient();
  const refresh = useRefresh();
  const d = org.data;
  const members = d?.members ?? [];
  const tree = departmentTree(d?.departments ?? []);
  const byId = new Map(tree.map((node) => [node.id, node]));
  const matching = new Set<number>();
  for (const node of tree) {
    if (node.name.toLowerCase().includes(filter.trim().toLowerCase())) {
      matching.add(node.id);
      node.parents.forEach((id) => matching.add(id));
    }
  }
  const current = byId.get(dept);
  const rules = (d?.incomplete ? d.pendingRules : d?.rules) ?? [];
  const active = members.filter((m) => m.active);
  const counts = new Map<number, number>();
  for (const m of active) counts.set(m.departmentId, (counts.get(m.departmentId) ?? 0) + 1);
  const visible = members.filter(
    (m) =>
      (!current || m.departmentId === dept || (nested && byId.get(m.departmentId)?.parents.includes(dept))) &&
      [m.name, m.userId, m.position, m.human].some((v) =>
        v?.toLowerCase().includes(search.trim().toLowerCase()),
      ),
  );
  const last = Math.max(0, Math.ceil(visible.length / 20) - 1);
  const index = Math.min(last, page);
  const preview = async (rules: Rule[] | null) => {
    setBusy(true);
    try {
      const p = await api<Plan>('organization/preview', 'POST', { rules });
      setEditing(false);
      setPlan(p);
    } finally {
      setBusy(false);
    }
  };
  const destination = new Map(plan?.departments.map((node) => [node.id, node.name]));
  const pruned = plan?.rules?.filter((r) => destination.has(r.departmentId)) ?? [];
  const changed =
    plan?.departments.filter(
      (n) => byId.get(n.id)?.name !== n.name || byId.get(n.id)?.parentId !== n.parentId,
    ) ?? [];
  const select = (id: number) => {
    setDept(id);
    setPage(0);
  };
  const itemClass = (id: number) =>
    'w-full flex items-center gap-2 rounded-md px-3 py-2 text-left hover:bg-accent ' +
    (id === dept ? 'bg-accent font-medium' : '');
  return (
    <Page
      queries={[resources, org]}
      actions={
        d && (
          <>
            <Button variant="outline" disabled={busy || !tree.length} onClick={() => setEditing(true)}>
              部门授权
            </Button>
            <Button disabled={busy} onClick={() => preview(null).catch((err) => toast.error(errorText(err)))}>
              <RefreshCw className={busy ? 'animate-spin' : ''} />
              {busy ? '正在读取通讯录…' : '预览同步'}
            </Button>
          </>
        )
      }
    >
      {resources.data && !hasOrgData && (
        <div className={panel + ' space-y-2 p-6 text-center'}>
          <h2 className="font-semibold">尚未配置组织数据同步</h2>
          <p className={muted}>
            可在下方「数据同步源」配置企业微信、数据库或 API 同步，也可以在 Controller 配置企业微信自建应用（
            <code>AGENTTEAMS_WECOM_CORP_ID</code>、<code>AGENTTEAMS_WECOM_AGENT_ID</code>、
            <code>AGENTTEAMS_WECOM_SECRET</code>）并重启后刷新本页。
          </p>
          <p className={muted}>未配置前，成员、团队与授权仍可在「用户」「团队」页面手动管理。</p>
        </div>
      )}
      {resources.data && <SyncSources resources={resources.data} />}
      {d && (
        <>
          {d.incomplete || d.syncNotice ? (
            <p role="alert" className="text-amber-700">
              {d.incomplete ? '上次同步尚未完成，请重新预览，核对待生效的授权。' : d.syncNotice}
            </p>
          ) : null}
          <div className={split}>
            <aside className={panel + ' p-3 space-y-3'}>
              <h3 className="font-medium">组织树</h3>
              <Input
                type="search"
                aria-label="搜索部门"
                placeholder="搜索部门"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <div className="overflow-auto max-h-[54vh]">
                <button className={itemClass(0)} onClick={() => select(0)}>
                  <Network className="size-4" />
                  全部成员<span className="ml-auto">{active.length}</span>
                </button>
                {tree
                  .filter((n) => matching.has(n.id))
                  .map((n) => (
                    <button
                      key={n.id}
                      title={n.path}
                      className={itemClass(n.id)}
                      style={{ paddingLeft: 12 + Math.min(n.parents.length, 8) * 14 }}
                      aria-pressed={dept === n.id}
                      onClick={() => select(n.id)}
                    >
                      <Folder className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate">{n.name}</span>
                      <span className="ml-auto text-muted-foreground">{counts.get(n.id) ?? 0}</span>
                    </button>
                  ))}
              </div>
            </aside>
            <section className={panel}>
              <div className={spread + ' p-4'}>
                <h3 className="font-medium">{current?.path ?? '全部成员'}</h3>
                <Input
                  className="sm:max-w-56"
                  placeholder="搜索姓名、账号或职位"
                  aria-label="搜索成员"
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                />
              </div>
              <div className={spread + ' px-4 pb-3 text-muted-foreground'}>
                {current ? grant(rules.find((r) => r.departmentId === dept)) : '每人仅归属一个主部门'}
                <label className={row}>
                  <input
                    type="checkbox"
                    disabled={!current}
                    checked={!!current && nested}
                    onChange={(e) => {
                      setNested(e.target.checked);
                      setPage(0);
                    }}
                  />
                  包含下级部门
                </label>
              </div>
              <Grid
                headers={['成员', '主部门', '职位', '访问范围', '状态']}
                empty={members.length ? '没有匹配的成员' : '点击「预览同步」核对部门和人员变化'}
                rows={visible.slice(index * 20, index * 20 + 20).map((m) => [
                  <>
                    <button className="font-medium hover:underline" onClick={() => setDetail(m)}>
                      {m.name}
                    </button>{' '}
                    {m.leader && <Badge variant="secondary">负责人</Badge>}
                    <div className={muted}>{m.userId}</div>
                  </>,
                  byId.get(m.departmentId)?.name ?? '已移除',
                  m.position || '—',
                  grant(m),
                  <Badge key="status" variant="outline">{status(m)}</Badge>,
                ])}
              />
              <div className={spread + ' p-4 border-t'}>
                共 {visible.length} 人 · 第 {index + 1} 页
                <div className={row}>
                  <Button size="sm" variant="outline" disabled={!index} onClick={() => setPage(index - 1)}>
                    上一页
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={index >= last}
                    onClick={() => setPage(index + 1)}
                  >
                    下一页
                  </Button>
                </div>
              </div>
            </section>
          </div>
          <div className={spread + ' text-muted-foreground'}>
            <span>
              {resources.data?.wecom ? '企业微信' : '多源同步'} · {date(d.syncedAt)} ·{' '}
              {resources.data?.syncIntervalSeconds && resources.data.wecom
                ? '每 ' + Math.round(resources.data.syncIntervalSeconds / 60) + ' 分钟同步'
                : '手动或按同步源配置定时同步'}
            </span>
            <span>
              {tree.length} 个部门 · {active.length} 人在职 · {members.length - active.length} 人已停用
            </span>
          </div>
        </>
      )}
      {detail && (
        <Form title={detail.name} close={() => setDetail(undefined)}>
          <Grid
            headers={['成员信息', '详情']}
            rows={[
              ['来源', detail.sourceId ? '同步源 ' + detail.sourceId : '企业微信'],
              ['账号', detail.userId],
              ['主部门', byId.get(detail.departmentId)?.path ?? '已移除'],
              ['职位', detail.position || '—'],
              ['主部门负责人', detail.leader ? '是' : '否'],
              ['账号状态', status(detail)],
              ['权限级别', 'L' + detail.permissionLevel],
              ['访问范围', grant(detail)],
              ['Human', detail.human],
            ]}
          />
        </Form>
      )}
      {editing && resources.data && (
        <Grants
          tree={tree}
          rules={rules}
          resources={resources.data}
          initial={current?.id ?? tree[0].id}
          close={() => setEditing(false)}
          preview={preview}
        />
      )}
      {plan && (
        <Form
          wide
          title="同步预览"
          close={() => setPlan(undefined)}
          submit="确认同步"
          save={
            plan.issues.length
              ? undefined
              : async (form) => {
                  await api('organization/sync', 'POST', {
                    revision: plan.revision,
                    rules: plan.rules ?? null,
                    confirmOffboarding: form.has('confirm'),
                  });
                  setPlan(undefined);
                  setPage(0);
                  setDept(0);
                  toast.success('同步完成');
                  await Promise.all([
                    refresh(),
                    client.invalidateQueries({ queryKey: ['agentteams-humans'] }),
                  ]);
                }
          }
        >
          <p>
            {plan.departments.length} 个部门 · {plan.total} 人在职 · {plan.changes.length} 条人员变更
          </p>
          {plan.issues.map((message, i) => (
            <p key={i} role="alert" className="text-destructive">
              {message}
            </p>
          ))}
          {!!plan.removed.length && <p>将移除部门 {plan.removed.map((n) => n.name).join('、')}</p>}
          {pruned.length < (plan.rules?.length ?? 0) && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => preview(pruned).catch((e) => toast.error(errorText(e)))}
            >
              移除已消失部门的授权后重新预览
            </Button>
          )}
          {!!changed.length && (
            <details>
              <summary>新增或调整的 {changed.length} 个部门</summary>
              <Grid
                headers={['部门', '上级部门']}
                rows={changed.map((n) => [n.name, destination.get(n.parentId) ?? '根部门'])}
              />
            </details>
          )}
          <Grid
            headers={['变更', '成员', '调整前', '调整后']}
            rows={plan.changes.map(({ action, before, after }) => [
              labels[action] ?? action,
              after.name + ' · ' + after.userId,
              before ? (byId.get(before.departmentId)?.name ?? '—') + ' / ' + grant(before) : '—',
              after.active ? destination.get(after.departmentId) + ' / ' + grant(after) : '已停用',
            ])}
          />
          {plan.needsConfirmation && (
            <label className={row}>
              <input type="checkbox" name="confirm" required />
              已核对可见范围，确认停用离职或不再可见的账号并移除相应部门。
            </label>
          )}
        </Form>
      )}
    </Page>
  );
}

function Grants({
  tree,
  rules,
  resources,
  initial,
  close,
  preview,
}: {
  tree: ReturnType<typeof departmentTree>;
  rules: Rule[];
  resources: Resources;
  initial: number;
  close: () => void;
  preview: (_rules: Rule[]) => Promise<void>;
}) {
  const [dept, setDept] = useState(initial);
  const rule = rules.find((r) => r.departmentId === dept);
  const [choice, setChoice] = useState<string>();
  const kind =
    choice ??
    (rule?.permissionLevel === 1
      ? 'admin'
      : rule?.teams?.length
        ? 'teams'
        : rule?.workers?.length
          ? 'workers'
          : '');
  const items =
    kind === 'teams' ? resources.teams : kind === 'workers' ? resources.workers.map((w) => w.name) : [];
  return (
    <Form
      title="部门授权"
      close={close}
      submit="预览变更"
      save={async (f) => {
        const next = rules.filter((r) => r.departmentId !== dept);
        if (kind === 'admin') {
          next.push({ departmentId: dept, permissionLevel: 1 });
        } else if (kind) {
          const selected = f.getAll('items').map(String);
          if (!selected.length) throw new Error('请至少选择一项资源');
          next.push({ departmentId: dept, [kind]: selected });
        }
        await preview(next);
      }}
    >
      <label className="block">
        主部门
        <NativeSelect
          className="w-full rounded-md border bg-background p-2"
          value={dept}
          onChange={(e) => {
            setDept(Number(e.target.value));
            setChoice(undefined);
          }}
        >
          {tree.map((n) => (
            <option key={n.id} value={n.id}>
              {n.path}
            </option>
          ))}
        </NativeSelect>
      </label>
      <label className="block">
        访问范围
        <NativeSelect
          className="w-full rounded-md border bg-background p-2"
          value={kind}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">不授权</option>
          <option value="admin">系统管理员</option>
          <option value="teams">指定团队</option>
          <option value="workers">指定 Agent</option>
        </NativeSelect>
      </label>
      {(kind === 'teams' || kind === 'workers') && (
        <Checks
          key={dept + kind}
          values={items.map((n) => [n, n])}
          selected={kind === 'teams' ? rule?.teams : rule?.workers}
        />
      )}
      <p className={muted}>授权仅适用于本部门成员，下级部门需单独配置。</p>
    </Form>
  );
}
