import { useEffect, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from 'lucide-react';
import { useBackOverlay } from '../../services/navigation/backNavigation';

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
          <div className="hidden sm:flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-gradient-to-br from-[#EFF6FF] to-[#DBEAFE] text-[#2563EB] shadow-[0_8px_18px_-8px_rgba(37,99,235,0.28)]">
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
      'border-rose-200 bg-rose-50/90 text-rose-800',
    success:
      'border-[#38BDF8]/40 bg-[#EFF6FF]/90 text-[#0F172A]',
    warning:
      'border-[#7C3AED]/30 bg-[#EDE9FE]/75 text-[#0F172A]',
    info:
      'border-[#DBEAFE] bg-[#EFF6FF]/80 text-[#0F172A]'
  };

  const iconStyles: Record<AlertTone, string> = {
    error: 'text-rose-600',
    success: 'text-[#2563EB]',
    warning: 'text-[#7C3AED]',
    info: 'text-[#3B82F6]'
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
      className={`flex flex-wrap items-start justify-between gap-3 rounded-[20px] border px-4 py-3 text-xs leading-relaxed backdrop-blur-md shadow-[0_8px_24px_-14px_rgba(37,99,235,0.14)] ${styles[tone]}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconStyles[tone]}`} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function ToastBanner({
  tone = 'info',
  message,
  onDismiss
}: {
  tone?: AlertTone;
  message: string;
  onDismiss?: () => void;
}) {
  if (!message) return null;
  return (
    <StatusAlert
      tone={tone}
      action={
        onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss message"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#64748B] hover:bg-white/80 hover:text-[#0F172A]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : undefined
      }
    >
      <span>{message}</span>
    </StatusAlert>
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
      'border-[#DBEAFE] bg-[#F8FAFC] text-[#64748B]',
    info:
      'border-[#38BDF8]/40 bg-[#EFF6FF] text-[#2563EB]',
    success:
      'border-[#3B82F6]/30 bg-[#DBEAFE]/75 text-[#2563EB]',
    warning:
      'border-[#7C3AED]/30 bg-[#EDE9FE]/80 text-[#7C3AED]',
    danger:
      'border-rose-200 bg-rose-50 text-rose-700',
    accent:
      'border-[#4F46E5]/30 bg-[#EEF2FF] text-[#4F46E5]'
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
    <div className="ml-card nc-card-lift rounded-[20px] border border-[#DBEAFE] bg-white/70 backdrop-blur-xl p-4 sm:p-5 flex flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#64748B] truncate">
          {label}
        </span>
        {icon && (
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-gradient-to-br from-[#EFF6FF] to-[#DBEAFE] text-[#2563EB] shadow-sm">
            {icon}
          </span>
        )}
      </div>
      <div
        className={`font-display font-bold tabular-nums tracking-tight ${
          hasError
            ? 'text-sm text-rose-600'
            : 'text-2xl sm:text-3xl text-[#0F172A]'
        }`}
      >
        {value}
      </div>
      {hint && (
        <div className="inline-flex w-fit items-center rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#2563EB] truncate">
          {hint}
        </div>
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
    indigo: 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED]',
    emerald: 'bg-gradient-to-r from-[#38BDF8] via-[#3B82F6] to-[#2563EB]',
    amber: 'bg-gradient-to-r from-[#7C3AED] to-[#9333EA]',
    blue: 'bg-gradient-to-r from-[#3B82F6] to-[#4F46E5]',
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
              className="h-2 w-full overflow-hidden rounded-full bg-[#EFF6FF] border border-[#DBEAFE]"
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
      className={`animate-pulse rounded-2xl bg-[#DBEAFE]/70 ${className}`}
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
            className="ml-card rounded-[20px] border border-[#DBEAFE] bg-white/70 p-4 space-y-3"
          >
            <SkeletonBlock className="h-3 w-24" />
            <SkeletonBlock className="h-7 w-16" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 ml-card rounded-[20px] border border-[#DBEAFE] bg-white/70 p-5 space-y-3">
          <SkeletonBlock className="h-5 w-44" />
          <SkeletonBlock className="h-12 w-full" />
          <SkeletonBlock className="h-12 w-full" />
        </div>
        <div className="lg:col-span-5 ml-card rounded-[20px] border border-[#DBEAFE] bg-white/70 p-5 space-y-3">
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
  useBackOverlay(open && !busy, onCancel);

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
        className="fixed inset-0 bg-[#0F172A]/25 backdrop-blur-sm"
        onClick={() => {
          if (!busy) onCancel();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md ml-card rounded-[20px] border border-[#DBEAFE] bg-white/92 backdrop-blur-xl p-5 sm:p-6 shadow-2xl space-y-4">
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
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A]"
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
                ? 'bg-rose-600 hover:bg-rose-500 shadow-[0_6px_16px_-4px_rgba(225,29,72,0.45)]'
                : 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] hover:brightness-105 shadow-[0_10px_24px_-6px_rgba(37,99,235,0.45)]'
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
    <div className="rounded-[20px] border border-dashed border-[#DBEAFE] bg-white/70 backdrop-blur-xl p-8 text-center space-y-3 shadow-[0_14px_34px_-18px_rgba(37,99,235,0.14)]">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-gradient-to-br from-[#EFF6FF] to-[#DBEAFE] text-[#2563EB]">
        {icon}
      </div>
      <div className="space-y-1 max-w-md mx-auto">
        <h3 className="font-display text-sm font-bold text-[#0F172A]">
          {title}
        </h3>
        <p className="text-xs text-[#64748B] leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

export const CARD_CLS = 'ml-card rounded-[20px] border border-[#DBEAFE] bg-white/70 backdrop-blur-xl';

export const INPUT_CLS =
  'w-full rounded-2xl border border-[#DBEAFE] bg-white/90 px-3.5 py-2.5 sm:py-2 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/20 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px] transition-colors';

export const SELECT_CLS =
  'rounded-2xl border border-[#DBEAFE] bg-white/90 px-3.5 py-2.5 sm:py-2 text-xs sm:text-sm text-[#0F172A] focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/20 focus:outline-none disabled:opacity-60 min-h-[44px] sm:min-h-[38px] transition-colors';

export const BTN_PRIMARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-5 py-2.5 sm:py-2 text-xs font-semibold text-[#FFFFFF] shadow-[0_10px_24px_-6px_rgba(37,99,235,0.45)] hover:brightness-105 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';

export const BTN_ACCENT_CLS =
  'inline-flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#3B82F6] via-[#7C3AED] to-[#9333EA] px-5 py-2.5 sm:py-2 text-xs font-semibold text-[#FFFFFF] shadow-[0_10px_24px_-6px_rgba(124,58,237,0.45)] hover:brightness-105 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap';

export const BTN_SECONDARY_CLS =
  'inline-flex items-center justify-center gap-2 rounded-full border border-[#DBEAFE] bg-white/80 backdrop-blur-md px-5 py-2.5 sm:py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#FFFFFF] hover:border-[#3B82F6]/45 disabled:opacity-50 transition-all min-h-[44px] sm:min-h-[38px] whitespace-nowrap shadow-sm';
