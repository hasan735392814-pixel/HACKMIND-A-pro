import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bookmark, Compass, ExternalLink, RotateCcw, Search, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useBackOverlay } from '../services/navigation/backNavigation';
import {
  approveOwnPendingRegistration,
  createNotification,
  deleteRegistration,
  listPublishedHackathons,
  listUserRegistrations,
  reapplyForHackathon,
  registerForHackathon,
  withdrawParticipantRegistration
} from '../services/firebase/firestoreService';
import { resolveEffectiveRole } from '../services/auth/rbac';
import type { Hackathon, HackathonMode, HackathonRegistration } from '../types/domain';
import {
  classifyDiscoveryViewState,
  filterPublishedHackathons,
  type DiscoveryStatusFilter
} from '../utils/discoveryUtils';
import { isDeadlinePassed } from '../utils/validation';
import {
  formatActionableError,
  indexRegistrationsByHackathon
} from '../utils/registrationResolution';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  ConfirmDialog,
  EmptyStateCard,
  INPUT_CLS,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatRegistrationStatus } from '../i18n/statusLabels';

const getBookmarkKey = (uid?: string | null): string =>
  uid ? `hackmind_bookmarked_hackathons_${uid}` : 'hackmind_bookmarked_hackathons_guest';

export function DiscoveryPage() {
  const { user, profile, isAdmin, emailVerified } = useAuth();
  const { locale, t } = useLanguage();
  const [searchParams, setSearchParams] = useSearchParams();
  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [registrations, setRegistrations] = useState<HackathonRegistration[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const urlQueryParam = searchParams.get('q') || '';
  const [syncedUrlQuery, setSyncedUrlQuery] = useState(urlQueryParam);
  const [searchQuery, setSearchQuery] = useState(urlQueryParam);
  const [modeFilter, setModeFilter] = useState<'all' | HackathonMode>('all');
  const [statusFilter, setStatusFilter] = useState<DiscoveryStatusFilter>('all');
  const [trackFilter, setTrackFilter] = useState('all');
  const [techFilter, setTechFilter] = useState('all');

  if (urlQueryParam !== syncedUrlQuery) {
    setSyncedUrlQuery(urlQueryParam);
    setSearchQuery(urlQueryParam);
  }
  const [selected, setSelected] = useState<Hackathon | null>(null);
  useBackOverlay(Boolean(selected), () => setSelected(null));
  const [preferredTrack, setPreferredTrack] = useState('');
  const [motivation, setMotivation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmWithdrawRegId, setConfirmWithdrawRegId] = useState<string | null>(null);
  const [confirmDeleteReg, setConfirmDeleteReg] = useState<HackathonRegistration | null>(null);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [bookmarks, setBookmarks] = useState<string[]>(() => {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(getBookmarkKey(null));
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active || typeof localStorage === 'undefined') return;
      try {
        const raw = localStorage.getItem(getBookmarkKey(user?.uid));
        setBookmarks(raw ? (JSON.parse(raw) as string[]) : []);
      } catch {
        setBookmarks([]);
      }
    });
    return () => {
      active = false;
    };
  }, [user?.uid]);

  const loadDiscovery = useCallback(async () => {
    const [pubResult, regResult] = await Promise.allSettled([
      listPublishedHackathons(),
      user ? listUserRegistrations(user.uid) : Promise.resolve([])
    ]);
    return { pubResult, regResult };
  }, [user]);

  const applyDiscoveryResults = useCallback(
    ({
      pubResult,
      regResult
    }: Awaited<ReturnType<typeof loadDiscovery>>) => {
      if (pubResult.status === 'fulfilled') {
        setHackathons(pubResult.value);
        setLoadError('');
      } else {
        setHackathons([]);
        setLoadError(
          formatActionableError(
            pubResult.reason,
            'Failed to load published hackathons from Firestore.'
          )
        );
      }
      if (regResult.status === 'fulfilled') {
        setRegistrations(regResult.value);
      } else {
        setRegistrations([]);
        setErrorMsg(
          formatActionableError(
            regResult.reason,
            'Failed to load your hackathon registrations from Firestore.'
          )
        );
      }
    },
    []
  );

  const refreshData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const results = await loadDiscovery();
      applyDiscoveryResults(results);
    } finally {
      setLoading(false);
    }
  }, [applyDiscoveryResults, loadDiscovery]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const results = await loadDiscovery();
        if (!active) return;
        applyDiscoveryResults(results);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [applyDiscoveryResults, loadDiscovery, emailVerified]);

  const toggleBookmark = (id: string) => {
    const key = getBookmarkKey(user?.uid);
    setBookmarks((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(key, JSON.stringify(next));
        }
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const allTechnologies = Array.from(
    new Set(hackathons.flatMap((h) => h.technologies || []))
  ).slice(0, 20);

  const allTracks = Array.from(
    new Set(hackathons.flatMap((h) => h.tracks || []))
  ).slice(0, 20);

  const filtered = filterPublishedHackathons(hackathons, {
    searchQuery,
    modeFilter,
    statusFilter,
    techFilter,
    trackFilter
  });

  const viewState = classifyDiscoveryViewState({
    loading,
    loadError,
    totalPublished: hackathons.length,
    filteredCount: filtered.length
  });

  const clearFilters = () => {
    setSearchQuery('');
    setModeFilter('all');
    setStatusFilter('all');
    setTrackFilter('all');
    setTechFilter('all');
    if (searchParams.has('q')) {
      const next = new URLSearchParams(searchParams);
      next.delete('q');
      setSearchParams(next, { replace: true });
    }
  };

  const regByHackathon = indexRegistrationsByHackathon(registrations, user?.uid);

  const formatMode = (m: HackathonMode) => {
    if (m === 'online') return t.common.online;
    if (m === 'in_person') return t.common.inPerson;
    return t.common.hybrid;
  };

  const formatStatus = (s: Hackathon['status']) => {
    if (s === 'draft') return t.common.draft;
    if (s === 'published') return t.common.published;
    if (s === 'judging') return t.common.judging;
    return t.common.completed;
  };

  const formatRegStatus = (s: HackathonRegistration['status']) => {
    if (locale === 'ar') {
      if (s === 'approved') return 'مقبول';
      if (s === 'rejected') return 'مرفوض';
      if (s === 'withdrawn') return 'منسحب';
      return 'قيد المراجعة';
    }
    return s;
  };

  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });

  const handleRegister = async (hackathon: Hackathon) => {
    if (!user) return;
    setErrorMsg('');
    setFeedback('');
    if (effectiveRole !== 'participant') {
      setErrorMsg(
        locale === 'ar'
          ? 'التسجيل كمشارك متاح لحسابات المشاركين المعتمدة فقط.'
          : 'Competition registration is restricted to participant accounts.'
      );
      return;
    }
    if (hackathon.organizerId === user.uid) {
      setErrorMsg(
        locale === 'ar'
          ? 'لا يمكن لمنظم الهاكاثون التسجيل كمشارك في الهاكاثون الذي ينظمه.'
          : 'Organizers cannot register as participants in their own hackathon.'
      );
      return;
    }
    if (!emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يرجى تأكيد بريدك الإلكتروني قبل التسجيل في الهاكاثون.'
          : 'Please verify your email address before registering.'
      );
      return;
    }
    if (isDeadlinePassed(hackathon.registrationDeadline)) {
      setErrorMsg(
        locale === 'ar'
          ? 'انتهى الموعد النهائي للتسجيل في هذا الهاكاثون.'
          : 'The registration deadline for this hackathon has passed.'
      );
      return;
    }

    const existing = regByHackathon.get(hackathon.id);
    setSubmitting(true);
    try {
      if (existing && existing.status === 'withdrawn') {
        await reapplyForHackathon(existing.id, {
          preferredTrack: preferredTrack || hackathon.tracks?.[0] || 'General',
          motivation
        });
      } else {
        await registerForHackathon({
          hackathonId: hackathon.id,
          organizerId: hackathon.organizerId,
          userId: user.uid,
          userName:
            profile?.displayName?.trim() ||
            user.displayName?.trim() ||
            user.email?.trim() ||
            'Participant',
          userTitle: profile?.title || '',
          preferredTrack: preferredTrack || hackathon.tracks?.[0] || 'General',
          motivation
        });
      }

      const isManual = hackathon.registrationApprovalMode === 'manual';
      await createNotification({
        userId: user.uid,
        type: 'registration',
        title: isManual
          ? `Registration Submitted: ${hackathon.title}`
          : `Registration Approved: ${hackathon.title}`,
        message: isManual
          ? `Your registration request for ${hackathon.title} is pending organizer review.`
          : `Your registration for ${hackathon.title} is approved and active. You can now create or join a team.`,
        link: '/app/builder'
      }).catch(() => {});

      const updatedRegs = await listUserRegistrations(user.uid);
      setRegistrations(updatedRegs);
      setFeedback(
        isManual
          ? locale === 'ar'
            ? 'تم إرسال طلب تسجيلك بنجاح! بانتظار موافقة المنظّم قبل إنشاء أو الانضمام إلى فريق.'
            : 'Registration submitted! Awaiting organizer approval before creating or joining a team.'
          : locale === 'ar'
            ? 'تم تأكيد تسجيلك والموافقة عليه تلقائياً! يمكنك الآن إنشاء فريق أو الانضمام إلى فريق.'
            : 'Registration confirmed and approved! You can now create or join a team.'
      );
      setMotivation('');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Registration failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPendingReg = async (
    reg: HackathonRegistration,
    hackathon: Hackathon
  ) => {
    if (!user) return;
    setErrorMsg('');
    setFeedback('');
    if (!emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يرجى تأكيد بريدك الإلكتروني قبل تأكيد التسجيل.'
          : 'Please verify your email address before confirming your registration.'
      );
      return;
    }
    if (isDeadlinePassed(hackathon.registrationDeadline)) {
      setErrorMsg(
        locale === 'ar'
          ? 'انتهى الموعد النهائي للتسجيل في هذا الهاكاثون.'
          : 'The registration deadline for this hackathon has passed.'
      );
      return;
    }
    setSubmitting(true);
    try {
      await approveOwnPendingRegistration(reg.id, {
        preferredTrack: reg.preferredTrack,
        motivation: reg.motivation
      });
      const updatedRegs = await listUserRegistrations(user.uid);
      setRegistrations(updatedRegs);
      setFeedback(
        locale === 'ar'
          ? 'تم تفعيل تسجيلك والموافقة عليه! يمكنك الآن إنشاء فريق أو الانضمام إلى فريق.'
          : 'Your registration is now approved! Visit Builder Workspace to create or join a team.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to confirm registration'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async (reg: HackathonRegistration) => {
    if (!user || !emailVerified) return;
    if (confirmWithdrawRegId !== reg.id) {
      setConfirmWithdrawRegId(reg.id);
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await withdrawParticipantRegistration({
        registration: reg,
        actorId: user.uid,
        actorName: profile?.displayName || user.displayName || 'Participant',
        confirmed: true
      });
      setConfirmWithdrawRegId(null);
      const updatedRegs = await listUserRegistrations(user.uid);
      setRegistrations(updatedRegs);
      setFeedback(
        locale === 'ar'
          ? 'تم سحب التسجيل بنجاح. يمكنك إعادة التقديم قبل انتهاء الموعد.'
          : 'Registration withdrawn. You can re-apply before the deadline.'
      );
    } catch (err) {
      setConfirmWithdrawRegId(null);
      setErrorMsg(formatActionableError(err, 'Failed to withdraw registration'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteReg = async (reg: HackathonRegistration) => {
    if (!user || !emailVerified) return;
    setSubmitting(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await deleteRegistration(reg.id);
      const updatedRegs = await listUserRegistrations(user.uid);
      setRegistrations(updatedRegs);
      setFeedback(locale === 'ar' ? 'تم حذف سجل التسجيل.' : 'Registration record deleted.');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to delete registration'));
    } finally {
      setSubmitting(false);
    }
  };

  const selectedReg = selected ? regByHackathon.get(selected.id) : undefined;
  const isSelectedOwnOrganizer = Boolean(user && selected && selected.organizerId === user.uid);
  const canSelfRegisterSelected = effectiveRole === 'participant' && !isSelectedOwnOrganizer;
  const canShowRegistrationForm =
    canSelfRegisterSelected && (!selectedReg || selectedReg.status === 'withdrawn');

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    modeFilter !== 'all' ||
    statusFilter !== 'all' ||
    trackFilter !== 'all' ||
    techFilter !== 'all';

  return (
    <div className="space-y-6">
      <PageHeader
        title={t.sidebar.discover}
        description={
          locale === 'ar'
            ? 'استعرض فقط الهاكاثونات المنشورة فعلياً في Firestore وسجل للمشاركة.'
            : 'Live directory of published hackathons stored in Cloud Firestore.'
        }
        icon={<Compass className="h-5 w-5" />}
      />

      {/* Filters */}
      <div className={`${CARD_CLS} p-4 space-y-3`}>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="relative lg:col-span-5">
            <Search className="h-4 w-4 text-[#3B82F6] absolute top-3.5 sm:top-2.5 start-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                locale === 'ar'
                  ? 'ابحث بالاسم أو المسار أو التقنية...'
                  : 'Search by title, track, or technology...'
              }
              className={`${INPUT_CLS} ps-9`}
            />
          </div>

          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as 'all' | HackathonMode)}
            className={`${SELECT_CLS} w-full lg:col-span-2`}
          >
            <option value="all">{t.common.all}</option>
            <option value="online">{t.common.online}</option>
            <option value="in_person">{t.common.inPerson}</option>
            <option value="hybrid">{t.common.hybrid}</option>
          </select>

          <select
            value={trackFilter}
            onChange={(e) => setTrackFilter(e.target.value)}
            className={`${SELECT_CLS} w-full lg:col-span-3`}
          >
            <option value="all">{locale === 'ar' ? 'كل المسارات / الفئات' : 'All Tracks / Categories'}</option>
            {allTracks.map((tr) => (
              <option key={tr} value={tr}>
                {tr}
              </option>
            ))}
          </select>

          <select
            value={techFilter}
            onChange={(e) => setTechFilter(e.target.value)}
            className={`${SELECT_CLS} w-full lg:col-span-2`}
          >
            <option value="all">{locale === 'ar' ? 'كل التقنيات' : 'All Technologies'}</option>
            {allTechnologies.map((tech) => (
              <option key={tech} value={tech}>
                {tech}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { value: 'all', label: locale === 'ar' ? 'الكل' : 'All Events' },
              { value: 'published', label: locale === 'ar' ? 'مفتوح' : 'Open' },
              { value: 'judging', label: locale === 'ar' ? 'قيد التحكيم' : 'Judging' },
              { value: 'completed', label: locale === 'ar' ? 'الأرشيف المكتمل' : 'Completed Archive' },
              { value: 'with_results', label: locale === 'ar' ? 'فائزون معلنون' : 'Published Winners' }
            ] as const
          ).map((item) => (
            <button
              key={item.value}
              type="button"
              onClick={() => setStatusFilter(item.value)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition border ${
                statusFilter === item.value
                  ? 'border-transparent bg-gradient-to-r from-[#2563EB] via-[#4F46E5] to-[#7C3AED] text-white shadow-[0_6px_16px_-6px_rgba(37,99,235,0.45)]'
                  : 'border-[#DBEAFE] bg-white text-[#475569] hover:bg-[#EFF6FF] hover:text-[#0F172A]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between pt-1 text-xs text-[#64748B]">
            <span className="font-mono tabular-nums">
              {locale === 'ar' ? `${filtered.length} نتيجة مطابقة` : `${filtered.length} matching event(s)`}
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 font-semibold text-[#2563EB] hover:text-[#3B82F6] hover:underline min-h-[32px]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{locale === 'ar' ? 'إعادة تعيين الفلاتر' : 'Reset filters'}</span>
            </button>
          </div>
        )}
      </div>

      {viewState === 'loading' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className={`h-56 ${CARD_CLS} animate-pulse`}
            />
          ))}
        </div>
      ) : viewState === 'permission_denied' ||
        viewState === 'network_failure' ||
        viewState === 'invalid_data' ? (
        <div className="rounded-[20px] border border-rose-200 bg-rose-50/90 p-6 space-y-3">
          <div className="text-sm font-semibold text-rose-700">
            {viewState === 'permission_denied'
              ? locale === 'ar'
                ? 'صلاحيات Firestore مرفوضة عند قراءة الهاكاثونات المنشورة.'
                : 'Firestore permission denied while reading published hackathons.'
              : viewState === 'network_failure'
                ? locale === 'ar'
                  ? 'تعذر الاتصال بقاعدة بيانات Firestore بسبب مشكلة في الشبكة.'
                  : 'Network failure while contacting Cloud Firestore.'
                : locale === 'ar'
                  ? 'تعذر قراءة بيانات الهاكاثونات أو هناك نقص في التهيئة.'
                  : 'Invalid data or incomplete Firebase configuration prevented loading hackathons.'}
          </div>
          <p className="text-xs font-mono break-all text-rose-600">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => void refreshData()}
            className="rounded-full bg-rose-600 px-4 py-2 text-xs font-semibold text-[#FFFFFF] hover:bg-rose-700"
          >
            {locale === 'ar' ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      ) : viewState === 'no_published_hackathons' ? (
        <EmptyStateCard
          icon={<Compass className="h-5 w-5" />}
          title={
            locale === 'ar'
              ? 'لا توجد هاكاثونات منشورة حالياً'
              : 'No published hackathons in Firestore yet'
          }
          description={
            locale === 'ar'
              ? 'تبقى الهاكاثونات التي لم يتم نشرها بعد (حالة المسودة) خاصة بالمنظمين والمسؤولين حتى يتم نشرها من استوديو المنظمين.'
              : 'Draft hackathons remain private to their organizer and administrators until published from Organizer Studio.'
          }
          action={
            <button type="button" onClick={() => void refreshData()} className={BTN_SECONDARY_CLS}>
              {locale === 'ar' ? 'تحديث القائمة' : 'Refresh'}
            </button>
          }
        />
      ) : viewState === 'filtered_out' ? (
        <EmptyStateCard
          icon={<Search className="h-5 w-5" />}
          title={
            locale === 'ar'
              ? 'لا توجد نتائج مطابقة للتصفية'
              : 'No published hackathons match your filters'
          }
          description={
            locale === 'ar'
              ? `يوجد ${hackathons.length} هاكاثون منشور، ولكن التصفية الحالية تستبعدها.`
              : `${hackathons.length} published hackathon(s) exist, but none match your active filters.`
          }
          action={
            <button type="button" onClick={clearFilters} className={BTN_PRIMARY_CLS}>
              {locale === 'ar' ? 'إعادة تعيين الفلاتر' : 'Reset filters'}
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((h) => {
            const existingReg = regByHackathon.get(h.id);
            const isSaved = bookmarks.includes(h.id);
            const closed = isDeadlinePassed(h.registrationDeadline);
            return (
              <div
                key={h.id}
                className={`${CARD_CLS} p-5 sm:p-6 flex flex-col justify-between space-y-4 transition-all hover:border-[#3B82F6]`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2 text-xs text-[#64748B]">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <StatusChip tone="accent">{formatMode(h.mode)}</StatusChip>
                      <StatusChip tone={h.status === 'published' ? 'success' : 'info'}>
                        {formatStatus(h.status)}
                      </StatusChip>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleBookmark(h.id)}
                      aria-label={locale === 'ar' ? 'حفظ الهاكاثون' : 'Bookmark hackathon'}
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition ${
                        isSaved
                          ? 'bg-gradient-to-r from-[#3B82F6] to-[#4F46E5] text-[#FFFFFF] shadow-sm'
                          : 'text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#2563EB]'
                      }`}
                    >
                      <Bookmark className="h-4 w-4" fill={isSaved ? 'currentColor' : 'none'} />
                    </button>
                  </div>

                  <h3 className="font-display text-lg font-semibold text-[#0F172A] leading-snug">
                    <Link
                      to={`/app/hackathons/${h.id}`}
                      className="hover:text-[#3B82F6] transition"
                    >
                      {h.title}
                    </Link>
                  </h3>
                  <p className="text-sm text-[#64748B] line-clamp-3 leading-relaxed">
                    {h.tagline || h.description}
                  </p>

                  {h.tracks && h.tracks.length > 0 && (
                    <div className="text-xs text-[#64748B] pt-0.5 truncate">
                      {h.tracks.slice(0, 3).join(' · ')}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#DBEAFE] flex items-center justify-between gap-2">
                  <span className="text-xs text-[#64748B] truncate">
                    {existingReg
                      ? locale === 'ar'
                        ? `الحالة: ${formatRegistrationStatus(existingReg.status, locale)}`
                        : `Registered (${formatRegStatus(existingReg.status)})`
                      : closed
                        ? locale === 'ar'
                          ? 'التسجيل مغلق'
                          : 'Registration Closed'
                        : locale === 'ar'
                          ? `الحد الأقصى للفريق: ${h.maxTeamSize}`
                          : `Max team: ${h.maxTeamSize}`}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {h.resultsPublished && (
                      <Link
                        to={`/hackathons/${h.id}/winners`}
                        className={BTN_SECONDARY_CLS}
                      >
                        {locale === 'ar' ? 'الفائزون' : 'Winners'}
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(h);
                        setPreferredTrack(existingReg?.preferredTrack || h.tracks?.[0] || '');
                        setMotivation(existingReg?.motivation || '');
                        setConfirmWithdrawRegId(null);
                        setFeedback('');
                        setErrorMsg('');
                      }}
                      className={BTN_PRIMARY_CLS}
                    >
                      {locale === 'ar' ? 'عرض التفاصيل' : 'Details'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Details & Registration Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F172A]/40 p-0 sm:p-4 overflow-y-auto backdrop-blur-sm">
          <div className={`${CARD_CLS} max-w-2xl w-full rounded-t-[20px] sm:rounded-[20px] p-5 sm:p-6 space-y-5 sm:my-8 max-h-[92dvh] overflow-y-auto shadow-2xl`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-[#64748B]">
                  {selected.organizerName} · {formatMode(selected.mode)} ·{' '}
                  {selected.location || t.common.online}
                </p>
                <h2 className="font-display text-xl font-bold text-[#0F172A] mt-1">
                  {selected.title}
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={`/app/hackathons/${selected.id}`}
                  className={BTN_SECONDARY_CLS}
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#3B82F6]" />
                  <span>{locale === 'ar' ? 'صفحة الفعالية' : 'Full Page'}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmWithdrawRegId(null);
                    setSelected(null);
                  }}
                  aria-label={t.common.close}
                  className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-xl text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-[#64748B] whitespace-pre-line">
              {selected.description}
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3">
                <div className="text-[#64748B]">{locale === 'ar' ? 'البداية' : 'Start'}</div>
                <div className="font-mono mt-1 tabular-nums text-[#0F172A]">{selected.startDate || 'TBD'}</div>
              </div>
              <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3">
                <div className="text-[#64748B]">{locale === 'ar' ? 'النهاية' : 'End'}</div>
                <div className="font-mono mt-1 tabular-nums text-[#0F172A]">{selected.endDate || 'TBD'}</div>
              </div>
              <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3">
                <div className="text-[#64748B]">
                  {locale === 'ar' ? 'إغلاق التسجيل' : 'Reg Deadline'}
                </div>
                <div className="font-mono mt-1 tabular-nums text-[#0F172A]">
                  {selected.registrationDeadline || (locale === 'ar' ? 'مفتوح' : 'Open')}
                </div>
              </div>
              <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3">
                <div className="text-[#64748B]">
                  {locale === 'ar' ? 'موعد التسليم' : 'Submission Due'}
                </div>
                <div className="font-mono mt-1 tabular-nums text-[#2563EB]">
                  {selected.submissionDeadline || (locale === 'ar' ? 'مفتوح' : 'Open')}
                </div>
              </div>
            </div>

            {(selected.prizes?.length > 0 || selected.eligibility || selected.rules) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {selected.prizes?.length > 0 && (
                  <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3 space-y-1">
                    <div className="font-semibold text-[#4F46E5]">
                      {locale === 'ar' ? 'الجوائز' : 'Prizes'}
                    </div>
                    <p className="text-[#64748B]">
                      {selected.prizes.join(' · ')}
                    </p>
                  </div>
                )}
                {selected.eligibility && (
                  <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3 space-y-1">
                    <div className="font-semibold text-[#0F172A]">
                      {locale === 'ar' ? 'شروط الأهلية' : 'Eligibility'}
                    </div>
                    <p className="text-[#64748B]">{selected.eligibility}</p>
                  </div>
                )}
                {selected.rules && (
                  <div className="sm:col-span-2 rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3 space-y-1">
                    <div className="font-semibold text-[#0F172A]">
                      {locale === 'ar' ? 'القواعد' : 'Competition Rules'}
                    </div>
                    <p className="text-[#64748B] whitespace-pre-line">
                      {selected.rules}
                    </p>
                  </div>
                )}
              </div>
            )}

            {selected.rubric && selected.rubric.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  {locale === 'ar' ? 'معايير التحكيم' : 'Judging Rubric'}
                </h3>
                <div className="divide-y divide-[#DBEAFE] rounded-xl border border-[#DBEAFE] bg-[#EFF6FF]">
                  {selected.rubric.map((r) => (
                    <div key={r.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-[#0F172A]">{r.name}</div>
                        <div className="text-[#64748B]">{r.description}</div>
                      </div>
                      <span className="font-mono font-semibold tabular-nums text-[#2563EB]">
                        {r.weight}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
            {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

            {selectedReg && (
              <div className="rounded-xl border border-[#60A5FA] bg-[#DBEAFE]/60 p-3 text-xs font-medium text-[#0F172A] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1.5">
                    <span>
                      {selectedReg.status === 'approved'
                        ? locale === 'ar'
                          ? 'تمت الموافقة على تسجيلك! يمكنك الآن الانتقال لمساحة البناء أو الفرق أو التسليم.'
                          : 'Your registration is approved! Jump straight to your Builder Workspace, Teams, or Submissions.'
                        : selectedReg.status === 'rejected'
                          ? locale === 'ar'
                            ? 'تم رفض طلب التسجيل الخاص بك لهذا الهاكاثون.'
                            : 'Your registration for this hackathon was declined by the organizer.'
                          : selectedReg.status === 'withdrawn'
                            ? locale === 'ar'
                              ? 'لقد قمت بسحب تسجيلك. يمكنك إعادة التقديم قبل الموعد النهائي أو حذف السجل.'
                              : 'You withdrew this registration. You may re-apply below before the deadline or delete the record.'
                            : selected.registrationApprovalMode === 'manual'
                              ? locale === 'ar'
                                ? 'طلب تسجيلك بانتظار مراجعة وموافقة المنظّم قبل تمكين إنشاء أو الانضمام إلى فريق.'
                                : 'Your registration is awaiting organizer approval before you can create or join a team.'
                              : locale === 'ar'
                                ? 'تسجيلك قيد الانتظار حالياً. يمكنك تأكيده وتفعيله فوراً لإنشاء أو الانضمام إلى فريق.'
                                : 'Your registration is still pending. Confirm below to activate it immediately for team creation and joining.'}
                    </span>
                    {selectedReg.status === 'approved' && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Link
                          to="/app/builder"
                          className="rounded-full bg-gradient-to-r from-[#3B82F6] to-[#4F46E5] px-3 py-1 text-[11px] font-semibold text-[#FFFFFF] hover:brightness-110"
                        >
                          {locale === 'ar' ? 'مساحة البناء' : 'Builder Workspace'}
                        </Link>
                        <Link
                          to="/app/teams"
                          className="rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-3 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-[#EFF6FF]"
                        >
                          {locale === 'ar' ? 'الفرق' : 'Teams'}
                        </Link>
                        <Link
                          to="/app/submissions"
                          className="rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-3 py-1 text-[11px] font-semibold text-[#0F172A] hover:bg-[#EFF6FF]"
                        >
                          {locale === 'ar' ? 'التسليمات' : 'Submissions'}
                        </Link>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedReg.status === 'pending' &&
                      selected.registrationApprovalMode !== 'manual' &&
                      emailVerified &&
                      !isDeadlinePassed(selected.registrationDeadline) && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleConfirmPendingReg(selectedReg, selected)}
                          className="rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-3 py-1 text-[11px] font-semibold text-[#FFFFFF] hover:brightness-110 disabled:opacity-50"
                        >
                          {locale === 'ar' ? 'تأكيد وتفعيل' : 'Confirm & Activate'}
                        </button>
                      )}
                    {(selectedReg.status === 'pending' || selectedReg.status === 'approved') &&
                      confirmWithdrawRegId !== selectedReg.id && (
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => setConfirmWithdrawRegId(selectedReg.id)}
                          className="rounded-full border border-[#7C3AED]/35 bg-[#FFFFFF] px-3 py-1 text-[11px] font-semibold text-[#7C3AED] hover:bg-[#EDE9FE]/60"
                        >
                          {locale === 'ar' ? 'سحب التسجيل' : 'Withdraw'}
                        </button>
                      )}
                    {(selectedReg.status === 'pending' || selectedReg.status === 'withdrawn') && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => setConfirmDeleteReg(selectedReg)}
                        className="rounded-full border border-rose-300 bg-[#FFFFFF] px-3 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        {t.common.delete}
                      </button>
                    )}
                  </div>
                </div>
                {confirmWithdrawRegId === selectedReg.id && (
                  <div className="rounded-2xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-3 text-[11px] text-[#4C1D95] flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {selectedReg.status === 'approved'
                        ? locale === 'ar'
                          ? 'تأكيد سحب التسجيل المقبول؟ ستفقد أهلية إنشاء أو الانضمام إلى فريق حتى إعادة التقديم قبل انتهاء الموعد.'
                          : 'Confirm withdrawing this approved registration? You will lose team creation/joining eligibility until you re-apply before the deadline.'
                        : locale === 'ar'
                          ? 'تأكيد سحب طلب التسجيل قيد المراجعة؟'
                          : 'Confirm withdrawing your pending registration?'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleWithdraw(selectedReg)}
                        className="rounded-full bg-[#7C3AED] px-3 py-1 font-semibold text-[#FFFFFF] hover:bg-[#6D28D9] disabled:opacity-50"
                      >
                        {locale === 'ar' ? 'تأكيد السحب' : 'Confirm Withdraw'}
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => setConfirmWithdrawRegId(null)}
                        className="rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-3 py-1 font-semibold text-[#0F172A] hover:bg-[#EFF6FF]"
                      >
                        {t.common.cancel}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!canSelfRegisterSelected && !selectedReg && (
              <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3.5 text-xs text-[#64748B] flex flex-wrap items-center justify-between gap-2">
                <span>
                  {isSelectedOwnOrganizer
                    ? locale === 'ar'
                      ? 'بصفتك منظّم هذا الهاكاثون، لا يمكنك التسجيل كمشارك منافس في فعاليتك.'
                      : 'As the organizer of this hackathon, you cannot register as a competitor.'
                    : locale === 'ar'
                      ? 'التسجيل كمشارك متاح لحسابات المشاركين المعتمدين فقط.'
                      : 'Competition registration is reserved for participant builder accounts.'}
                </span>
                {isSelectedOwnOrganizer && (
                  <Link to="/app/organizer" className={BTN_PRIMARY_CLS}>
                    {locale === 'ar' ? 'استوديو المنظمين' : 'Organizer Studio'}
                  </Link>
                )}
              </div>
            )}

            {canShowRegistrationForm && (
              <div className="space-y-3 border-t border-[#DBEAFE] pt-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#64748B] mb-1">
                      {locale === 'ar' ? 'المسار المفضل' : 'Preferred Track'}
                    </label>
                    {selected.tracks && selected.tracks.length > 0 ? (
                      <select
                        value={preferredTrack}
                        onChange={(e) => setPreferredTrack(e.target.value)}
                        className={`${SELECT_CLS} w-full`}
                      >
                        {selected.tracks.map((tr) => (
                          <option key={tr} value={tr}>
                            {tr}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={preferredTrack}
                        onChange={(e) => setPreferredTrack(e.target.value)}
                        className={INPUT_CLS}
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#64748B] mb-1">
                      {locale === 'ar' ? 'ملاحظة أو فكرة أولية' : 'Project Goal / Motivation'}
                    </label>
                    <input
                      type="text"
                      maxLength={500}
                      value={motivation}
                      onChange={(e) => setMotivation(e.target.value)}
                      className={INPUT_CLS}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className={BTN_SECONDARY_CLS}
                  >
                    {t.common.close}
                  </button>
                  <button
                    type="button"
                    disabled={submitting || isDeadlinePassed(selected.registrationDeadline)}
                    onClick={() => void handleRegister(selected)}
                    className={BTN_PRIMARY_CLS}
                  >
                    {submitting
                      ? t.common.loading
                      : selectedReg?.status === 'withdrawn'
                        ? locale === 'ar'
                          ? 'إعادة التقديم'
                          : 'Re-apply Now'
                        : locale === 'ar'
                          ? 'تأكيد التسجيل'
                          : 'Register Now'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteReg)}
        tone="danger"
        busy={submitting}
        title={locale === 'ar' ? 'حذف سجل التسجيل' : 'Delete Registration Record'}
        description={
          locale === 'ar'
            ? 'هل أنت متأكد من حذف سجل التسجيل هذا نهائياً؟'
            : 'Are you sure you want to permanently delete this registration record?'
        }
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        onCancel={() => setConfirmDeleteReg(null)}
        onConfirm={() => {
          const target = confirmDeleteReg;
          setConfirmDeleteReg(null);
          if (target) {
            void handleDeleteReg(target);
          }
        }}
      />
    </div>
  );
}
