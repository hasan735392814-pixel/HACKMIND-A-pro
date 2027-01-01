import type {
  AccountRole,
  AvailabilityLevel,
  HackathonMode,
  HackathonRegistration,
  HackathonStatus,
  ProjectSubmission,
  ProjectTask,
  SponsorRecord,
  Team,
  TeamInvitation,
  TeamPreference
} from '../types/domain';

export type Locale = 'en' | 'ar';

export function formatAccountRole(role: AccountRole | 'admin' | string | undefined, locale: Locale): string {
  const r = role || 'participant';
  if (locale === 'ar') {
    switch (r) {
      case 'admin':
        return 'مسؤول المنصة';
      case 'organizer':
        return 'منظّم';
      case 'judge':
        return 'محكّم';
      case 'sponsor':
        return 'راعٍ';
      default:
        return 'مشارك';
    }
  }
  switch (r) {
    case 'admin':
      return 'Admin';
    case 'organizer':
      return 'Organizer';
    case 'judge':
      return 'Judge';
    case 'sponsor':
      return 'Sponsor';
    default:
      return 'Participant';
  }
}

export function formatHackathonMode(mode: HackathonMode, locale: Locale): string {
  if (locale === 'ar') {
    if (mode === 'online') return 'عن بُعد';
    if (mode === 'in_person') return 'حضوري';
    return 'هجين';
  }
  if (mode === 'online') return 'Online';
  if (mode === 'in_person') return 'In-Person';
  return 'Hybrid';
}

export function formatHackathonStatus(status: HackathonStatus, locale: Locale): string {
  if (locale === 'ar') {
    if (status === 'published') return 'منشور';
    if (status === 'judging') return 'قيد التحكيم';
    if (status === 'completed') return 'مكتمل';
    if (status === 'cancelled') return 'ملغى';
    if (status === 'archived') return 'مؤرشف';
    return 'مسودة';
  }
  if (status === 'published') return 'Published';
  if (status === 'judging') return 'Judging';
  if (status === 'completed') return 'Completed';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'archived') return 'Archived';
  return 'Draft';
}

export function formatRegistrationStatus(
  status: HackathonRegistration['status'] | string,
  locale: Locale
): string {
  if (locale === 'ar') {
    if (status === 'approved') return 'مقبول';
    if (status === 'waitlisted') return 'قائمة الانتظار';
    if (status === 'rejected') return 'مرفوض';
    if (status === 'withdrawn') return 'منسحب';
    return 'قيد الانتظار';
  }
  if (status === 'approved') return 'Approved';
  if (status === 'waitlisted') return 'Waitlisted';
  if (status === 'rejected') return 'Rejected';
  if (status === 'withdrawn') return 'Withdrawn';
  return 'Pending';
}

export function formatAttendanceStatus(
  status: HackathonRegistration['attendanceStatus'] | string | undefined,
  locale: Locale
): string {
  const s = status || 'not_checked_in';
  if (locale === 'ar') {
    if (s === 'checked_in') return 'تم تسجيل الحضور';
    if (s === 'no_show') return 'لم يحضر';
    return 'لم يُسجَّل الحضور';
  }
  if (s === 'checked_in') return 'Checked In';
  if (s === 'no_show') return 'No Show';
  return 'Not Checked In';
}

export function formatTeamStatus(status: Team['status'] | string, locale: Locale): string {
  if (locale === 'ar') {
    if (status === 'locked') return 'مقفلة';
    if (status === 'submitted') return 'تم التسليم';
    return 'قيد التشكيل';
  }
  if (status === 'locked') return 'Locked';
  if (status === 'submitted') return 'Submitted';
  return 'Forming';
}

export function formatTaskStatus(status: ProjectTask['status'], locale: Locale): string {
  if (locale === 'ar') {
    if (status === 'done') return 'مكتملة';
    if (status === 'in_progress') return 'قيد التنفيذ';
    return 'قيد الانتظار';
  }
  if (status === 'done') return 'Done';
  if (status === 'in_progress') return 'In Progress';
  return 'To Do';
}

export function formatProjectStatus(status: 'ideation' | 'building' | 'submitted' | string, locale: Locale): string {
  if (locale === 'ar') {
    if (status === 'submitted') return 'تم التسليم';
    if (status === 'building') return 'قيد البناء';
    return 'تصوّر الفكرة';
  }
  if (status === 'submitted') return 'Submitted';
  if (status === 'building') return 'Building';
  return 'Ideation';
}

export function formatSubmissionStatus(
  status: ProjectSubmission['status'] | string,
  locale: Locale
): string {
  if (locale === 'ar') {
    if (status === 'submitted') return 'مُسلّم';
    if (status === 'under_review') return 'قيد المراجعة';
    if (status === 'evaluated') return 'تم التقييم';
    return 'مسودة';
  }
  if (status === 'submitted') return 'Submitted';
  if (status === 'under_review') return 'Under Review';
  if (status === 'evaluated') return 'Evaluated';
  return 'Draft';
}

export function formatInvitationStatus(
  status: TeamInvitation['status'] | string,
  locale: Locale
): string {
  if (locale === 'ar') {
    if (status === 'accepted') return 'مقبولة';
    if (status === 'rejected' || status === 'declined') return 'مرفوضة';
    if (status === 'cancelled') return 'ملغاة';
    return 'معلقة';
  }
  if (status === 'accepted') return 'Accepted';
  if (status === 'rejected') return 'Rejected';
  if (status === 'declined') return 'Declined';
  if (status === 'cancelled') return 'Cancelled';
  return 'Pending';
}

export function formatAssignmentStatus(status: string, locale: Locale): string {
  if (locale === 'ar') {
    if (status === 'accepted') return 'مقبول';
    if (status === 'declined') return 'مرفوض';
    return 'مدعو';
  }
  if (status === 'accepted') return 'Accepted';
  if (status === 'declined') return 'Declined';
  return 'Invited';
}

export function formatSponsorTier(tier: SponsorRecord['tier'] | string | undefined, locale: Locale): string {
  const t = tier || 'community';
  if (locale === 'ar') {
    if (t === 'platinum') return 'بلاتينية';
    if (t === 'gold') return 'ذهبية';
    if (t === 'silver') return 'فضية';
    return 'مجتمعية';
  }
  if (t === 'platinum') return 'Platinum';
  if (t === 'gold') return 'Gold';
  if (t === 'silver') return 'Silver';
  return 'Community';
}

export function formatSponsorStatus(status: SponsorRecord['status'] | string | undefined, locale: Locale): string {
  const s = status || 'pending';
  if (locale === 'ar') {
    if (s === 'approved') return 'معتمدة';
    if (s === 'rejected') return 'مرفوضة';
    return 'قيد المراجعة';
  }
  if (s === 'approved') return 'Approved';
  if (s === 'rejected') return 'Rejected';
  return 'Pending';
}

export function formatNotificationType(type: string, locale: Locale): string {
  const normalized = type.toLowerCase();
  if (locale === 'ar') {
    if (normalized === 'registration') return 'تسجيل';
    if (normalized === 'team_invitation') return 'دعوة فريق';
    if (normalized === 'team_accepted' || normalized === 'team_update') return 'تحديث فريق';
    if (normalized === 'deadline') return 'تذكير موعد';
    if (normalized === 'submission') return 'تسليم مشروع';
    if (normalized === 'judging' || normalized === 'judge_assignment') return 'تكليف تحكيم';
    if (normalized === 'evaluation') return 'تقييم';
    if (normalized === 'results') return 'نتائج رسمية';
    if (normalized === 'certificate') return 'شهادة';
    if (normalized === 'prize') return 'جائزة';
    if (normalized === 'appeal') return 'طعن';
    if (normalized === 'security') return 'أمان';
    if (normalized === 'account') return 'الحساب';
    if (normalized === 'role_update') return 'تحديث الصلاحية';
    if (normalized === 'system') return 'النظام';
    return type.replace(/_/g, ' ');
  }
  return type.replace(/_/g, ' ');
}

export function formatCertificateType(type: string, locale: Locale): string {
  if (locale === 'ar') {
    if (type === 'winner') return 'فائز';
    if (type === 'judge') return 'محكّم';
    if (type === 'organizer') return 'منظّم';
    return 'مشارك';
  }
  if (type === 'winner') return 'Winner';
  if (type === 'judge') return 'Judge';
  if (type === 'organizer') return 'Organizer';
  return 'Participant';
}

export function formatPrizeFulfillmentStatus(status: string, locale: Locale): string {
  if (locale === 'ar') {
    if (status === 'contacted') return 'تم التواصل';
    if (status === 'in_progress') return 'قيد التنفيذ';
    if (status === 'delivered') return 'تم التسليم';
    if (status === 'received') return 'تم الاستلام';
    if (status === 'unclaimed') return 'غير مطالب بها';
    return 'معلق';
  }
  return status.replace(/_/g, ' ');
}

export function formatAppealStatus(status: string, locale: Locale): string {
  if (locale === 'ar') {
    if (status === 'assigned') return 'مسند لمراجع';
    if (status === 'under_review') return 'قيد المراجعة';
    if (status === 'resolved_upheld') return 'مقبول (تم الإنصاف)';
    if (status === 'resolved_dismissed') return 'مرفوض';
    if (status === 'withdrawn') return 'مسحوب';
    return 'مقدّم';
  }
  return status.replace(/_/g, ' ');
}

export function formatTeamPreference(pref: TeamPreference | string | undefined, locale: Locale): string {
  if (!pref) return '—';
  if (locale === 'ar') {
    if (pref === 'looking_for_team') return 'يبحث عن فريق';
    if (pref === 'open_to_join') return 'منفتح للدعوات';
    if (pref === 'already_have_team') return 'لديه فريق';
    if (pref === 'solo') return 'مشارك منفرد';
  }
  return pref.replace(/_/g, ' ');
}

export function formatAvailability(avail: AvailabilityLevel | string | undefined, locale: Locale): string {
  if (!avail) return '—';
  if (locale === 'ar') {
    if (avail === 'full_time') return 'تفرغ كامل';
    if (avail === 'part_time') return 'دوام جزئي';
    if (avail === 'weekends_only') return 'نهاية الأسبوع';
  }
  return avail.replace(/_/g, ' ');
}
