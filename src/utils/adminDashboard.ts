import type { AppCheckStatus, FirebaseConfigStatus } from '../services/firebase/config';
import type { AIActivitySummary, DeviceCapabilityReport } from '../services/hybridAI/types';
import type { AuditLogEntry, Hackathon, UserProfile } from '../types/domain';
import {
  filterPendingRoleRequests,
  type SettledQueryResult,
  type StatQueryError
} from './dashboardMetrics';

export type HybridAIHealthStatus =
  | 'healthy'
  | 'degraded'
  | 'unavailable'
  | 'attention-required';

export type HybridAIHealthTone = 'success' | 'warning' | 'danger' | 'info';

export interface HybridAIHealthInput {
  fbConfig: Pick<
    FirebaseConfigStatus,
    'configured' | 'projectIdMismatch' | 'databaseIdMismatch'
  >;
  appCheck: Pick<AppCheckStatus, 'initialized' | 'lastTokenError'>;
  capability: Pick<DeviceCapabilityReport, 'cloudOnline' | 'localAvailability'> | null;
  summary: Pick<AIActivitySummary, 'failedRequests' | 'totalFallbacks'>;
  probeError?: string | null;
}

export interface HybridAIHealthEvaluation {
  status: HybridAIHealthStatus;
  tone: HybridAIHealthTone;
  labelEn: string;
  labelAr: string;
  detailEn: string;
  detailAr: string;
  checks: {
    firebaseConfigured: boolean;
    appCheckReady: boolean;
    cloudOnline: boolean;
    localModelReady: boolean;
    hasRecentFailuresOrFallbacks: boolean;
  };
}

/**
 * Computes Hybrid AI operational health strictly from verified runtime probes
 * (Firebase config, App Check readiness, browser/network capability, and failure/fallback telemetry).
 * Never infers health from execution volume counters (totalLocalExecutions / totalCloudExecutions).
 */
export function evaluateHybridAIHealth(
  input: HybridAIHealthInput
): HybridAIHealthEvaluation {
  const { fbConfig, appCheck, capability, summary, probeError } = input;

  const firebaseConfigured = Boolean(
    fbConfig.configured && !fbConfig.projectIdMismatch && !fbConfig.databaseIdMismatch
  );
  const appCheckReady = Boolean(appCheck.initialized && !appCheck.lastTokenError);
  const cloudOnline = capability
    ? Boolean(capability.cloudOnline)
    : typeof navigator !== 'undefined'
      ? navigator.onLine
      : true;
  const localModelReady = capability?.localAvailability === 'available';
  const hasFailures = summary.failedRequests > 0;
  const hasFallbacks = summary.totalFallbacks > 0;
  const hasRecentFailuresOrFallbacks = hasFailures || hasFallbacks;

  const checks = {
    firebaseConfigured,
    appCheckReady,
    cloudOnline,
    localModelReady,
    hasRecentFailuresOrFallbacks
  };

  if (!firebaseConfigured) {
    return {
      status: 'unavailable',
      tone: 'danger',
      labelEn: 'Unavailable',
      labelAr: 'غير متاح',
      detailEn:
        fbConfig.projectIdMismatch || fbConfig.databaseIdMismatch
          ? 'Firebase project or Firestore database configuration mismatch detected.'
          : 'Firebase client configuration is incomplete; Hybrid AI cloud inference cannot initialize.',
      detailAr:
        fbConfig.projectIdMismatch || fbConfig.databaseIdMismatch
          ? 'تم رصد عدم تطابق في مشروع Firebase أو قاعدة بيانات Firestore.'
          : 'إعدادات عميل Firebase غير مكتملة؛ يتعذر تهيئة الاستدلال السحابي للذكاء الهجين.',
      checks
    };
  }

  if (probeError) {
    return {
      status: 'unavailable',
      tone: 'danger',
      labelEn: 'Unavailable',
      labelAr: 'غير متاح',
      detailEn: `Runtime capability check failed: ${probeError}`,
      detailAr: `تعذر فحص جاهزية المتصفح للتشغيل: ${probeError}`,
      checks
    };
  }

  if (capability !== null && !capability.cloudOnline && !localModelReady) {
    return {
      status: 'unavailable',
      tone: 'danger',
      labelEn: 'Unavailable',
      labelAr: 'غير متاح',
      detailEn: 'Browser is offline and no ready on-device model is available.',
      detailAr: 'المتصفح غير متصل بالإنترنت ولا يتوفر نموذج محلي جاهز على الجهاز.',
      checks
    };
  }

  if (!appCheck.initialized || Boolean(appCheck.lastTokenError)) {
    return {
      status: 'attention-required',
      tone: 'warning',
      labelEn: 'Attention Required',
      labelAr: 'يتطلب انتباهاً',
      detailEn: appCheck.lastTokenError
        ? `Firebase App Check token error: ${appCheck.lastTokenError}`
        : 'Firebase App Check is not initialized; open Runtime Diagnostics to verify attestation.',
      detailAr: appCheck.lastTokenError
        ? `خطأ في رمز Firebase App Check: ${appCheck.lastTokenError}`
        : 'خدمة Firebase App Check غير مهيأة حالياً؛ افتح صفحة التشخيص لمراجعة التوثيق الأمني.',
      checks
    };
  }

  if (hasFailures) {
    return {
      status: 'attention-required',
      tone: 'warning',
      labelEn: 'Attention Required',
      labelAr: 'يتطلب انتباهاً',
      detailEn: `${summary.failedRequests} recent AI request failure(s) recorded in runtime telemetry.`,
      detailAr: `تم رصد ${summary.failedRequests} إخفاق(ات) حديثة في طلبات الذكاء الهجين.`,
      checks
    };
  }

  if (!cloudOnline || hasFallbacks) {
    return {
      status: 'degraded',
      tone: 'warning',
      labelEn: 'Degraded',
      labelAr: 'أداء احتياطي',
      detailEn: !cloudOnline
        ? 'Cloud connectivity is offline; operating strictly on local capability.'
        : `${summary.totalFallbacks} fallback transition(s) recorded from primary inference mode.`,
      detailAr: !cloudOnline
        ? 'الاتصال السحابي متوقف؛ الاعتماد على التشغيل المحلي المتاح فقط.'
        : `تم تسجيل ${summary.totalFallbacks} تحول(ات) احتياطية عن وضع التشغيل الأساسي.`,
      checks
    };
  }

  if (capability === null) {
    return {
      status: 'attention-required',
      tone: 'warning',
      labelEn: 'Checking Runtime',
      labelAr: 'جارٍ فحص الجاهزية',
      detailEn: 'Verifying browser Prompt API and network capability probes.',
      detailAr: 'جارٍ التحقق من فحص قدرات المتصفح والاتصال الشبكي.',
      checks
    };
  }

  return {
    status: 'healthy',
    tone: 'success',
    labelEn: 'Healthy',
    labelAr: 'سليم ومستقر',
    detailEn: localModelReady
      ? 'Firebase config, App Check, cloud network, and on-device Prompt API are all ready.'
      : 'Firebase config, App Check, and cloud inference runtime verified with zero recorded failures.',
    detailAr: localModelReady
      ? 'تكوين Firebase وApp Check والاتصال السحابي والنموذج المحلي جميعها جاهزة دون أخطاء.'
      : 'تم التحقق من تكوين Firebase وApp Check والاستدلال السحابي دون تسجيل أي إخفاقات.',
    checks
  };
}

export interface AdminQueryDiagnosticsInput {
  adminUsers: SettledQueryResult<UserProfile[]>;
  pendingRoles: SettledQueryResult<UserProfile[]>;
  adminHacks: SettledQueryResult<Hackathon[]>;
  auditLogs: SettledQueryResult<AuditLogEntry[]>;
}

export interface AdminQueryDiagnosticsResult {
  adminUsersCount: number | null;
  pendingRoleRequests: UserProfile[];
  allHackathonsCount: number | null;
  recentAuditCount: number | null;
  adminUsersError: string | null;
  pendingRolesError: string | null;
  adminHacksError: string | null;
  auditLogsError: string | null;
  queryErrors: StatQueryError[];
}

function extractQueryErrorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason || 'Query failed');
}

export function resolveAdminQueryDiagnostics(
  input: AdminQueryDiagnosticsInput
): AdminQueryDiagnosticsResult {
  const queryErrors: StatQueryError[] = [];

  let adminUsersCount: number | null = null;
  let adminUsersError: string | null = null;
  if (input.adminUsers.status === 'fulfilled') {
    adminUsersCount = input.adminUsers.value.length;
  } else {
    adminUsersError = extractQueryErrorMessage(input.adminUsers.reason);
    queryErrors.push({
      key: 'adminUsers',
      labelEn: 'Platform Users',
      labelAr: 'مستخدمو المنصة',
      message: adminUsersError
    });
  }

  let pendingRoleRequests: UserProfile[] = [];
  let pendingRolesError: string | null = null;
  if (input.pendingRoles.status === 'fulfilled') {
    pendingRoleRequests = filterPendingRoleRequests(input.pendingRoles.value);
  } else {
    pendingRolesError = extractQueryErrorMessage(input.pendingRoles.reason);
    queryErrors.push({
      key: 'pendingRoles',
      labelEn: 'Pending Role Approvals',
      labelAr: 'طلبات ترقية الأدوار',
      message: pendingRolesError
    });
  }

  let allHackathonsCount: number | null = null;
  let adminHacksError: string | null = null;
  if (input.adminHacks.status === 'fulfilled') {
    allHackathonsCount = input.adminHacks.value.length;
  } else {
    adminHacksError = extractQueryErrorMessage(input.adminHacks.reason);
    queryErrors.push({
      key: 'adminHacks',
      labelEn: 'Total Platform Events',
      labelAr: 'إجمالي المنافسات',
      message: adminHacksError
    });
  }

  let recentAuditCount: number | null = null;
  let auditLogsError: string | null = null;
  if (input.auditLogs.status === 'fulfilled') {
    recentAuditCount = input.auditLogs.value.length;
  } else {
    auditLogsError = extractQueryErrorMessage(input.auditLogs.reason);
    queryErrors.push({
      key: 'auditLogs',
      labelEn: 'Audit Logs',
      labelAr: 'سجلات التدقيق',
      message: auditLogsError
    });
  }

  return {
    adminUsersCount,
    pendingRoleRequests,
    allHackathonsCount,
    recentAuditCount,
    adminUsersError,
    pendingRolesError,
    adminHacksError,
    auditLogsError,
    queryErrors
  };
}

export interface AdminGovernanceShortcut {
  key:
    | 'admin_console'
    | 'role_queue'
    | 'organizer_studio'
    | 'judging_oversight'
    | 'runtime_health'
    | 'profile_privacy';
  title: string;
  desc: string;
  to: string;
  ctaLabel: string;
  accent: string;
}

export function getAdminGovernanceShortcuts(
  locale: 'en' | 'ar'
): AdminGovernanceShortcut[] {
  const isAr = locale === 'ar';
  return [
    {
      key: 'admin_console',
      title: isAr ? 'لوحة الإدارة' : 'Admin Console',
      desc: isAr
        ? 'إدارة الحسابات، حالة الفعاليات، وسجلات التدقيق الأمنية.'
        : 'Govern user accounts, event lifecycle states, and audit trails.',
      to: '/app/admin',
      ctaLabel: isAr ? 'فتح الإدارة' : 'Open Console',
      accent: 'text-[#2563EB] bg-[#EFF6FF] border-[#DBEAFE]'
    },
    {
      key: 'role_queue',
      title: isAr ? 'طابور اعتماد الأدوار' : 'Role Approval Queue',
      desc: isAr
        ? 'مراجعة واعتماد طلبات الترقية إلى منظم أو محكم أو راعٍ.'
        : 'Review and approve pending organizer, judge, and sponsor role upgrades.',
      to: '/app/admin?tab=users#pending-role-queue',
      ctaLabel: isAr ? 'مراجعة الطلبات' : 'Review Queue',
      accent: 'text-[#4F46E5] bg-[#EEF2FF] border-[#DBEAFE]'
    },
    {
      key: 'organizer_studio',
      title: isAr ? 'استوديو المنظمين' : 'Organizer Studio',
      desc: isAr
        ? 'إنشاء ونشر الفعاليات ومراجعة التسجيلات والفرق ونشر النتائج.'
        : 'Create, publish, review registrations, and publish official rankings.',
      to: '/app/organizer',
      ctaLabel: isAr ? 'إدارة الفعاليات' : 'Manage Events',
      accent: 'text-[#3B82F6] bg-[#EFF6FF] border-[#DBEAFE]'
    },
    {
      key: 'judging_oversight',
      title: isAr ? 'إشراف التحكيم' : 'Judging Oversight',
      desc: isAr
        ? 'متابعة تكليفات المحكمين، تعارض المصالح، وتقدم التقييمات.'
        : 'Monitor judge assignments, COI declarations, and scoring completion.',
      to: '/app/judging-v2',
      ctaLabel: isAr ? 'مراقبة التحكيم' : 'Inspect Judging',
      accent: 'text-[#7C3AED] bg-[#EDE9FE]/80 border-[#DBEAFE]'
    },
    {
      key: 'runtime_health',
      title: isAr ? 'صحة التشغيل والنظام' : 'Runtime Health Monitor',
      desc: isAr
        ? 'فحص Firebase وApp Check والذكاء الهجين وسجلات الأعطال.'
        : 'Verify Firebase, App Check, Hybrid AI probes, and error telemetry.',
      to: '/app/diagnostics',
      ctaLabel: isAr ? 'صحة التشغيل' : 'Runtime Health',
      accent: 'text-[#0284C7] bg-[#EFF6FF] border-[#DBEAFE]'
    },
    {
      key: 'profile_privacy',
      title: isAr ? 'الملف الشخصي والخصوصية' : 'Profile & Privacy',
      desc: isAr
        ? 'مراجعة أمان الحساب وإعدادات الخصوصية والموافقات السحابية.'
        : 'Manage admin account security, privacy, and cloud consent controls.',
      to: '/app/profile',
      ctaLabel: isAr ? 'إدارة الخصوصية' : 'Open Settings',
      accent: 'text-[#9333EA] bg-[#EDE9FE]/80 border-[#DBEAFE]'
    }
  ];
}
