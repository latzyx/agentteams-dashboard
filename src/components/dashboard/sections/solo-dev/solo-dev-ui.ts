import type { RequirementStatus, SoloRequirement } from '@/lib/solo-dev-api';

// 卡片 / 排版 token 与企业级页面共用同一份定义（../enterprise/shared），
// solo-dev 子面板不再各自维护一套 className。
export { muted, panel, row, spread } from '../enterprise/shared';
export const sectionHead = 'flex flex-wrap items-start justify-between gap-2';
/** 面板头部：标题 + 右侧操作，底部细分隔线（与 enterprise panel 配套）。 */
export const panelHead = 'flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3';
/** 轻量标签 / 元信息 chip（标签、编号、分支等），统一圆角、底色与字号。 */
export const chip = 'inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground';
/** 表格/列表中的辅助说明文字。 */
export const meta = 'text-xs text-muted-foreground';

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

/**
 * 状态配色统一走 globals.css 的语义状态 token（status-running / waiting /
 * info / done / failed），不写死具体色值，亮色、暗色、高对比主题自动同步。
 */
export function statusTone(status: string): string {
  if (status === 'done' || status === 'adopted' || status === 'improved') {
    return 'bg-status-done/15 text-status-done';
  }
  if (status === 'needs_human' || status === 'failed' || status === 'rejected' || status === 'worse') {
    return 'bg-status-failed/15 text-status-failed';
  }
  if (status === 'verifying' || status === 'healed' || status === 'awaiting_review' || status === 'approved_for_delivery' || status === 'probing') {
    return 'bg-status-waiting/15 text-status-waiting';
  }
  if (status === 'delivered') return 'bg-status-info/15 text-status-info';
  if (status === 'working') return 'bg-status-running/15 text-status-running';
  return 'bg-muted text-muted-foreground';
}

export function statusDot(status: string): string {
  if (status === 'done' || status === 'adopted' || status === 'improved') return 'bg-status-done';
  if (status === 'needs_human' || status === 'failed' || status === 'rejected' || status === 'worse') return 'bg-status-failed';
  if (status === 'verifying' || status === 'healed' || status === 'awaiting_review' || status === 'approved_for_delivery' || status === 'probing') return 'bg-status-waiting';
  if (status === 'delivered') return 'bg-status-info';
  if (status === 'working') return 'bg-status-running';
  return 'bg-muted-foreground';
}

/**
 * 工单环境阶段：云盘基线 → 沙箱开发测试 → UAT 测试环境 → 验收沉淀。
 * 后端状态机不变，这里统一映射为环境视角的阶段与筛选。
 */
export type StageID = 'all' | 'queue' | 'sandbox' | 'uat' | 'done' | 'blocked';

export const STAGE_FILTERS: { id: StageID; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'queue', label: '待分析 / 开发' },
  { id: 'sandbox', label: '执行 / 验证' },
  { id: 'uat', label: '待审核 / 历史交付' },
  { id: 'done', label: '流程结束' },
  { id: 'blocked', label: '待人工' },
];

export function stageOf(status: RequirementStatus): Exclude<StageID, 'all'> {
  if (status === 'intake' || status === 'planned') return 'queue';
  if (status === 'working' || status === 'verifying') return 'sandbox';
  if (status === 'delivered' || status === 'awaiting_review' || status === 'approved_for_delivery') return 'uat';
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

/** 内部证据流程，不证明真实外部发布。 */
export const LIFECYCLE_STEPS = [
  { id: 'base', label: '需求与计划', hint: '记录需求与目标' },
  { id: 'sandbox', label: '执行与验证', hint: '环境与检查依据实际记录' },
  { id: 'uat', label: '证据审核', hint: '独立审核固定版本证据' },
  { id: 'done', label: '流程结束', hint: '不等于部署或发布' },
] as const;

export function lifecycleIndex(status: RequirementStatus): number {
  if (status === 'intake' || status === 'planned') return 0;
  if (status === 'working' || status === 'verifying') return 1;
  if (status === 'needs_human') return 1;
  if (status === 'delivered' || status === 'awaiting_review' || status === 'approved_for_delivery') return 2;
  return 3;
}

/** 针对当前状态，把「推进一步」按钮说成用户能理解的环境动作。 */
export function nextActionLabel(status: RequirementStatus): string {
  switch (status) {
    case 'intake':
      return '接单并拆解';
    case 'planned':
      return '开始执行';
    case 'working':
      return '运行检查';
    case 'verifying':
      return '准备审核证据';
    case 'delivered':
      return '读取历史交付记录';
    default:
      return '推进一步';
  }
}
