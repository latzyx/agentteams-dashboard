import { statusDot, statusTone } from './solo-dev-ui';

/** 状态胶囊：彩色小圆点 + 文案，统一使用语义状态 token。 */
export function StatusPill({ status, label, className = '' }: { status: string; label: string; className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${statusTone(status)} ${className}`}
    >
      <span className={`size-1.5 shrink-0 rounded-full ${statusDot(status)}`} aria-hidden="true" />
      {label}
    </span>
  );
}
