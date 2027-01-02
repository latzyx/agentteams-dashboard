export const panel = 'min-w-0 rounded-xl border bg-card text-card-foreground';
export const muted = 'text-sm text-muted-foreground';
export const sectionHead = 'flex flex-wrap items-start justify-between gap-2';

/** 格式化时间；Go 零值时间（0001-01-01）与非法值一律视为未设置。 */
export function formatTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getFullYear() < 2000) return '—';
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function hasValidTime(value?: string): boolean {
  if (!value) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.getFullYear() >= 2000;
}

export function statusTone(status: string): string {
  if (status === 'done' || status === 'adopted') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  if (status === 'needs_human' || status === 'failed' || status === 'rejected' || status === 'worse') {
    return 'bg-red-500/15 text-red-700 dark:text-red-300';
  }
  if (status === 'verifying' || status === 'healed' || status === 'awaiting_review' || status === 'probing') {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  }
  if (status === 'improved') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  return 'bg-primary/10 text-primary';
}
