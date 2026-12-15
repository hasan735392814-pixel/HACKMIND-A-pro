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
      <div className="flex items-start gap-3 min-w-0">
        {icon && (
          <div className="hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-indigo-500/20 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            {icon}
          </div>
        )}
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h1>
            {badge}
          </div>
          {description && (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
              {description}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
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
      'border-red-500/30 bg-red-50/90 text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300',
    success:
      'border-emerald-500/30 bg-emerald-50/90 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300',
    warning:
      'border-amber-500/35 bg-amber-50/90 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300',
    info:
      'border-indigo-500/30 bg-indigo-50/90 text-indigo-900 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-300'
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
      className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs leading-relaxed ${styles[tone]}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <Icon className="h-4 w-4 shrink-0 mt-0.5" />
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
      'border-slate-200 bg-slate-100/80 text-slate-700 dark:border-slate-800 ml-theme-panel dark:bg-slate-800/80 dark:text-slate-300',
    info:
      'border-blue-500/25 bg-blue-500/10 text-blue-700 dark:border-blue-400/25 dark:text-blue-300',
    success:
      'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300',
    warning:
      'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:border-amber-400/25 dark:text-amber-300',
    danger:
      'border-red-500/25 bg-red-500/10 text-red-700 dark:border-red-400/25 dark:text-red-300',
    accent:
      'border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:border-indigo-400/25 dark:text-indigo-300'
  };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${tones[tone]} ${className}`}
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
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-4 shadow-sm flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
          {label}
        </span>
        {icon && (
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 ml-theme-icon dark:bg-slate-900 text-slate-600 dark:text-slate-300">
            {icon}
          </span>
        )}
      </div>
      <div
        className={`font-mono font-bold tabular-nums ${
          hasError
            ? 'text-sm text-red-600 dark:text-red-400'
            : 'text-2xl text-slate-900 dark:text-white'
        }`}
      >
        {value}
      </div>
      {hint && (
        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{hint}</div>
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
      <p className="text-xs text-slate-500 dark:text-slate-400">{emptyLabel}</p>
    ) : null;
  }

  const globalMax = Math.max(1, ...items.map((item) => item.max ?? item.value));
  const fillTones: Record<NonNullable<BarChartDatum['tone']>, string> = {
    indigo: 'ml-theme-gradient bg-indigo-600 dark:bg-indigo-500',
    emerald: 'bg-emerald-600 dark:bg-emerald-500',
    amber: 'bg-amber-500 dark:bg-amber-400',
    blue: 'bg-blue-600 dark:bg-blue-500',
    slate: 'bg-slate-500 dark:bg-slate-400'
  };

  return (
    <div className="space-y-3">
      {items.map((item) => {
        const denom = Math.max(1, item.max ?? globalMax);
        const pct = Math.max(0, Math.min(100, Math.round((item.value / denom) * 100)));
        const tone = item.tone ?? 'indigo';
        return (
          <div key={item.key} className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                {item.label}
              </span>
              <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                {item.displayValue ?? item.value}
              </span>
            </div>
            <div
              className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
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
      className={`animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800/70 ${className}`}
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
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-4 space-y-3"
          >
            <SkeletonBlock className="h-3 w-24" />
            <SkeletonBlock className="h-7 w-16" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 space-y-3">
          <SkeletonBlock className="h-5 w-44" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </div>
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 space-y-3">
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
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
        onClick={() => {
          if (!busy) onCancel();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-5 sm:p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <h2
            id="saas-confirm-dialog-title"
            className="font-display text-base font-bold text-slate-900 dark:text-white"
          >
            {title}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label={cancelLabel}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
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
            className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 sm:py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50 transition-colors min-h-[44px] sm:min-h-[38px] whitespace-nowrap ${
              tone === 'danger'
                ? 'bg-red-600 hover:bg-red-500'
                : 'ml-theme-gradient bg-indigo-600 hover:bg-indigo-500'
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
    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-800 bg-white ml-theme-card dark:bg-[#0B1120] p-8 text-center space-y-3">
      <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 text-slate-500 dark:bg-slate-900 dark:text-slate-400">
        {icon}
      </div>
      <div className="space-y-1 max-w-md mx-auto">
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
          {title}
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export const INPUT_CLS =
  'w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white ml-theme-field dark:bg-[#070B14] px-3 py-2.5 sm:py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px]';

export const SELECT_CLS =
  'rounded-xl border border-slate-300 dark:border-slate-700 bg-white ml-theme-field dark:bg-[#070B14] px-3 py-2.5 sm:py-2 text-xs sm:text-sm text-slate-900 dark:text-white focus:border-indigo-500 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px]';

export const BTN_PRIMARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 sm:py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50 transition-colors min-h-[44px] sm:min-h-[38px] whitespace-nowrap';

export const BTN_SECONDARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white ml-theme-panel dark:bg-slate-900/60 px-4 py-2.5 sm:py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors min-h-[44px] sm:min-h-[38px] whitespace-nowrap';
