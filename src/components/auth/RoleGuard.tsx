import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { ShieldAlert, ArrowLeft, ArrowRight, UserCheck } from 'lucide-react';

interface RoleGuardProps {
  children: ReactNode;
  allowedRoles?: ('admin' | 'organizer' | 'judge' | 'participant' | 'sponsor')[];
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

  const effectiveRole = isAdmin ? 'admin' : (profile?.approvedRole || 'participant');

  let isAuthorized = true;

  if (requireAdmin && !isAdmin) {
    isAuthorized = false;
  } else if (requireOrganizerOrAdmin && !isAdmin && profile?.approvedRole !== 'organizer') {
    isAuthorized = false;
  } else if (requireJudgeOrAdmin && !isAdmin && profile?.approvedRole !== 'judge') {
    isAuthorized = false;
  } else if (allowedRoles && allowedRoles.length > 0) {
    if (isAdmin) {
      isAuthorized = true;
    } else {
      isAuthorized = allowedRoles.includes(effectiveRole);
    }
  }

  if (isAuthorized) {
    return <>{children}</>;
  }

  const BackArrow = isRtl ? ArrowRight : ArrowLeft;

  return (
    <div className="mx-auto max-w-2xl px-4 py-16 text-center">
      <div className="relative mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-500 dark:bg-amber-500/20">
        <ShieldAlert className="h-8 w-8" />
      </div>

      <div className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-100 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <UserCheck className="h-3.5 w-3.5 text-indigo-500" />
        <span>
          {isRtl ? 'دورك الحالي:' : 'Your Active Role:'} {effectiveRole}
        </span>
      </div>

      <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-white sm:text-3xl font-display">
        {isRtl ? 'هذه المساحة تتطلب صلاحيات خاصة' : 'Restricted Access Area'}
      </h1>

      <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
        {isRtl
          ? 'المساحة التي تحاول الوصول إليها مخصصة لمنظمي الفعاليات أو لجان التحكيم أو الشركاء الرعاة أو الإدارة. يمكنك طلب ترقية دورك من ملفك الشخصي أو العودة إلى مساحة العمل.'
          : 'The section you are trying to view is reserved for approved organizers, judges, sponsor partners, or administrators. You can request a role upgrade from your profile or return to your workspace.'}
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/app"
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <BackArrow className="h-4 w-4" />
          <span>{isRtl ? 'العودة للرئيسية' : 'Back to Dashboard'}</span>
        </Link>
        <Link
          to="/app/profile"
          className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <span>{isRtl ? 'عرض ملفك وطلب ترقية' : 'View Profile & Request Role'}</span>
        </Link>
      </div>
    </div>
  );
}
