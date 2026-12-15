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
          <div className="hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#3B82F6]/25 bg-gradient-to-br from-[#8B5CF6]/15 via-[#6366F1]/15 to-[#06B6DA]/15 text-[#6366F1] dark:text-[#06B6DA] shadow-[0_6px_18px_-6px_rgba(59,130,246,0.35)]">
            {icon}
          </div>
        )}
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F8FAFC]">
              {title}
            </h1>
            {badge}
          </div>
          {description && (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8] leading-relaxed max-w-3xl">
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
      'border-rose-500/35 bg-rose-50/90 text-rose-900 dark:border-rose-500/30 dark:bg-rose-950/35 dark:text-rose-200',
    success:
      'border-emerald-500/35 bg-emerald-50/90 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-200',
    warning:
      'border-amber-500/35 bg-amber-50/90 text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200',
    info:
      'border-[#06B6DA]/35 bg-cyan-50/85 text-slate-900 dark:border-[#3B82F6]/30 dark:bg-[#16274B]/90 dark:text-[#F8FAFC]'
  };

  const iconStyles: Record<AlertTone, string> = {
    error: 'text-rose-600 dark:text-rose-400',
    success: 'text-emerald-600 dark:text-emerald-400',
    warning: 'text-amber-600 dark:text-amber-400',
    info: 'text-[#3B82F6] dark:text-[#06B6DA]'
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
      className={`flex flex-wrap items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs leading-relaxed shadow-sm ${styles[tone]}`}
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
      'border-slate-200 bg-slate-100/90 text-slate-700 dark:border-[#3B82F6]/25 dark:bg-[#16274B] dark:text-[#94A3B8]',
    info:
      'border-[#06B6DA]/30 bg-[#06B6DA]/12 text-cyan-800 dark:border-[#06B6DA]/35 dark:bg-[#06B6DA]/15 dark:text-[#67E8F9]',
    success:
      'border-emerald-500/30 bg-emerald-500/12 text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300',
    warning:
      'border-amber-500/35 bg-amber-500/12 text-amber-800 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-300',
    danger:
      'border-rose-500/35 bg-rose-500/12 text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-300',
    accent:
      'border-[#8B5CF6]/35 bg-[#8B5CF6]/12 text-violet-800 dark:border-[#8B5CF6]/40 dark:bg-[#8B5CF6]/15 dark:text-[#C4B5FD]'
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${tones[tone]} ${className}`}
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
    <div className="ml-card rounded-2xl border p-4 sm:p-5 flex flex-col justify-between gap-2.5 transition-all hover:border-[#3B82F6]/40">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-[#94A3B8] truncate">
          {label}
        </span>
        {icon && (
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#3B82F6]/20 bg-gradient-to-br from-[#8B5CF6]/15 to-[#06B6DA]/15 text-[#6366F1] dark:text-[#06B6DA]">
            {icon}
          </span>
        )}
      </div>
      <div
        className={`font-display font-bold tabular-nums tracking-tight ${
          hasError
            ? 'text-sm text-rose-600 dark:text-rose-400'
            : 'text-2xl sm:text-3xl text-slate-900 dark:text-[#F8FAFC]'
        }`}
      >
        {value}
      </div>
      {hint && (
        <div className="text-[11px] text-slate-500 dark:text-[#94A3B8] truncate">{hint}</div>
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
      <p className="text-xs text-slate-500 dark:text-[#94A3B8]">{emptyLabel}</p>
    ) : null;
  }

  const globalMax = Math.max(1, ...items.map((item) => item.max ?? item.value));
  const fillTones: Record<NonNullable<BarChartDatum['tone']>, string> = {
    indigo: 'bg-gradient-to-r from-[#8B5CF6] to-[#6366F1]',
    emerald: 'bg-gradient-to-r from-[#06B6DA] to-emerald-400',
    amber: 'bg-gradient-to-r from-amber-500 to-amber-400',
    blue: 'bg-gradient-to-r from-[#3B82F6] to-[#06B6DA]',
    slate: 'bg-slate-500 dark:bg-[#94A3B8]'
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
              <span className="font-medium text-slate-800 dark:text-[#F8FAFC] truncate">
                {item.label}
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-[#94A3B8] shrink-0">
                {item.displayValue ?? item.value}
              </span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#16274B]"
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
      className={`animate-pulse rounded-xl bg-slate-200/80 dark:bg-[#16274B] ${className}`}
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
            className="ml-card rounded-2xl border p-4 space-y-3"
          >
            <SkeletonBlock className="h-3 w-24" />
            <SkeletonBlock className="h-7 w-16" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 ml-card rounded-2xl border p-5 space-y-3">
          <SkeletonBlock className="h-5 w-44" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </div>
        <div className="lg:col-span-5 ml-card rounded-2xl border p-5 space-y-3">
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
        className="fixed inset-0 bg-[#081020]/75 backdrop-blur-sm"
        onClick={() => {
          if (!busy) onCancel();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md ml-card rounded-2xl border p-5 sm:p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h2
            id="saas-confirm-dialog-title"
            className="font-display text-base font-bold text-slate-900 dark:text-[#F8FAFC]"
          >
            {title}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label={cancelLabel}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-[#13203B] hover:text-slate-700 dark:hover:text-[#F8FAFC]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8] leading-relaxed">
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
            className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 sm:py-2 text-xs font-semibold text-[#F8FAFC] disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap ${
              tone === 'danger'
                ? 'bg-rose-600 hover:bg-rose-500 shadow-[0_6px_18px_-4px_rgba(225,29,72,0.5)]'
                : 'bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#3B82F6] hover:brightness-110 shadow-[0_8px_22px_-6px_rgba(99,102,241,0.55)]'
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
    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-[#3B82F6]/25 bg-white dark:bg-[#111C3A]/80 p-8 text-center space-y-3">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#3B82F6]/20 bg-slate-100 text-[#6366F1] dark:bg-[#0C1427] dark:text-[#06B6DA]">
        {icon}
      </div>
      <div className="space-y-1 max-w-md mx-auto">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-[#F8FAFC]">
          {title}
        </h3>
        <p className="text-xs text-slate-500 dark:text-[#94A3B8] leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export const CARD_CLS = 'ml-card rounded-2xl border';

export const INPUT_CLS =
  'w-full rounded-xl border border-slate-300 dark:border-[#3B82F6]/25 bg-white dark:bg-[#16274B] px-3.5 py-2.5 sm:py-2 text-sm text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8]/60 focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/20 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px] transition-colors';

export const SELECT_CLS =
  'rounded-xl border border-slate-300 dark:border-[#3B82F6]/25 bg-white dark:bg-[#16274B] px-3.5 py-2.5 sm:py-2 text-xs sm:text-sm text-slate-900 dark:text-[#F8FAFC] focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/20 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px] transition-colors';

export const BTN_PRIMARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#8B5CF6] via-[#6366F1] to-[#3B82F6] px-4 py-2.5 sm:py-2 text-xs font-semibold text-[#F8FAFC] shadow-[0_8px_22px_-6px_rgba(99,102,241,0.55)] hover:brightness-110 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';

export const BTN_ACCENT_CLS =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#3B82F6] px-4 py-2.5 sm:py-2 text-xs font-semibold text-[#F8FAFC] shadow-[0_8px_22px_-6px_rgba(139,92,246,0.55)] hover:brightness-110 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';

export const BTN_SECONDARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-[#3B82F6]/35 bg-white dark:bg-[#111C3A]/85 px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 dark:text-[#F8FAFC] hover:bg-slate-50 dark:hover:border-[#8B5CF6]/55 dark:hover:bg-[#13203B] disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';
