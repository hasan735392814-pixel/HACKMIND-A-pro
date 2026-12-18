import { useEffect, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from 'lucide-react';

export function PageHeader({
  title,
  description,
  icon,
  badge,
  actions
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-1">
      <div className="flex items-start gap-3.5 min-w-0">
        {icon && (
          <div className="hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#E0F2FE] text-[#0EA5E9]">
            {icon}
          </div>
        )}
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#0F172A]">
              {title}
            </h1>
            {badge}
          </div>
          {description && (
            <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed max-w-3xl">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
      )}
    </div>
  );
}

type AlertTone = 'error' | 'success' | 'warning' | 'info';

export function StatusAlert({
  tone,
  children,
  action
}: {
  tone: AlertTone;
  children: ReactNode;
  action?: ReactNode;
}) {
  const styles: Record<AlertTone, string> = {
    error:
      'border-rose-200 bg-rose-50 text-rose-800',
    success:
      'border-emerald-200 bg-emerald-50 text-emerald-800',
    warning:
      'border-amber-200 bg-amber-50 text-amber-900',
    info:
      'border-[#BAE6FD] bg-[#E0F2FE]/65 text-[#0F172A]'
  };

  const iconStyles: Record<AlertTone, string> = {
    error: 'text-[#EF4444]',
    success: 'text-emerald-600',
    warning: 'text-amber-600',
    info: 'text-[#0EA5E9]'
  };

  const Icon =
    tone === 'error'
      ? AlertCircle
      : tone === 'success'
        ? CheckCircle2
        : tone === 'warning'
          ? AlertTriangle
          : Info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex flex-wrap items-start justify-between gap-3 rounded-[18px] border px-4 py-3 text-xs leading-relaxed shadow-[0_8px_24px_-14px_rgba(15,23,42,0.08)] ${styles[tone]}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconStyles[tone]}`} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

type ChipTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

export function StatusChip({
  tone = 'neutral',
  children,
  className = ''
}: {
  tone?: ChipTone;
  children: ReactNode;
  className?: string;
}) {
  const tones: Record<ChipTone, string> = {
    neutral:
      'border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]',
    info:
      'border-[#0EA5E9]/25 bg-[#E0F2FE] text-[#0284C7]',
    success:
      'border-emerald-200 bg-emerald-50 text-emerald-700',
    warning:
      'border-amber-200 bg-amber-50 text-amber-800',
    danger:
      'border-rose-200 bg-rose-50 text-rose-700',
    accent:
      'border-[#6366F1]/25 bg-[#E0F2FE] text-[#0284C7]'
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function KpiStatCard({
  label,
  value,
  hint,
  icon,
  hasError = false
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
  hasError?: boolean;
}) {
  return (
    <div className="ml-card rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 flex flex-col justify-between gap-2.5 transition-all hover:border-[#0EA5E9]/45">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#64748B] truncate">
          {label}
        </span>
        {icon && (
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#E0F2FE] text-[#0EA5E9]">
            {icon}
          </span>
        )}
      </div>
      <div
        className={`font-display font-bold tabular-nums tracking-tight ${
          hasError
            ? 'text-sm text-[#EF4444]'
            : 'text-2xl sm:text-3xl text-[#0F172A]'
        }`}
      >
        {value}
      </div>
      {hint && (
        <div className="text-[11px] text-[#64748B] truncate">{hint}</div>
      )}
    </div>
  );
}

export interface BarChartDatum {
  key: string;
  label: string;
  value: number;
  max?: number;
  tone?: 'indigo' | 'emerald' | 'amber' | 'blue' | 'slate';
  displayValue?: string;
}

export function HorizontalBarChart({
  items,
  emptyLabel
}: {
  items: BarChartDatum[];
  emptyLabel?: string;
}) {
  if (items.length === 0) {
    return emptyLabel ? (
      <p className="text-xs text-[#64748B]">{emptyLabel}</p>
    ) : null;
  }

  const globalMax = Math.max(1, ...items.map((item) => item.max ?? item.value));
  const fillTones: Record<NonNullable<BarChartDatum['tone']>, string> = {
    indigo: 'bg-gradient-to-r from-[#0EA5E9] to-[#6366F1]',
    emerald: 'bg-gradient-to-r from-[#0EA5E9] to-[#0284C7]',
    amber: 'bg-gradient-to-r from-amber-400 to-amber-500',
    blue: 'bg-gradient-to-r from-[#0EA5E9] to-[#6366F1]',
    slate: 'bg-[#64748B]'
  };

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const denom = Math.max(1, item.max ?? globalMax);
        const pct = Math.max(0, Math.min(100, Math.round((item.value / denom) * 100)));
        const tone = item.tone ?? 'indigo';
        return (
          <div key={item.key} className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[#0F172A] truncate">
                {item.label}
              </span>
              <span className="font-mono tabular-nums text-[#64748B] shrink-0">
                {item.displayValue ?? item.value}
              </span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-[#F8FAFC] border border-[#E2E8F0]"
              role="progressbar"
              aria-label={item.label}
              aria-valuenow={item.value}
              aria-valuemin={0}
              aria-valuemax={denom}
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${fillTones[tone]}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-xl bg-[#E2E8F0]/75 ${className}`}
    />
  );
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="ml-card rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 space-y-3"
          >
            <SkeletonBlock className="h-3 w-24" />
            <SkeletonBlock className="h-7 w-16" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 ml-card rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF] p-5 space-y-3">
          <SkeletonBlock className="h-5 w-44" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </div>
        <div className="lg:col-span-5 ml-card rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF] p-5 space-y-3">
          <SkeletonBlock className="h-5 w-36" />
          <SkeletonBlock className="h-24 w-full" />
        </div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'primary' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="saas-confirm-dialog-title"
    >
      <div
        className="fixed inset-0 bg-[#0F172A]/40 backdrop-blur-sm"
        onClick={() => {
          if (!busy) onCancel();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md ml-card rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF] p-5 sm:p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h2
            id="saas-confirm-dialog-title"
            className="font-display text-base font-bold text-[#0F172A]"
          >
            {title}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label={cancelLabel}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-[#64748B] leading-relaxed">
          {description}
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className={BTN_SECONDARY_CLS}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 sm:py-2 text-xs font-semibold text-[#FFFFFF] disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap ${
              tone === 'danger'
                ? 'bg-[#EF4444] hover:bg-rose-600 shadow-[0_6px_16px_-4px_rgba(239,68,68,0.45)]'
                : 'bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] hover:brightness-105 shadow-[0_6px_18px_-6px_rgba(14,165,233,0.45)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyStateCard({
  icon,
  title,
  description,
  action
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-[18px] border border-dashed border-[#E2E8F0] bg-[#FFFFFF] p-8 text-center space-y-3 shadow-[0_10px_28px_-18px_rgba(15,23,42,0.08)]">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#E0F2FE] text-[#0EA5E9]">
        {icon}
      </div>
      <div className="space-y-1 max-w-md mx-auto">
        <h3 className="font-display text-sm font-semibold text-[#0F172A]">
          {title}
        </h3>
        <p className="text-xs text-[#64748B] leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export const CARD_CLS = 'ml-card rounded-[18px] border border-[#E2E8F0] bg-[#FFFFFF]';

export const INPUT_CLS =
  'w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 sm:py-2 text-sm text-[#0F172A] placeholder:text-[#64748B]/70 focus:border-[#0EA5E9] focus:ring-2 focus:ring-[#0EA5E9]/20 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px] transition-colors';

export const SELECT_CLS =
  'rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 sm:py-2 text-xs sm:text-sm text-[#0F172A] focus:border-[#0EA5E9] focus:ring-2 focus:ring-[#0EA5E9]/20 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px] transition-colors';

export const BTN_PRIMARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] px-5 py-2.5 sm:py-2 text-xs font-semibold text-[#FFFFFF] shadow-[0_8px_20px_-6px_rgba(14,165,233,0.48)] hover:brightness-105 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';

export const BTN_ACCENT_CLS =
  'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] px-5 py-2.5 sm:py-2 text-xs font-semibold text-[#FFFFFF] shadow-[0_8px_20px_-6px_rgba(99,102,241,0.45)] hover:brightness-105 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';

export const BTN_SECONDARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-5 py-2.5 sm:py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] hover:border-[#0EA5E9]/50 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';
