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
          <span className="text-xs font-medium text-[#64748B]">
            {t.ai.modeLabel}
          </span>
          {locked && (
            <span className="font-mono text-[11px] font-semibold text-[#0284C7]">
              {lockedNotice || 'LOCKED: ONLY_IN_CLOUD'}
            </span>
          )}
        </div>
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] p-1">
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
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                  mode === m.value
                    ? 'bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] text-[#FFFFFF] shadow-[0_4px_12px_-2px_rgba(14,165,233,0.35)]'
                    : isDisabled
                      ? 'text-[#64748B]/40 opacity-50 cursor-not-allowed'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {needsConsentWarning && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-amber-200 bg-amber-50 p-3 text-xs text-[#0F172A]">
          <div className="flex items-start gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
            <span>{t.ai.consentNotice}</span>
          </div>
          {onGrantConsent && (
            <button
              type="button"
              onClick={() => void onGrantConsent()}
              className="rounded-full bg-gradient-to-r from-[#0EA5E9] to-[#6366F1] px-3.5 py-1.5 text-xs font-semibold text-[#FFFFFF] hover:brightness-105 whitespace-nowrap shrink-0 shadow-[0_4px_14px_-4px_rgba(14,165,233,0.45)]"
            >
              {t.ai.consentGrantBtn}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
