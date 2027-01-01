'use client';
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiUrl, extractErrorDetail } from '@/lib/api-base';
import { ApiError } from '@/lib/api-error';
import type { SharedAgentResource } from '@/lib/agent-shares-api';
import { useAgentTeamsStore } from '@/lib/agentteams-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Table, TableBody, TableHead, TableHeader, TableRow, TableCell } from '@/components/ui/table';

export type Resources = {
  teams: string[];
  workers: { name: string; published: boolean; shared?: boolean; permission?: string }[];
  targets: Record<string, string>;
  deployTargets?: Record<string, string>;
  mcpServers?: string[];
  wecom: boolean;
  syncSources?: number;
  syncIntervalSeconds: number;
  sharedAgents?: SharedAgentResource[];
};
export type Department = { id: number; parentId: number; name: string; order: number };
export type Endpoint = {
  name: string;
  active: string;
  enabled: boolean;
  previous?: string;
  revision: string;
  departments?: number[];
  maxConcurrent: number;
  versions: {
    version: string;
    target?: string;
    worker?: string;
    note?: string;
    image?: string;
    createdAt: string;
  }[];
  keys?: { id: string; label: string; expires: string }[];
};
export const date = (value?: string) =>
  value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '尚未同步';
export const endpointURL = (name: string) =>
  window.location.origin +
  (process.env.NEXT_PUBLIC_BASE_PATH || '') +
  '/api/agentteams/enterprise/endpoints/' +
  encodeURIComponent(name) +
  '/v1/chat/completions';
export const row = 'flex flex-wrap items-center gap-2';
export const spread = row + ' justify-between';
export const panel = 'min-w-0 rounded-xl border bg-card text-card-foreground';
export const muted = 'text-sm text-muted-foreground';
export const split = 'grid gap-4 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,3fr)]';
export const errorText = (err: unknown) => (err instanceof Error ? err.message : '操作失败，请刷新后重试');

export async function api<T = void>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(apiUrl('/api/agentteams/enterprise/' + path), {
    method,
    signal,
    cache: 'no-store',
    headers: { 'X-AgentTeams-Dashboard': '1', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const fallback =
      res.status === 404 || res.status === 405
        ? `该功能尚未在 Controller 启用或接口不存在（HTTP ${res.status}），请检查部署配置后重启 Controller 再试。`
        : '请求失败，请刷新后重试';
    throw new ApiError(await extractErrorDetail(res, fallback), res.status, res.url);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export function useData<T>(path: string, enabled = true, staleTime = 10_000) {
  const user = useAgentTeamsStore((s) => s.sessionUser);
  return useQuery({
    queryKey: ['agentteams-enterprise', user, path],
    queryFn: ({ signal }) => api<T>(path, 'GET', undefined, signal),
    enabled,
    retry: false,
    // Short freshness window matching QueryProvider's 10s default: avoids
    // re-fetching organization/list pages on every remount while explicit
    // "刷新" invalidates the whole enterprise query family.
    staleTime,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
  });
}
export function useRefresh() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: ['agentteams-enterprise'] });
}

export function Page({
  queries,
  children,
  actions,
}: {
  queries: { isFetching: boolean; error: Error | null }[];
  children: ReactNode;
  actions?: ReactNode;
}) {
  const refresh = useRefresh();
  const error = queries.find((q) => q.error)?.error;
  const loading = queries.some((q) => q.isFetching);
  return (
    <div className="space-y-4 pb-6 text-sm">
      <div className={row + ' justify-end'}>
        <Button size="sm" variant="outline" disabled={loading} onClick={() => refresh()}>
          <RefreshCw className={loading ? 'animate-spin' : ''} />
          刷新
        </Button>
        {!error && actions}
      </div>
      {error ? (
        <p role="alert" className="p-4 text-destructive">
          {error.message}
        </p>
      ) : (
        children
      )}
      {loading && (
        <span role="status" className={row + ' text-muted-foreground'}>
          <LoaderCircle className="animate-spin size-4" />
          正在更新…
        </span>
      )}
    </div>
  );
}

export function Grid({
  headers,
  rows,
  empty = '暂无记录',
}: {
  headers: string[];
  rows: ReactNode[][];
  empty?: string;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {headers.map((h) => (
            <TableHead key={h}>{h}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length ? (
          rows.map((cells, i) => (
            <TableRow key={i}>
              {cells.map((v, j) => (
                <TableCell className="max-w-xs whitespace-normal break-words py-3" key={j}>
                  {v}
                </TableCell>
              ))}
            </TableRow>
          ))
        ) : (
          <TableRow>
            <TableCell colSpan={headers.length} className="text-center py-12 text-muted-foreground">
              {empty}
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </Table>
  );
}

type FormProps = {
  title: string;
  close: () => void;
  submit?: string;
  save?: (_data: FormData) => Promise<void>;
  children: ReactNode;
  danger?: boolean;
  wide?: boolean;
  disabled?: boolean;
};
export function Form({ title, close, submit = '保存', save, children, danger, wide, disabled }: FormProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent aria-describedby={undefined} className={wide ? 'sm:max-w-3xl' : ''}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-5 text-sm"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!save || busy || disabled) return;
            const data = new FormData(event.currentTarget);
            setBusy(true);
            setError('');
            try {
              await save(data);
            } catch (err) {
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="max-h-[58vh] overflow-auto space-y-4 px-1 py-1 [&_label]:space-y-1.5">
            {children}
          </div>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={busy}>
              {save ? '取消' : '关闭'}
            </Button>
            {save && (
              <Button type="submit" variant={danger ? 'destructive' : 'default'} disabled={busy || disabled}>
                {busy && <LoaderCircle className="animate-spin" />}
                {submit}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Checks({
  values,
  selected = [],
}: {
  values: [string | number, string][];
  selected?: (number | string)[];
}) {
  return (
    <div className="max-h-52 overflow-auto border rounded-lg p-3 space-y-1">
      {values.length ? (
        values.map(([v, label]) => (
          <label className={row} key={v}>
            <input type="checkbox" name="items" value={v} defaultChecked={selected.includes(v)} />
            {label}
          </label>
        ))
      ) : (
        <p className={muted}>没有可选项</p>
      )}
    </div>
  );
}
export function Secret({ value, close, tip }: { value: string; close: () => void; tip: string }) {
  return (
    <Form title="请立即保存凭据" close={close}>
      <p>{tip}</p>
      <div className="flex gap-2">
        <Input value={value} aria-label="一次性凭据" readOnly onFocus={(e) => e.target.select()} />
        <Button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              toast.success('已复制');
            } catch {
              toast.error('请手动复制');
            }
          }}
        >
          复制
        </Button>
      </div>
    </Form>
  );
}
export function departmentTree(departments: Department[]) {
  const children = new Map<number, Department[]>();
  for (const d of departments) {
    if (!children.has(d.parentId)) children.set(d.parentId, []);
    children.get(d.parentId)!.push(d);
  }
  const output: (Department & { path: string; parents: number[] })[] = [];
  const visit = (id: number, path: string, parents: number[]) => {
    for (const d of (children.get(id) ?? []).sort((a, b) => b.order - a.order || a.id - b.id)) {
      const label = path ? path + ' / ' + d.name : d.name;
      output.push({ ...d, path: label, parents });
      visit(d.id, label, [...parents, d.id]);
    }
  };
  visit(0, '', []);
  return output;
}
