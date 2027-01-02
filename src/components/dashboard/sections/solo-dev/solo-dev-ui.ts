import type { RequirementStatus, SoloRequirement } from '@/lib/solo-dev-api';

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
  if (status === 'verifying' || status === 'healed' || status === 'awaiting_review' || status === 'probing' || status === 'delivered') {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  }
  if (status === 'improved') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  return 'bg-primary/10 text-primary';
}

/**
 * 工单环境阶段：云盘基线 → 沙箱开发测试 → UAT 测试环境 → 验收沉淀。
 * 后端状态机不变，这里统一映射为环境视角的阶段与筛选。
 */
export type StageID = 'all' | 'queue' | 'sandbox' | 'uat' | 'done' | 'blocked';

export const STAGE_FILTERS: { id: StageID; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'queue', label: '待入沙箱' },
  { id: 'sandbox', label: '沙箱中' },
  { id: 'uat', label: 'UAT 待验收' },
  { id: 'done', label: '已沉淀' },
  { id: 'blocked', label: '待人工' },
];

export function stageOf(status: RequirementStatus): Exclude<StageID, 'all'> {
  if (status === 'intake' || status === 'planned') return 'queue';
  if (status === 'working' || status === 'verifying') return 'sandbox';
  if (status === 'delivered') return 'uat';
  if (status === 'done') return 'done';
  return 'blocked';
}

export function matchStage(status: RequirementStatus, filter: StageID): boolean {
  return filter === 'all' ? true : stageOf(status) === filter;
}

export function countStages(list: SoloRequirement[]): Record<StageID, number> {
  const counts: Record<StageID, number> = { all: list.length, queue: 0, sandbox: 0, uat: 0, done: 0, blocked: 0 };
  for (const item of list) counts[stageOf(item.status)] += 1;
  return counts;
}

/** 环境流水线（详情页/环境页共用）：基线环境 → 沙箱 → UAT → 沉淀。 */
export const LIFECYCLE_STEPS = [
  { id: 'base', label: '基线环境', hint: '云盘工作区 / Git 基线' },
  { id: 'sandbox', label: '沙箱开发测试', hint: '按工单获取环境副本到沙箱' },
  { id: 'uat', label: 'UAT 测试环境', hint: '测试通过后发布 UAT 验收' },
  { id: 'done', label: '验收沉淀', hint: '验收后回写基线并沉淀技能' },
] as const;

export function lifecycleIndex(status: RequirementStatus): number {
  if (status === 'intake' || status === 'planned' || status === 'working' || status === 'verifying') return 1;
  if (status === 'needs_human') return 1;
  if (status === 'delivered') return 2;
  return 3;
}

/** 针对当前状态，把「推进一步」按钮说成用户能理解的环境动作。 */
export function nextActionLabel(status: RequirementStatus): string {
  switch (status) {
    case 'intake':
      return '接单并拆解';
    case 'planned':
      return '获取环境到沙箱';
    case 'working':
      return '在沙箱中运行测试';
    case 'verifying':
      return '发布到 UAT 测试环境';
    case 'delivered':
      return 'UAT 验收通过并沉淀';
    default:
      return '推进一步';
  }
}
