import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Globe, Mail, Lock, Moon, Sun, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { getFirebaseConfigStatus } from '../services/firebase/config';
import type { AccountRole } from '../types/domain';
import { formatFirebaseAuthError } from '../utils/firebaseErrors';
import { BrandLogo } from '../components/common/BrandLogo';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  INPUT_CLS,
  SELECT_CLS,
  StatusAlert
} from '../components/common/SaaSUi';

type AuthMode = 'signin' | 'signup' | 'reset';

export function AuthPage() {
  const { signInEmail, registerEmail, signInGoogle, resetPassword, authBusy, signingOut } = useAuth();
  const { locale, t, toggleLocale } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const configStatus = getFirebaseConfigStatus();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [requestedRole, setRequestedRole] = useState<AccountRole>('participant');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const actionInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      actionInFlightRef.current = false;
    };
  }, []);

  const isDisabled = busy || Boolean(authBusy) || Boolean(signingOut);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError('');
    setMessage('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (actionInFlightRef.current || authBusy || signingOut) return;
    setError('');
    setMessage('');

    if (!configStatus.configured) {
      setError(
        locale === 'ar'
          ? `إعدادات عميل Firebase Web غير مكتملة لمشروع (${configStatus.projectId}). المتغيرات الناقصة: ${configStatus.missingKeys.join('، ')}`
          : `Firebase Web client configuration is incomplete for project "${configStatus.projectId}". Missing env vars: ${configStatus.missingKeys.join(', ')}`
      );
      return;
    }

    if (!email.trim() || !email.includes('@')) {
      setError(locale === 'ar' ? 'يرجى إدخال بريد إلكتروني صحيح.' : 'Please enter a valid email address.');
      return;
    }

    if (mode !== 'reset' && password.length < 6) {
      setError(
        locale === 'ar'
          ? 'يجب أن تتكون كلمة المرور من 6 أحرف على الأقل.'
          : 'Password must be at least 6 characters.'
      );
      return;
    }

    if (mode === 'signup' && !displayName.trim()) {
      setError(locale === 'ar' ? 'يرجى إدخال الاسم الكامل.' : 'Full name is required.');
      return;
    }

    actionInFlightRef.current = true;
    setBusy(true);
    try {
      if (mode === 'signin') {
        await signInEmail(email, password);
        if (isMountedRef.current) navigate('/app');
      } else if (mode === 'signup') {
        const res = await registerEmail({ email, password, displayName, requestedRole, locale });
        if (isMountedRef.current) {
          setMessage(
            res.verificationSent
              ? locale === 'ar'
                ? 'تم إنشاء الحساب وإرسال رابط التحقق إلى بريدك الإلكتروني.'
                : 'Account created. A verification link was sent to your email.'
              : locale === 'ar'
                ? 'تم إنشاء الحساب، لكن تعذر إرسال رسالة التحقق الآن. استخدم زر إعادة الإرسال داخل مساحة العمل.'
                : 'Account created, though verification email delivery could not be confirmed. Use Resend inside the workspace.'
          );
          navigate('/app');
        }
      } else {
        await resetPassword(email);
        if (isMountedRef.current) {
          setMessage(
            locale === 'ar'
              ? 'تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك.'
              : 'Password reset link sent to your email.'
          );
        }
      }
    } catch (err) {
      if (isMountedRef.current) setError(formatFirebaseAuthError(err, locale));
    } finally {
      actionInFlightRef.current = false;
      if (isMountedRef.current) setBusy(false);
    }
  };

  const handleGoogle = async () => {
    if (actionInFlightRef.current || authBusy || signingOut) return;
    setError('');
    setMessage('');
    if (!configStatus.configured) {
      setError(
        locale === 'ar'
          ? `إعدادات عميل Firebase Web غير مكتملة لمشروع (${configStatus.projectId}). المتغيرات الناقصة: ${configStatus.missingKeys.join('، ')}`
          : `Firebase Web client configuration is incomplete for project "${configStatus.projectId}". Missing env vars: ${configStatus.missingKeys.join(', ')}`
      );
      return;
    }
    actionInFlightRef.current = true;
    setBusy(true);
    try {
      await signInGoogle(mode === 'signup' ? requestedRole : 'participant', locale);
      if (isMountedRef.current) navigate('/app');
    } catch (err) {
      if (isMountedRef.current) setError(formatFirebaseAuthError(err, locale));
    } finally {
      actionInFlightRef.current = false;
      if (isMountedRef.current) setBusy(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#EFF6FF] text-[#0F172A] ml-ambient-canvas flex flex-col justify-between p-4 sm:p-6 overflow-hidden">
      {/* Ambient Atmospheric Crystal Glow */}
      <div className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[640px] h-72 bg-gradient-to-b from-[#38BDF8]/18 via-[#7C3AED]/12 to-transparent blur-3xl opacity-95" />

      <div className="mx-auto max-w-6xl w-full flex items-center justify-between relative z-10">
        <Link to="/">
          <BrandLogo showBadge />
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-pressed={theme === 'dark'}
            aria-label={
              theme === 'dark'
                ? locale === 'ar'
                  ? 'Toggle theme — التبديل إلى الوضع الفاتح'
                  : 'Toggle theme — Switch to Light Mode'
                : locale === 'ar'
                  ? 'Toggle theme — التبديل إلى الوضع الداكن'
                  : 'Toggle theme — Switch to Dark Mode'
            }
            className="inline-flex h-11 w-11 sm:h-[38px] sm:w-[38px] items-center justify-center rounded-full border border-[#DBEAFE] bg-white/80 backdrop-blur-md text-[#2563EB] hover:border-[#3B82F6]/45 hover:bg-white transition-colors shadow-sm"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-[#38BDF8]" />
            ) : (
              <Moon className="h-4 w-4 text-[#3B82F6]" />
            )}
          </button>
          <button
            type="button"
            onClick={toggleLocale}
            className="inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-white/80 backdrop-blur-md px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#3B82F6]/45 hover:bg-white transition-colors shadow-sm"
          >
            <Globe className="h-3.5 w-3.5 text-[#3B82F6]" />
            <span>{locale === 'en' ? 'العربية' : 'English'}</span>
          </button>
        </div>
      </div>

      <div className={`relative z-10 mx-auto max-w-md w-full my-6 sm:my-8 ${CARD_CLS} shadow-xl overflow-hidden`}>
        {/* Top Blue-to-Violet Accent Rim */}
        <div className="h-1.5 w-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED]" />

        <div className="p-5 sm:p-8 space-y-5 sm:space-y-6">
          {/* Sign In / Sign Up Mode Switcher Pills */}
          <div className="grid grid-cols-2 gap-1 rounded-full border border-[#DBEAFE] bg-[#EFF6FF]/90 p-1">
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className={`rounded-full py-2 text-xs font-semibold transition-all ${
                mode === 'signin'
                  ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white shadow-sm'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {t.auth.signInBtn}
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`rounded-full py-2 text-xs font-semibold transition-all ${
                mode === 'signup'
                  ? 'bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white shadow-sm'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              {t.auth.signUpBtn}
            </button>
          </div>

          <div className="space-y-1">
            <h1 className="font-display text-xl font-bold text-[#0F172A]">
              {mode === 'signin'
                ? t.auth.titleSignIn
                : mode === 'signup'
                  ? t.auth.titleSignUp
                  : t.auth.titleReset}
            </h1>
            <p className="text-xs text-[#64748B]">
              {locale === 'ar' ? 'ابنِ · تعاون · ابتكر' : 'Build • Collaborate • Innovate'}
            </p>
          </div>

          {!configStatus.configured && (
            <StatusAlert tone="warning">
              <div className="space-y-1">
                <div className="font-semibold">
                  {locale === 'ar'
                    ? `متغيرات Firebase Web غير مضبوطة (${configStatus.projectId})`
                    : `Firebase Web Env Setup Required (${configStatus.projectId})`}
                </div>
                <p className="text-[11px]">
                  {locale === 'ar'
                    ? `أضف المتغيرات التالية في .env.local من إعدادات تطبيق الويب في Firebase Console: ${configStatus.missingKeys.join('، ')}`
                    : `Add these public client values to .env.local from Firebase Console → Project Settings → Web App: ${configStatus.missingKeys.join(', ')}`}
                </p>
              </div>
            </StatusAlert>
          )}

          {error && <StatusAlert tone="error">{error}</StatusAlert>}
          {message && <StatusAlert tone="success">{message}</StatusAlert>}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {mode === 'signup' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#0F172A] mb-1.5">
                    {t.auth.fullName}
                  </label>
                  <div className="relative">
                    <User className="h-4 w-4 text-[#3B82F6] absolute top-3.5 start-3 pointer-events-none" />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      maxLength={80}
                      required
                      className={`${INPUT_CLS} ps-9`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#0F172A] mb-1.5">
                    {t.auth.roleLabel}
                  </label>
                  <select
                    value={requestedRole}
                    onChange={(e) => setRequestedRole(e.target.value as AccountRole)}
                    className={`${SELECT_CLS} w-full`}
                  >
                    <option value="participant">{t.auth.roleParticipant}</option>
                    <option value="organizer">{t.auth.roleOrganizer}</option>
                    <option value="judge">{t.auth.roleJudge}</option>
                    <option value="sponsor">{t.auth.roleSponsor}</option>
                  </select>
                  <p className="mt-1 text-[11px] text-[#64748B]">
                    {t.auth.roleApprovalNote}
                  </p>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[#0F172A] mb-1.5">
                {t.auth.email}
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-[#3B82F6] absolute top-3.5 start-3 pointer-events-none" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className={`${INPUT_CLS} ps-9`}
                />
              </div>
            </div>

            {mode !== 'reset' && (
              <div>
                <label className="block text-xs font-medium text-[#0F172A] mb-1.5">
                  {t.auth.password}
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-[#3B82F6] absolute top-3.5 start-3 pointer-events-none" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={6}
                    required
                    className={`${INPUT_CLS} ps-9`}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isDisabled}
              className={`${BTN_PRIMARY_CLS} w-full min-h-[46px]`}
            >
              {isDisabled
                ? t.common.loading
                : mode === 'signin'
                  ? t.auth.signInBtn
                  : mode === 'signup'
                    ? t.auth.signUpBtn
                    : t.auth.resetBtn}
            </button>
          </form>

          <div className="relative flex py-1 items-center">
            <div className="flex-grow border-t border-[#DBEAFE]" />
            <span className="shrink mx-3 text-xs text-[#64748B]">
              {locale === 'ar' ? 'أو' : 'or'}
            </span>
            <div className="flex-grow border-t border-[#DBEAFE]" />
          </div>

          <button
            type="button"
            disabled={isDisabled}
            onClick={() => void handleGoogle()}
            className={`${BTN_SECONDARY_CLS} w-full min-h-[46px]`}
          >
            {signingOut ? t.common.loading : t.auth.googleBtn}
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            {mode === 'signin' && (
              <>
                <button type="button" onClick={() => switchMode('signup')} className="min-h-[36px] hover:text-[#0F172A] font-medium transition-colors">
                  {t.auth.switchToSignUp}
                </button>
                <button type="button" onClick={() => switchMode('reset')} className="min-h-[36px] hover:text-[#0F172A] font-medium transition-colors">
                  {t.auth.forgotPassword}
                </button>
              </>
            )}
            {mode === 'signup' && (
              <button type="button" onClick={() => switchMode('signin')} className="min-h-[36px] hover:text-[#0F172A] font-medium transition-colors">
                {t.auth.switchToSignIn}
              </button>
            )}
            {mode === 'reset' && (
              <button type="button" onClick={() => switchMode('signin')} className="min-h-[36px] hover:text-[#0F172A] font-medium transition-colors">
                {t.auth.backToSignIn}
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="text-center text-xs text-[#64748B]">
        {locale === 'ar'
          ? `HACKMIND AI PRO — Neural Crystal · (${configStatus.projectId})`
          : `HACKMIND AI PRO — Neural Crystal · (${configStatus.projectId})`}
      </div>
    </div>
  );
}
