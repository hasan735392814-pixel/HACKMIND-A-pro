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
        <div className="flex items-center gap-3 text-[#64748B]">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#3B82F6] border-t-transparent" />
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
    <div className="mx-auto max-w-2xl px-4 py-12">
      <div className="ml-card rounded-[20px] border border-[#DBEAFE] bg-white/70 backdrop-blur-xl p-8 sm:p-10 text-center">
        <div className="relative mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#DBEAFE] bg-gradient-to-br from-[#EFF6FF] to-[#DBEAFE] text-[#2563EB]">
          <ShieldAlert className="h-8 w-8" />
        </div>

        <div className="inline-flex items-center gap-2 rounded-full border border-[#3B82F6]/30 bg-[#EFF6FF] px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
          <UserCheck className="h-3.5 w-3.5 text-[#3B82F6]" />
          <span>
            {isRtl ? 'دورك الحالي:' : 'Your Active Role:'} {formatEffectiveRole(effectiveRole)}
          </span>
        </div>

        <h1 className="mt-4 text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl font-display">
          {heading}
        </h1>

        <p className="mt-3 text-sm leading-relaxed text-[#64748B]">
          {isRtl
            ? `هذا المسار مخصص لـ ${requiredAudience} فقط. دورك النشط حالياً هو "${formatEffectiveRole(effectiveRole)}".${effectiveRole !== 'admin' ? ' يمكنك طلب ترقية الدور من ملفك الشخصي أو العودة إلى لوحة التحكم.' : ''}`
            : `This route is restricted to ${requiredAudience}. Your active role is "${formatEffectiveRole(effectiveRole)}".${effectiveRole !== 'admin' ? ' You can request a role upgrade from your profile or return to the dashboard.' : ''}`}
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/app"
            className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] px-5 py-2.5 text-sm font-semibold text-[#FFFFFF] shadow-[0_10px_24px_-6px_rgba(37,99,235,0.45)] transition hover:brightness-105"
          >
            <BackArrow className="h-4 w-4" />
            <span>{isRtl ? 'العودة للرئيسية' : 'Back to Dashboard'}</span>
          </Link>
          {effectiveRole !== 'admin' && (
            <Link
              to="/app/profile"
              className="inline-flex items-center gap-2 rounded-full border border-[#DBEAFE] bg-white/80 px-5 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-white hover:border-[#3B82F6]/45"
            >
              <span>{isRtl ? 'عرض ملفك وطلب ترقية' : 'View Profile & Request Role'}</span>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
