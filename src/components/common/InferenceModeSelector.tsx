import { InferenceMode } from 'firebase/ai';
import { ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../contexts/LanguageContext';

interface Props {
  mode: InferenceMode;
  onChange: (mode: InferenceMode) => void;
  cloudConsent: boolean;
  onGrantConsent?: () => Promise<void>;
  locked?: boolean;
  lockedNotice?: string;
}

export function InferenceModeSelector({
  mode,
  onChange,
  cloudConsent,
  onGrantConsent,
  locked = false,
  lockedNotice
}: Props) {
  const { t } = useLanguage();

  const modes: { value: InferenceMode; label: string }[] = [
    { value: InferenceMode.PREFER_ON_DEVICE, label: t.ai.preferOnDevice },
    { value: InferenceMode.PREFER_IN_CLOUD, label: t.ai.preferInCloud },
    { value: InferenceMode.ONLY_ON_DEVICE, label: t.ai.onlyOnDevice },
    { value: InferenceMode.ONLY_IN_CLOUD, label: t.ai.onlyInCloud }
  ];

  const needsConsentWarning = !cloudConsent && mode !== InferenceMode.ONLY_ON_DEVICE;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            {t.ai.modeLabel}
          </span>
          {locked && (
            <span className="font-mono text-[11px] font-semibold text-blue-700 dark:text-blue-300">
              {lockedNotice || 'LOCKED: ONLY_IN_CLOUD'}
            </span>
          )}
        </div>
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 dark:border-[#3B82F6]/25 bg-slate-100 dark:bg-[#070E1C] p-1">
          {modes.map((m) => {
            const isDisabled = locked && m.value !== mode;
            return (
              <button
                key={m.value}
                type="button"
                disabled={isDisabled}
                aria-disabled={isDisabled}
                onClick={() => {
                  if (!locked) {
                    onChange(m.value);
                  }
                }}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                  mode === m.value
                    ? 'bg-gradient-to-r from-[#8B5CF6] to-[#3B82F6] text-[#F8FAFC] shadow-sm'
                    : isDisabled
                      ? 'text-slate-400 dark:text-slate-600 opacity-50 cursor-not-allowed'
                      : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {needsConsentWarning && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{t.ai.consentNotice}</span>
          </div>
          {onGrantConsent && (
            <button
              type="button"
              onClick={() => void onGrantConsent()}
              className="rounded-xl bg-gradient-to-r from-[#8B5CF6] to-[#3B82F6] px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] hover:brightness-110 whitespace-nowrap shrink-0"
            >
              {t.ai.consentGrantBtn}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
