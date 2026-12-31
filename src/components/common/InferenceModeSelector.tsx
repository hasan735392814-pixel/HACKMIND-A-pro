import { useState } from 'react';
import { InferenceMode } from 'firebase/ai';
import { ShieldAlert } from 'lucide-react';
import { useLanguage } from '../../contexts/LanguageContext';
import { formatActionableError } from '../../utils/registrationResolution';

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
  const { t, locale } = useLanguage();
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentError, setConsentError] = useState('');

  const handleGrantConsent = async () => {
    if (!onGrantConsent || consentBusy) return;
    setConsentBusy(true);
    setConsentError('');
    try {
      await onGrantConsent();
    } catch (err) {
      setConsentError(
        formatActionableError(
          err,
          locale === 'ar'
            ? 'تعذر حفظ موافقة الذكاء الاصطناعي السحابي. تحقق من بريدك الإلكتروني وحاول مرة أخرى.'
            : 'Unable to save Cloud AI consent. Please verify your email and try again.'
        )
      );
    } finally {
      setConsentBusy(false);
    }
  };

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
            <span className="font-mono text-[11px] font-semibold text-[#2563EB]">
              {lockedNotice || 'LOCKED: ONLY_IN_CLOUD'}
            </span>
          )}
        </div>
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[#DBEAFE] bg-white/75 backdrop-blur-md p-1">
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
                    ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-[#FFFFFF] shadow-[0_8px_18px_-4px_rgba(37,99,235,0.42)]'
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
        <div className="space-y-2 rounded-2xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 backdrop-blur-md p-3.5 text-xs text-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#7C3AED]" />
              <span>{t.ai.consentNotice}</span>
            </div>
            {onGrantConsent && (
              <button
                type="button"
                disabled={consentBusy}
                onClick={() => void handleGrantConsent()}
                className="rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-3.5 py-1.5 text-xs font-semibold text-[#FFFFFF] hover:brightness-105 disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap shrink-0 shadow-[0_8px_18px_-4px_rgba(37,99,235,0.45)]"
              >
                {consentBusy ? t.common.loading : t.ai.consentGrantBtn}
              </button>
            )}
          </div>
          {consentError && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs font-medium text-rose-700"
            >
              {consentError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
