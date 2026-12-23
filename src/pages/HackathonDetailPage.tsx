import { useCallback, useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useBackOverlay } from '../services/navigation/backNavigation';
import {
  approveOwnPendingRegistration,
  getHackathonById,
  getHackathonResults,
  listUserRegistrations,
  registerForHackathon,
  withdrawParticipantRegistration,
  reapplyForHackathon,
  createNotification
} from '../services/firebase/firestoreService';
import type { Hackathon, HackathonRegistration, HackathonResults } from '../types/domain';
import { isDeadlinePassed } from '../utils/validation';
import { formatActionableError } from '../utils/registrationResolution';
import {
  Clock,
  Globe,
  MapPin,
  Trophy,
  Users,
  Award,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  Send,
  Layers,
  Sparkles,
  FileText,
  Search
} from 'lucide-react';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  ConfirmDialog,
  INPUT_CLS,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { resolveEffectiveRole } from '../services/auth/rbac';

const LEADERBOARD_PAGE_SIZE = 15;

export function HackathonDetailPage() {
  const { hackathonId } = useParams<{ hackathonId: string }>();
  const { user, profile, isAdmin, emailVerified } = useAuth();
  const { locale, t } = useLanguage();
  const isRtl = locale === 'ar';
  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });

  const [hackathon, setHackathon] = useState<Hackathon | null>(null);
  const [registration, setRegistration] = useState<HackathonRegistration | null>(null);
  const [resultsDoc, setResultsDoc] = useState<HackathonResults | null>(null);
  const [leaderboardSearch, setLeaderboardSearch] = useState('');
  const [leaderboardPage, setLeaderboardPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [feedback, setFeedback] = useState('');

  // Registration modal / form state
  const [preferredTrack, setPreferredTrack] = useState('');
  const [motivation, setMotivation] = useState('');
  const [showRegForm, setShowRegForm] = useState(false);
  useBackOverlay(showRegForm, () => setShowRegForm(false));
  const [showWithdrawConfirm, setShowWithdrawConfirm] = useState(false);

  const fetchHackathonDetails = useCallback(async () => {
    if (!hackathonId) {
      return {
        h: null as Hackathon | null,
        found: null as HackathonRegistration | null,
        publishedResults: null as HackathonResults | null,
        warning: ''
      };
    }
    const warnings: string[] = [];
    const [h, regs] = await Promise.all([
      getHackathonById(hackathonId).catch((err) => {
        const msg = formatActionableError(err, '');
        if (msg.toLowerCase().includes('missing or insufficient permissions')) {
          return null;
        }
        throw err;
      }),
      user
        ? listUserRegistrations(user.uid).catch((err) => {
            warnings.push(
              formatActionableError(
                err,
                'Failed to verify your registration status for this hackathon.'
              )
            );
            return [] as HackathonRegistration[];
          })
        : Promise.resolve([])
    ]);
    let publishedResults: HackathonResults | null = null;
    if (h?.resultsPublished) {
      publishedResults = await getHackathonResults(h.id).catch((err) => {
        warnings.push(
          formatActionableError(err, 'Failed to load published competition rankings.')
        );
        return null;
      });
    }
    const found = h ? regs.find((r) => r.hackathonId === h.id) || null : null;
    return {
      h,
      found,
      publishedResults,
      warning: Array.from(new Set(warnings)).join(' · ')
    };
  }, [hackathonId, user]);

  const reloadData = useCallback(async () => {
    if (!hackathonId) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const { h, found, publishedResults, warning } = await fetchHackathonDetails();
      setHackathon(h);
      setRegistration(found);
      setResultsDoc(publishedResults);
      setLeaderboardPage(1);
      if (warning) {
        setErrorMsg(warning);
      }
      if (h?.tracks && h.tracks.length > 0) {
        setPreferredTrack((prev) => prev || h.tracks[0]);
      }
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to load hackathon details'));
    } finally {
      setLoading(false);
    }
  }, [fetchHackathonDetails, hackathonId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { h, found, publishedResults, warning } = await fetchHackathonDetails();
        if (!active) return;
        setHackathon(h);
        setRegistration(found);
        setResultsDoc(publishedResults);
        setLeaderboardPage(1);
        if (h?.tracks && h.tracks.length > 0) {
          setPreferredTrack((prev) => prev || h.tracks[0]);
        }
        setErrorMsg(warning);
      } catch (err) {
        if (!active) return;
        setErrorMsg(formatActionableError(err, 'Failed to load hackathon details'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchHackathonDetails]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hackathon || !user) return;
    if (!emailVerified) {
      setErrorMsg(
        isRtl
          ? 'يلزم تأكيد البريد الإلكتروني أولاً قبل التسجيل في الهاكاثون.'
          : 'Please verify your email address before registering for a hackathon.'
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const resolvedTrack = preferredTrack.trim() || hackathon.tracks?.[0] || 'General';
      await registerForHackathon({
        hackathonId: hackathon.id,
        organizerId: hackathon.organizerId,
        userId: user.uid,
        userName: profile?.displayName || user.displayName || 'Participant',
        userTitle: profile?.title || 'Builder',
        preferredTrack: resolvedTrack,
        motivation: motivation.trim()
      });

      const isManual = hackathon.registrationApprovalMode === 'manual';
      await createNotification({
        userId: user.uid,
        type: 'registration',
        title: isManual
          ? isRtl
            ? 'تم استلام طلب التسجيل في الهاكاثون'
            : 'Hackathon Registration Submitted'
          : isRtl
            ? 'تأكيد التسجيل في الهاكاثون'
            : 'Hackathon Registration Confirmed',
        message: isManual
          ? isRtl
            ? `تم استلام طلبك في ${hackathon.title} وهو بانتظار موافقة المنظّم.`
            : `Your registration request for ${hackathon.title} is pending organizer review.`
          : isRtl
            ? `تم تسجيلك في ${hackathon.title}.`
            : `You registered for ${hackathon.title}.`,
        link: `/app/hackathons/${hackathon.id}`
      }).catch(() => {});

      setFeedback(
        isManual
          ? isRtl
            ? 'تم إرسال طلب التسجيل! بانتظار مراجعة وموافقة المنظّم.'
            : 'Registration request submitted! Awaiting organizer approval.'
          : isRtl
            ? 'تم تسجيلك بنجاح في الهاكاثون!'
            : 'Registered successfully for the hackathon!'
      );
      setShowRegForm(false);
      await reloadData();
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Registration failed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdraw = async () => {
    if (!registration || !user) return;
    if (!emailVerified) {
      setErrorMsg(
        isRtl
          ? 'يلزم تأكيد البريد الإلكتروني أولاً لتحديث التسجيل.'
          : 'Please verify your email address before updating your registration.'
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      await withdrawParticipantRegistration({
        registration,
        actorId: user.uid,
        actorName: profile?.displayName || user.displayName || 'Participant',
        confirmed: true
      });
      setFeedback(isRtl ? 'تم سحب تسجيلك من الهاكاثون.' : 'Registration withdrawn.');
      await reloadData();
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to withdraw registration'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReapply = async () => {
    if (!registration || !user || !hackathon) return;
    if (!emailVerified) {
      setErrorMsg(
        isRtl
          ? 'يلزم تأكيد البريد الإلكتروني أولاً لإعادة تفعيل التسجيل.'
          : 'Please verify your email address before re-activating your registration.'
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      await reapplyForHackathon(registration.id, {
        preferredTrack:
          preferredTrack.trim() ||
          registration.preferredTrack ||
          hackathon.tracks?.[0] ||
          'General',
        motivation: motivation.trim() || registration.motivation || ''
      });
      const isManual = hackathon.registrationApprovalMode === 'manual';
      setFeedback(
        isManual
          ? isRtl
            ? 'تمت إعادة إرسال طلب التسجيل للمنظّم للمراجعة.'
            : 'Registration re-submitted for organizer approval.'
          : isRtl
            ? 'تم إعادة تفعيل تسجيلك بنجاح.'
            : 'Registration re-activated successfully.'
      );
      await reloadData();
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to re-activate registration'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPending = async () => {
    if (!registration || !user || !hackathon) return;
    if (!emailVerified) {
      setErrorMsg(
        isRtl
          ? 'يلزم تأكيد البريد الإلكتروني أولاً لتفعيل التسجيل.'
          : 'Please verify your email address before confirming your registration.'
      );
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      await approveOwnPendingRegistration(registration.id, {
        preferredTrack:
          preferredTrack.trim() ||
          registration.preferredTrack ||
          hackathon.tracks?.[0] ||
          'General',
        motivation: motivation.trim() || registration.motivation || ''
      });
      setFeedback(isRtl ? 'تم تأكيد وتفعيل تسجيلك بنجاح.' : 'Registration confirmed and activated.');
      await reloadData();
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to confirm registration'));
    } finally {
      setSubmitting(false);
    }
  };

  const BackArrow = isRtl ? ArrowRight : ArrowLeft;

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-3 text-[#64748B]">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#3B82F6] border-t-transparent" />
          <span className="text-sm font-medium">{isRtl ? 'جارٍ تحميل الهاكاثون...' : 'Loading hackathon details...'}</span>
        </div>
      </div>
    );
  }

  if (!hackathon) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <AlertCircle className="mx-auto h-12 w-12 text-[#64748B]" />
        <h2 className="mt-4 text-xl font-bold text-[#0F172A] font-display">
          {isRtl ? 'لم يتم العثور على الهاكاثون' : 'Hackathon Not Found'}
        </h2>
        <p className="mt-2 text-sm text-[#64748B]">
          {isRtl
            ? 'الهاكاثون المطلوب غير متاح أو لم يتم نشره بعد.'
            : 'The requested hackathon may be private, draft, or does not exist.'}
        </p>
        <Link
          to="/app/discover"
          className={`mt-6 ${BTN_PRIMARY_CLS}`}
        >
          <BackArrow className="h-4 w-4" />
          <span>{isRtl ? 'العودة للدليل' : 'Back to Directory'}</span>
        </Link>
      </div>
    );
  }

  const isRegClosed = isDeadlinePassed(hackathon.registrationDeadline || '');
  const isSubClosed = isDeadlinePassed(hackathon.submissionDeadline || '');
  const isManualApproval = hackathon.registrationApprovalMode === 'manual';
  const isApproved = registration?.status === 'approved';
  const isPending = registration?.status === 'pending';
  const isRejected = registration?.status === 'rejected';
  const isWithdrawn = registration?.status === 'withdrawn';
  const localizedMode =
    hackathon.mode === 'online'
      ? t.common.online
      : hackathon.mode === 'in_person'
        ? t.common.inPerson
        : t.common.hybrid;
  const localizedStatus =
    hackathon.status === 'published'
      ? t.common.published
      : hackathon.status === 'judging'
        ? t.common.judging
        : hackathon.status === 'completed'
          ? t.common.completed
          : t.common.draft;

  const isOwnOrganizer = Boolean(user && hackathon.organizerId === user.uid);
  const canSelfRegister = effectiveRole === 'participant' && !isOwnOrganizer;

  return (
    <div className="space-y-8">
      {/* Back link */}
      <div>
        <Link
          to="/app/discover"
          className="inline-flex items-center gap-2 text-xs font-semibold text-[#64748B] hover:text-[#0F172A] transition"
        >
          <BackArrow className="h-4 w-4 text-[#3B82F6]" />
          <span>{isRtl ? 'العودة إلى دليل الهاكاثونات' : 'Back to Hackathons Directory'}</span>
        </Link>
      </div>

      {/* Draft Preview Notice */}
      {hackathon.status === 'draft' && (
        <StatusAlert
          tone="warning"
          action={
            isOwnOrganizer || effectiveRole === 'admin' ? (
              <Link
                to="/app/organizer"
                className="inline-flex items-center justify-center rounded-full bg-gradient-to-r from-[#4F46E5] to-[#7C3AED] px-3.5 py-2 min-h-[40px] sm:min-h-[34px] text-xs font-semibold text-[#FFFFFF] hover:brightness-110 shadow-sm"
              >
                {isRtl ? 'فتح استوديو المنظمين' : 'Open Organizer Studio'}
              </Link>
            ) : undefined
          }
        >
          {isRtl
            ? 'هذا الهاكاثون لا يزال في وضع المسودة (خاص بالمنظم والمسؤولين) حتى يتم نشره.'
            : 'This hackathon is currently in draft mode and visible only to its organizer and admins.'}
        </StatusAlert>
      )}

      {/* Notifications */}
      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}

      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {/* Hero Header Card */}
      <div className={`relative overflow-hidden rounded-[20px] ${CARD_CLS}`}>
        {/* Cover banner */}
        <div className="h-48 w-full bg-gradient-to-br from-[#DBEAFE] via-[#EFF6FF] to-[#E0E7FF] border-b border-[#DBEAFE] relative flex items-end p-6">
          <div className="pointer-events-none absolute -top-16 -end-16 h-56 w-56 rounded-full bg-[#4F46E5]/15 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-16 -start-16 h-56 w-56 rounded-full bg-[#3B82F6]/15 blur-3xl" />
          {hackathon.coverImageUrl && (
            <img
              src={hackathon.coverImageUrl}
              alt={hackathon.title}
              className="absolute inset-0 h-full w-full object-cover opacity-20"
            />
          )}
          <div className="relative z-10 flex flex-wrap items-center gap-2">
            <span className="rounded-lg bg-[#FFFFFF]/95 border border-[#DBEAFE] px-2.5 py-1 text-xs font-bold text-[#0F172A] backdrop-blur uppercase tracking-wider shadow-xs">
              {localizedMode}
            </span>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                hackathon.status === 'published'
                  ? 'bg-[#EFF6FF] text-[#2563EB] border border-[#38BDF8]/45'
                  : hackathon.status === 'judging'
                    ? 'bg-[#EDE9FE] text-[#7C3AED] border border-[#7C3AED]/30'
                    : 'bg-[#DBEAFE] text-[#2563EB] border border-[#60A5FA]/40'
              }`}
            >
              {localizedStatus}
            </span>
            {hackathon.resultsPublished && (
              <span className="rounded-lg bg-gradient-to-r from-[#3B82F6] to-[#4F46E5] px-2.5 py-1 text-xs font-bold text-[#FFFFFF] shadow-sm">
                {isRtl ? 'النتائج معلنة' : 'Results Published'}
              </span>
            )}
          </div>
        </div>

        {/* Content & Action Bar */}
        <div className="p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="space-y-2 max-w-3xl">
              <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl font-display">
                {hackathon.title}
              </h1>
              {hackathon.tagline && (
                <p className="text-base font-medium text-[#64748B]">
                  {hackathon.tagline}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#64748B] pt-2">
                <span className="flex items-center gap-1.5">
                  <Globe className="h-4 w-4 text-[#3B82F6]" />
                  <span>{hackathon.organizerName || 'Organizer'}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <MapPin className="h-4 w-4 text-[#3B82F6]" />
                  <span>{hackathon.location || 'Global Remote'}</span>
                </span>
                <span className="flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-[#3B82F6]" />
                  <span>
                    {isRtl ? 'الفريق كحد أقصى:' : 'Max Team:'} {hackathon.maxTeamSize || 4}
                  </span>
                </span>
              </div>
            </div>

            {/* Registration status badge / action */}
            <div className="w-full sm:w-auto rounded-[20px] border border-[#DBEAFE] bg-white/75 backdrop-blur-md p-5 sm:min-w-[270px]">
              {!emailVerified && user && (
                <div className="mb-3 rounded-xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 px-3 py-2 text-[11px] font-medium text-[#4C1D95]">
                  {isRtl
                    ? 'قم بتأكيد بريدك الإلكتروني لتفعيل التسجيل أو تعديله.'
                    : 'Verify your email address to register or update participation.'}
                </div>
              )}
              {isApproved ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-[#2563EB] font-bold text-sm">
                    <CheckCircle2 className="h-5 w-5" />
                    <span>{isRtl ? 'أنت مسجل في هذا الهاكاثون' : 'Registered & Confirmed'}</span>
                  </div>
                  <div className="flex flex-col gap-2 pt-1">
                    <Link
                      to="/app/builder"
                      className={`${BTN_PRIMARY_CLS} w-full`}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      <span>{isRtl ? 'مساحة بناء المشروع' : 'Builder Workspace'}</span>
                    </Link>
                    <Link
                      to="/app/teams"
                      className={`${BTN_SECONDARY_CLS} w-full`}
                    >
                      <Users className="h-3.5 w-3.5 text-[#3B82F6]" />
                      <span>{isRtl ? 'تشكيل أو الانضمام لفريق' : 'Teams & Teammates'}</span>
                    </Link>
                    <Link
                      to="/app/submissions"
                      className={`${BTN_SECONDARY_CLS} w-full`}
                    >
                      <Send className="h-3.5 w-3.5 text-[#3B82F6]" />
                      <span>{isRtl ? 'تسليم المشروع' : 'Project Submission'}</span>
                    </Link>
                  </div>
                  <button
                    type="button"
                    disabled={submitting || !emailVerified}
                    onClick={() => setShowWithdrawConfirm(true)}
                    className="w-full min-h-[36px] text-center text-[11px] text-[#64748B] hover:text-rose-600 disabled:opacity-50 transition pt-1"
                  >
                    {isRtl ? 'سحب التسجيل' : 'Withdraw Registration'}
                  </button>
                </div>
              ) : isPending ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-[#7C3AED] font-bold text-sm">
                    <Clock className="h-5 w-5" />
                    <span>
                      {isManualApproval
                        ? isRtl
                          ? 'بانتظار موافقة المنظّم'
                          : 'Awaiting Organizer Approval'
                        : isRtl
                          ? 'التسجيل قيد الانتظار'
                          : 'Registration Pending'}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B]">
                    {isManualApproval
                      ? isRtl
                        ? 'يتطلب هذا الهاكاثون مراجعة المنظّم لطلب التسجيل قبل تمكين إنشاء أو الانضمام إلى فريق.'
                        : 'This hackathon requires organizer approval before you can create or join a team.'
                      : isRtl
                        ? 'قم بتأكيد وتفعيل تسجيلك لتتمكن من إنشاء أو الانضمام إلى فريق.'
                        : 'Confirm and activate your registration to create or join a team.'}
                  </p>
                  {!isManualApproval && (
                    <button
                      type="button"
                      disabled={submitting || isRegClosed || !emailVerified || hackathon.status !== 'published'}
                      onClick={() => void handleConfirmPending()}
                      className="w-full min-h-[44px] sm:min-h-[38px] rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-4 py-2.5 text-xs font-semibold text-[#FFFFFF] shadow-sm hover:brightness-110 disabled:opacity-50 transition"
                    >
                      {isRtl ? 'تأكيد وتفعيل التسجيل' : 'Confirm & Activate'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={submitting || !emailVerified}
                    onClick={() => setShowWithdrawConfirm(true)}
                    className="w-full min-h-[36px] text-center text-[11px] text-[#64748B] hover:text-rose-600 disabled:opacity-50 transition pt-1"
                  >
                    {isRtl ? 'سحب الطلب' : 'Withdraw Request'}
                  </button>
                </div>
              ) : isRejected ? (
                <div className="space-y-2 text-center py-2">
                  <AlertCircle className="mx-auto h-5 w-5 text-rose-600" />
                  <div className="text-xs font-bold text-rose-700">
                    {isRtl ? 'تم رفض طلب التسجيل' : 'Registration Declined'}
                  </div>
                  <p className="text-[11px] text-[#64748B]">
                    {isRtl
                      ? 'قام منظم الهاكاثون برفض هذا التسجيل ولا يمكن إعادة إرساله.'
                      : 'This registration was declined by the organizer and cannot be re-submitted.'}
                  </p>
                  <Link to="/app/discover" className={`${BTN_SECONDARY_CLS} w-full mt-1`}>
                    <span>{isRtl ? 'استكشاف هاكاثونات أخرى' : 'Explore Other Hackathons'}</span>
                  </Link>
                </div>
              ) : isWithdrawn ? (
                <div className="space-y-3">
                  <div className="text-xs text-[#64748B]">
                    {isRtl ? 'لقد قمت بسحب تسجيلك سابقاً.' : 'You previously withdrew your registration.'}
                  </div>
                  <button
                    type="button"
                    disabled={submitting || isRegClosed || !emailVerified || hackathon.status !== 'published'}
                    onClick={() => void handleReapply()}
                    className={`${BTN_PRIMARY_CLS} w-full`}
                  >
                    {isRtl ? 'إعادة التسجيل' : 'Re-activate Registration'}
                  </button>
                </div>
              ) : isRegClosed ? (
                <div className="text-center py-2">
                  <Clock className="mx-auto h-5 w-5 text-[#7C3AED] mb-1" />
                  <span className="text-xs font-bold text-[#0F172A]">
                    {isRtl ? 'انتهت فترة التسجيل' : 'Registration Closed'}
                  </span>
                </div>
              ) : hackathon.status !== 'published' ? (
                <div className="text-center py-2 space-y-1">
                  <Clock className="mx-auto h-5 w-5 text-[#3B82F6] mb-1" />
                  <div className="text-xs font-bold text-[#0F172A]">
                    {hackathon.status === 'judging'
                      ? isRtl
                        ? 'الهاكاثون في مرحلة التحكيم'
                        : 'Judging in Progress'
                      : hackathon.status === 'completed'
                        ? isRtl
                          ? 'انتهى الهاكاثون'
                          : 'Competition Completed'
                        : isRtl
                          ? 'مسودة غير منشورة'
                          : 'Draft Preview'}
                  </div>
                  <p className="text-[11px] text-[#64748B]">
                    {isRtl
                      ? 'التسجيل متاح فقط عندما تكون حالة الهاكاثون منشورة.'
                      : 'Registration is only open while the hackathon status is published.'}
                  </p>
                </div>
              ) : isOwnOrganizer ? (
                <div className="space-y-3">
                  <StatusChip tone="accent">
                    {isRtl ? 'منظّم هذا الهاكاثون' : 'Event Organizer'}
                  </StatusChip>
                  <p className="text-xs text-[#64748B]">
                    {isRtl
                      ? 'لا يمكن لمنظّم الهاكاثون التسجيل كمنافس في الفعالية التي يديرها.'
                      : 'Organizers cannot register as competitors in a hackathon they manage.'}
                  </p>
                  <Link to="/app/organizer" className={`${BTN_PRIMARY_CLS} w-full`}>
                    {isRtl ? 'إدارة في استوديو المنظمين' : 'Manage in Organizer Studio'}
                  </Link>
                </div>
              ) : !canSelfRegister ? (
                <div className="space-y-3">
                  <StatusChip tone="info">
                    {isRtl ? 'عرض للقراءة والاطلاع' : 'Role-Scoped View'}
                  </StatusChip>
                  <p className="text-xs text-[#64748B]">
                    {isRtl
                      ? 'التسجيل كمشارك متاح لحسابات المشاركين المعتمدين فقط.'
                      : 'Competition registration is reserved for participant builder accounts.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-xs text-[#64748B]">
                    {isManualApproval
                      ? isRtl
                        ? 'يتطلب التسجيل في هذا الهاكاثون مراجعة وموافقة المنظّم.'
                        : 'Registration is open and requires organizer approval.'
                      : isRtl
                        ? 'التسجيل مجاني ومتاح لجميع المطورين والمبتكرين.'
                        : 'Free registration open for all developers and creators.'}
                  </div>
                  <button
                    type="button"
                    disabled={!emailVerified}
                    onClick={() => setShowRegForm(true)}
                    className={`${BTN_PRIMARY_CLS} w-full`}
                  >
                    {isRtl ? 'سجل في الهاكاثون الآن' : 'Register for Hackathon'}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Timeline & Deadlines */}
          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-[#DBEAFE] pt-6">
            <div>
              <div className="text-[11px] text-[#64748B]">{isRtl ? 'تاريخ البدء' : 'Start Date'}</div>
              <div className="font-semibold text-[#0F172A] text-xs mt-0.5 tabular-nums">
                {hackathon.startDate || 'TBD'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">{isRtl ? 'تاريخ الانتهاء' : 'End Date'}</div>
              <div className="font-semibold text-[#0F172A] text-xs mt-0.5 tabular-nums">
                {hackathon.endDate || 'TBD'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">{isRtl ? 'موعد إغلاق التسجيل' : 'Registration Deadline'}</div>
              <div
                className={`font-semibold text-xs mt-0.5 tabular-nums ${
                  isRegClosed ? 'text-rose-600' : 'text-[#0F172A]'
                }`}
              >
                {hackathon.registrationDeadline || 'TBD'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#64748B]">{isRtl ? 'الموعد النهائي للتسليم' : 'Submission Deadline'}</div>
              <div
                className={`font-semibold text-xs mt-0.5 tabular-nums ${
                  isSubClosed ? 'text-rose-600' : 'text-[#2563EB]'
                }`}
              >
                {hackathon.submissionDeadline || 'TBD'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Registration Modal */}
      {showRegForm && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setShowRegForm(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-[#0F172A]/40 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`${CARD_CLS} w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-[20px] sm:rounded-[20px] p-6 shadow-2xl`}
          >
            <h3 className="text-lg font-bold text-[#0F172A] font-display">
              {isRtl ? 'التسجيل في الهاكاثون' : 'Register for Hackathon'}
            </h3>
            <p className="mt-1 text-xs text-[#64748B]">
              {hackathon.title} — {hackathon.organizerName}
            </p>

            <form onSubmit={(e) => void handleRegister(e)} className="mt-5 space-y-4">
              {hackathon.tracks && hackathon.tracks.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-[#64748B] mb-1">
                    {isRtl ? 'المسار المفضل' : 'Preferred Track'}
                  </label>
                  <select
                    value={preferredTrack}
                    onChange={(e) => setPreferredTrack(e.target.value)}
                    className={`${SELECT_CLS} w-full`}
                  >
                    {hackathon.tracks.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#64748B] mb-1">
                  {isRtl ? 'الدافع / ماذا تنوي أن تبني؟' : 'Motivation / What do you plan to build?'}
                </label>
                <textarea
                  rows={3}
                  value={motivation}
                  onChange={(e) => setMotivation(e.target.value)}
                  placeholder={
                    isRtl
                      ? 'نبذة موجزة عن فكرتك أو المهارات التي تود تقديمها في الهاكاثون...'
                      : 'Brief notes on your project idea or what you bring to a team...'
                  }
                  className={`${INPUT_CLS} text-xs`}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRegForm(false)}
                  className={BTN_SECONDARY_CLS}
                >
                  {isRtl ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={BTN_PRIMARY_CLS}
                >
                  {submitting
                    ? isRtl
                      ? 'جارٍ التسجيل...'
                      : 'Registering...'
                    : isRtl
                      ? 'تأكيد التسجيل'
                      : 'Confirm Registration'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Main Sections Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Column (2 Cols): Official Results, Description, Tracks, Rubric */}
        <div className="lg:col-span-2 space-y-8">
          {/* Official Published Leaderboard */}
          {hackathon.resultsPublished &&
            resultsDoc &&
            (() => {
              const allEntries =
                Array.isArray(resultsDoc.rankings) && resultsDoc.rankings.length > 0
                  ? resultsDoc.rankings
                  : resultsDoc.topRankings || [];
              const q = leaderboardSearch.trim().toLowerCase();
              const filteredEntries = q
                ? allEntries.filter(
                    (entry) =>
                      entry.projectTitle.toLowerCase().includes(q) ||
                      entry.teamName.toLowerCase().includes(q) ||
                      (entry.track || '').toLowerCase().includes(q)
                  )
                : allEntries;
              const totalPages = Math.max(1, Math.ceil(filteredEntries.length / LEADERBOARD_PAGE_SIZE));
              const safePage = Math.min(leaderboardPage, totalPages);
              const pageStart = (safePage - 1) * LEADERBOARD_PAGE_SIZE;
              const pageEntries = filteredEntries.slice(
                pageStart,
                pageStart + LEADERBOARD_PAGE_SIZE
              );

              return (
                <section className={`${CARD_CLS} p-6 space-y-4`}>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-[#0F172A] font-display flex items-center gap-2">
                        <Trophy className="h-5 w-5 text-[#4F46E5]" />
                        <span>
                          {isRtl ? 'النتائج الرسمية ولوحة الترتيب' : 'Official Results & Leaderboard'}
                        </span>
                      </h2>
                      <p className="mt-1 text-xs text-[#64748B]">
                        {isRtl
                          ? `${allEntries.length} مشروع مرتب بالتحكيم العادل المعياري`
                          : `${allEntries.length} ranked submission(s) computed with fair normalized judging`}
                        {resultsDoc.integrityHash
                          ? ` · SHA-256 ${resultsDoc.integrityHash.slice(0, 12)}…`
                          : ''}
                      </p>
                    </div>
                    {allEntries.length > 5 && (
                      <div className="relative w-full sm:w-64">
                        <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#3B82F6]" />
                        <input
                          type="search"
                          value={leaderboardSearch}
                          onChange={(e) => {
                            setLeaderboardSearch(e.target.value);
                            setLeaderboardPage(1);
                          }}
                          placeholder={
                            isRtl ? 'ابحث باسم المشروع أو الفريق...' : 'Filter by project, team, or track...'
                          }
                          className={`${INPUT_CLS} w-full ps-8`}
                        />
                      </div>
                    )}
                  </div>

                  {pageEntries.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#64748B]">
                      {isRtl ? 'لا توجد نتائج مطابقة للبحث.' : 'No matching leaderboard entries found.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-[#DBEAFE] text-[#64748B]">
                            <th className="py-2.5 text-start w-12">#</th>
                            <th className="py-2.5 text-start">{isRtl ? 'المشروع' : 'Project'}</th>
                            <th className="py-2.5 text-start hidden sm:table-cell">{isRtl ? 'الفريق' : 'Team'}</th>
                            <th className="py-2.5 text-end">{isRtl ? 'المعيارية' : 'Normalized'}</th>
                            <th className="py-2.5 text-end hidden md:table-cell">{isRtl ? 'المتوسط' : 'Raw Avg'}</th>
                            <th className="py-2.5 text-end hidden sm:table-cell">{isRtl ? 'المحكمون' : 'Judges'}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pageEntries.map((entry) => (
                            <tr
                              key={entry.submissionId}
                              className="border-b border-[#DBEAFE] last:border-b-0"
                            >
                              <td className="py-3 font-mono font-bold tabular-nums text-[#2563EB]">
                                #{entry.rank}
                              </td>
                              <td className="py-3">
                                <div className="font-semibold text-[#0F172A]">
                                  {entry.projectTitle}
                                </div>
                                <div className="text-[11px] text-[#64748B]">
                                  {entry.track || 'General'}
                                  <span className="sm:hidden"> · {entry.teamName}</span>
                                </div>
                              </td>
                              <td className="py-3 hidden sm:table-cell text-[#64748B]">
                                {entry.teamName}
                              </td>
                              <td className="py-3 text-end font-mono tabular-nums font-bold text-[#2563EB]">
                                {entry.normalizedScore.toFixed(2)}
                              </td>
                              <td className="py-3 text-end font-mono tabular-nums text-[#64748B] hidden md:table-cell">
                                {entry.averageScore.toFixed(2)}
                              </td>
                              <td className="py-3 text-end font-mono tabular-nums text-[#64748B] hidden sm:table-cell">
                                {entry.judgeCount}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {totalPages > 1 && (
                    <div className="flex items-center justify-between border-t border-[#DBEAFE] pt-3 text-xs text-[#64748B]">
                      <span className="font-mono tabular-nums">
                        {isRtl
                          ? `صفحة ${safePage} من ${totalPages}`
                          : `Page ${safePage} of ${totalPages}`}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safePage <= 1}
                          onClick={() => setLeaderboardPage((p) => Math.max(1, p - 1))}
                          className={BTN_SECONDARY_CLS}
                        >
                          {isRtl ? 'السابق' : 'Previous'}
                        </button>
                        <button
                          type="button"
                          disabled={safePage >= totalPages}
                          onClick={() => setLeaderboardPage((p) => Math.min(totalPages, p + 1))}
                          className={BTN_SECONDARY_CLS}
                        >
                          {isRtl ? 'التالي' : 'Next'}
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              );
            })()}

          {/* About & Description */}
          <section className={`${CARD_CLS} p-6`}>
            <h2 className="text-base font-bold text-[#0F172A] font-display flex items-center gap-2">
              <FileText className="h-5 w-5 text-[#3B82F6]" />
              <span>{isRtl ? 'عن الهاكاثون والهدف' : 'About the Hackathon'}</span>
            </h2>
            <div className="mt-4 prose prose-sm max-w-none text-[#64748B] text-xs leading-relaxed whitespace-pre-line">
              {hackathon.description}
            </div>
          </section>

          {/* Tracks */}
          {hackathon.tracks && hackathon.tracks.length > 0 && (
            <section className={`${CARD_CLS} p-6`}>
              <h2 className="text-base font-bold text-[#0F172A] font-display flex items-center gap-2">
                <Layers className="h-5 w-5 text-[#4F46E5]" />
                <span>{isRtl ? 'مسارات المنافسة' : 'Competition Tracks'}</span>
              </h2>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {hackathon.tracks.map((track, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-4"
                  >
                    <div className="font-semibold text-[#0F172A] text-xs">{track}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Judging Rubric */}
          {hackathon.rubric && hackathon.rubric.length > 0 && (
            <section className={`${CARD_CLS} p-6`}>
              <h2 className="text-base font-bold text-[#0F172A] font-display flex items-center gap-2">
                <Award className="h-5 w-5 text-[#4F46E5]" />
                <span>{isRtl ? 'معايير التحكيم والتقييم' : 'Judging Rubric & Weights'}</span>
              </h2>
              <p className="mt-1 text-xs text-[#64748B]">
                {isRtl
                  ? 'يتم تقييم المشاريع بشكل عادل ومستقل بناءً على هذه الأوزان المعلنة:'
                  : 'Projects are evaluated fairly and independently based on these announced weights:'}
              </p>

              <div className="mt-4 space-y-3">
                {hackathon.rubric.map((crit) => (
                  <div
                    key={crit.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3.5"
                  >
                    <div className="space-y-0.5">
                      <div className="font-semibold text-[#0F172A] text-xs">
                        {crit.name}
                      </div>
                      {crit.description && (
                        <p className="text-[11px] text-[#64748B]">
                          {crit.description}
                        </p>
                      )}
                    </div>
                    <div className="font-mono text-xs font-bold text-[#2563EB] rounded-lg bg-[#DBEAFE] border border-[#60A5FA]/40 px-2.5 py-1">
                      {crit.weight}%
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Rules & Eligibility */}
          {(hackathon.rules || hackathon.eligibility) && (
            <section className={`${CARD_CLS} p-6`}>
              <h2 className="text-base font-bold text-[#0F172A] font-display flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#3B82F6]" />
                <span>{isRtl ? 'الشروط والأحكام والأهلية' : 'Rules & Eligibility'}</span>
              </h2>
              {hackathon.eligibility && (
                <div className="mt-3">
                  <div className="font-semibold text-[#0F172A] text-xs mb-1">
                    {isRtl ? 'أهلية المشاركة:' : 'Eligibility:'}
                  </div>
                  <p className="text-xs text-[#64748B] leading-relaxed whitespace-pre-line">
                    {hackathon.eligibility}
                  </p>
                </div>
              )}
              {hackathon.rules && (
                <div className="mt-4 pt-4 border-t border-[#DBEAFE]">
                  <div className="font-semibold text-[#0F172A] text-xs mb-1">
                    {isRtl ? 'قواعد المسابقة:' : 'Competition Rules:'}
                  </div>
                  <p className="text-xs text-[#64748B] leading-relaxed whitespace-pre-line">
                    {hackathon.rules}
                  </p>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right Column (1 Col): Prizes, Technologies, Organizers */}
        <div className="space-y-6">
          {/* Prizes */}
          {hackathon.prizes && hackathon.prizes.length > 0 && (
            <div className={`${CARD_CLS} p-6`}>
              <h3 className="font-bold text-[#0F172A] font-display text-sm flex items-center gap-2">
                <Trophy className="h-4 w-4 text-[#4F46E5]" />
                <span>{isRtl ? 'الجوائز والتكريم' : 'Prizes & Awards'}</span>
              </h3>
              <div className="mt-4 space-y-2.5">
                {hackathon.prizes.map((p, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2.5 rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF]/90 p-3 text-xs font-semibold text-[#0F172A]"
                  >
                    <Trophy className="h-4 w-4 shrink-0 text-[#4F46E5]" />
                    <span>{p}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Technologies */}
          {hackathon.technologies && hackathon.technologies.length > 0 && (
            <div className={`${CARD_CLS} p-6`}>
              <h3 className="font-bold text-[#0F172A] font-display text-sm flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#3B82F6]" />
                <span>{isRtl ? 'التقنيات المقترحة' : 'Technologies & Stacks'}</span>
              </h3>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {hackathon.technologies.map((t, idx) => (
                  <span
                    key={idx}
                    className="rounded-lg bg-[#DBEAFE] border border-[#60A5FA]/40 px-2.5 py-1 text-xs font-medium text-[#2563EB]"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Quick Links Card (Role-Scoped) */}
          <div className={`${CARD_CLS} p-6`}>
            <h3 className="font-bold text-[#0F172A] font-display text-sm mb-3">
              {isRtl ? 'روابط سريعة' : 'Quick Actions'}
            </h3>
            <div className="space-y-2 text-xs">
              {effectiveRole === 'participant' && (
                <>
                  <Link
                    to="/app/teams"
                    className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#EFF6FF] transition text-[#0F172A]"
                  >
                    <span>{isRtl ? 'العثور على زملاء فريق' : 'Find Teammates'}</span>
                    {isRtl ? <ArrowLeft className="h-3.5 w-3.5 text-[#3B82F6]" /> : <ArrowRight className="h-3.5 w-3.5 text-[#3B82F6]" />}
                  </Link>
                  <Link
                    to="/app/submissions"
                    className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#EFF6FF] transition text-[#0F172A]"
                  >
                    <span>{isRtl ? 'إرسال مشروعك' : 'Submit Project'}</span>
                    {isRtl ? <ArrowLeft className="h-3.5 w-3.5 text-[#3B82F6]" /> : <ArrowRight className="h-3.5 w-3.5 text-[#3B82F6]" />}
                  </Link>
                  <Link
                    to="/app/mentor"
                    className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#EFF6FF] transition text-[#0F172A]"
                  >
                    <span>{isRtl ? 'استشارة المرشد الذكي' : 'Consult AI Mentor'}</span>
                    {isRtl ? <ArrowLeft className="h-3.5 w-3.5 text-[#3B82F6]" /> : <ArrowRight className="h-3.5 w-3.5 text-[#3B82F6]" />}
                  </Link>
                </>
              )}
              {(effectiveRole === 'organizer' || effectiveRole === 'admin') && (
                <Link
                  to="/app/organizer"
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#EFF6FF] transition text-[#0F172A]"
                >
                  <span>{isRtl ? 'إدارة الفعالية في استوديو المنظمين' : 'Manage in Organizer Studio'}</span>
                  {isRtl ? <ArrowLeft className="h-3.5 w-3.5 text-[#3B82F6]" /> : <ArrowRight className="h-3.5 w-3.5 text-[#3B82F6]" />}
                </Link>
              )}
              {(effectiveRole === 'judge' || effectiveRole === 'organizer' || effectiveRole === 'admin') && (
                <Link
                  to="/app/judging-v2"
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#EFF6FF] transition text-[#0F172A]"
                >
                  <span>{isRtl ? 'فتح مساحة التحكيم' : 'Open Judging Workspace'}</span>
                  {isRtl ? <ArrowLeft className="h-3.5 w-3.5 text-[#3B82F6]" /> : <ArrowRight className="h-3.5 w-3.5 text-[#3B82F6]" />}
                </Link>
              )}
              {effectiveRole === 'sponsor' && (
                <Link
                  to="/app/sponsors"
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#EFF6FF] transition text-[#0F172A]"
                >
                  <span>{isRtl ? 'تحليلات وطلبات الرعاية' : 'Sponsor Analytics & Requests'}</span>
                  {isRtl ? <ArrowLeft className="h-3.5 w-3.5 text-[#3B82F6]" /> : <ArrowRight className="h-3.5 w-3.5 text-[#3B82F6]" />}
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={showWithdrawConfirm}
        tone="danger"
        busy={submitting}
        title={isRtl ? 'تأكيد سحب التسجيل' : 'Withdraw Hackathon Registration'}
        description={
          isApproved
            ? isRtl
              ? 'هل أنت متأكد من سحب تسجيلك المقبول؟ ستفقد أهلية إنشاء أو الانضمام للفرق حتى إعادة التسجيل قبل الموعد النهائي.'
              : 'Withdraw your approved registration? You will lose team eligibility until you re-apply before the deadline.'
            : isRtl
              ? 'هل أنت متأكد من سحب طلب التسجيل قيد المراجعة؟'
              : 'Withdraw your pending registration request?'
        }
        confirmLabel={isRtl ? 'تأكيد السحب' : 'Withdraw'}
        cancelLabel={t.common.cancel}
        onCancel={() => setShowWithdrawConfirm(false)}
        onConfirm={() => {
          setShowWithdrawConfirm(false);
          void handleWithdraw();
        }}
      />
    </div>
  );
}
