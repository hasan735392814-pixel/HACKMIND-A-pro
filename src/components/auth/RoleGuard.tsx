import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import {
  canAccessRoute,
  resolveEffectiveRole,
  type EffectiveRole
} from '../../services/auth/rbac';
import { ShieldAlert, ArrowLeft, ArrowRight, UserCheck } from 'lucide-react';
import { formatAccountRole } from '../../i18n/statusLabels';
import type { AccountRole } from '../../types/domain';

interface RoleGuardProps {
  children: ReactNode;
  allowedRoles?: EffectiveRole[];
  requireAdmin?: boolean;
  requireOrganizerOrAdmin?: boolean;
  requireJudgeOrAdmin?: boolean;
}

export function RoleGuard({
  children,
  allowedRoles,
  requireAdmin,
  requireOrganizerOrAdmin,
  requireJudgeOrAdmin
}: RoleGuardProps) {
  const { user, profile, isAdmin, loading } = useAuth();
  const { locale } = useLanguage();
  const isRtl = locale === 'ar';

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
          <span className="text-sm font-medium">
            {isRtl ? 'جارٍ التحقق من الصلاحيات...' : 'Verifying role permissions...'}
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });

  const isAuthorized = canAccessRoute({
    isAdmin,
    approvedRole: profile?.approvedRole,
    allowedRoles,
    requireAdmin,
    requireOrganizerOrAdmin,
    requireJudgeOrAdmin
  });

  if (isAuthorized) {
    return <>{children}</>;
  }

  const BackArrow = isRtl ? ArrowRight : ArrowLeft;
  const formatEffectiveRole = (role: EffectiveRole) =>
    role === 'admin'
      ? isRtl
        ? 'مسؤول المنصة'
        : 'Platform Admin'
      : formatAccountRole(role as AccountRole, locale);

  const requiredAudience = requireAdmin
    ? isRtl
      ? 'مسؤولي المنصة (Admin)'
      : 'platform administrators'
    : requireOrganizerOrAdmin
      ? isRtl
        ? 'المنظمين المعتمدين أو الإدارة'
        : 'approved organizers or administrators'
      : requireJudgeOrAdmin
        ? isRtl
          ? 'المحكمين المعتمدين أو الإدارة'
          : 'approved judges or administrators'
        : allowedRoles && allowedRoles.length > 0
          ? allowedRoles.map((r) => formatEffectiveRole(r)).join(isRtl ? ' أو ' : ', ')
          : isRtl
            ? 'أدوار معتمدة مخصصة'
            : 'specific approved roles';

  const heading = requireAdmin
    ? isRtl
      ? 'وصول مقيد: هذه المساحة مخصصة للإدارة'
      : 'Restricted Access: Admin Only'
    : isRtl
      ? 'وصول مقيد: هذه المساحة تتطلب صلاحيات مخصصة'
      : 'Restricted Access Area';

  return (
    <div className="mx-auto max-w-2xl px-4 py-16 text-center">
      <div className="relative mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-500 dark:bg-amber-500/20">
        <ShieldAlert className="h-8 w-8" />
      </div>

      <div className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <UserCheck className="h-3.5 w-3.5 text-indigo-500" />
        <span>
          {isRtl ? 'دورك الحالي:' : 'Your Active Role:'} {formatEffectiveRole(effectiveRole)}
        </span>
      </div>

      <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl font-display">
        {heading}
      </h1>

      <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
        {isRtl
          ? `هذا المسار مخصص لـ ${requiredAudience} فقط. دورك النشط حالياً هو "${formatEffectiveRole(effectiveRole)}".${effectiveRole !== 'admin' ? ' يمكنك طلب ترقية الدور من ملفك الشخصي أو العودة إلى لوحة التحكم.' : ''}`
          : `This route is restricted to ${requiredAudience}. Your active role is "${formatEffectiveRole(effectiveRole)}".${effectiveRole !== 'admin' ? ' You can request a role upgrade from your profile or return to the dashboard.' : ''}`}
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/app"
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <BackArrow className="h-4 w-4" />
          <span>{isRtl ? 'العودة للرئيسية' : 'Back to Dashboard'}</span>
        </Link>
        {effectiveRole !== 'admin' && (
          <Link
            to="/app/profile"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <span>{isRtl ? 'عرض ملفك وطلب ترقية' : 'View Profile & Request Role'}</span>
          </Link>
        )}
      </div>
    </div>
  );
}
