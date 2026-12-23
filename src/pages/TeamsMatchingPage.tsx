import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { InferenceMode } from 'firebase/ai';
import { Crown, Sparkles, UserPlus, Users, XCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  cancelTeamInvitation,
  listMyInvitations,
  listPublishedHackathons,
  listTeamMatchingCandidates,
  listUserTeams,
  resolveApprovedRegistrationForHackathon,
  respondToTeamInvitation,
  sendTeamInvitation
} from '../services/firebase/firestoreService';
import {
  computeFairTeammateMatches,
  type TeammateMatchRecommendation
} from '../services/matching/teamMatching';
import { executeHybridInference } from '../services/hybridAI/inferenceManager';
import { buildTaskPrompt } from '../services/hybridAI/promptRegistry';
import type { HybridExecutionResult } from '../services/hybridAI/types';
import type { Hackathon, Team, TeamInvitation, UserProfile } from '../types/domain';
import { InferenceResultBanner } from '../components/common/InferenceBadge';
import { InferenceModeSelector } from '../components/common/InferenceModeSelector';
import { formatActionableError } from '../utils/registrationResolution';
import {
  BTN_PRIMARY_CLS,
  BTN_SECONDARY_CLS,
  CARD_CLS,
  EmptyStateCard,
  PageHeader,
  SELECT_CLS,
  StatusAlert,
  StatusChip
} from '../components/common/SaaSUi';
import { formatAvailability, formatInvitationStatus } from '../i18n/statusLabels';
import { resolveEffectiveRole } from '../services/auth/rbac';

interface AIMatchAnalysis {
  compatibilityScore?: number;
  summary?: string;
  reasons?: string[];
  complementaryGaps?: string[];
}

export function TeamsMatchingPage() {
  const { user, profile, isAdmin, privateInfo, emailVerified, updateCloudConsent } = useAuth();
  const { locale, t } = useLanguage();
  const effectiveRole = resolveEffectiveRole({
    isAdmin,
    approvedRole: profile?.approvedRole
  });
  const isSupervisory = effectiveRole === 'admin' || effectiveRole === 'organizer';

  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [myTeams, setMyTeams] = useState<Team[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [candidates, setCandidates] = useState<UserProfile[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [aiMode, setAiMode] = useState<InferenceMode>(InferenceMode.PREFER_ON_DEVICE);
  const [aiResult, setAiResult] = useState<HybridExecutionResult<AIMatchAnalysis> | null>(null);
  const [aiForUid, setAiForUid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const fetchMatchingData = useCallback(async () => {
    if (!user || !profile) return null;
    const [hacksRes, tmsRes, candidatesRes, invsRes] = await Promise.allSettled([
      listPublishedHackathons(),
      listUserTeams(user.uid),
      listTeamMatchingCandidates(),
      listMyInvitations(user.uid)
    ]);

    const errors: string[] = [];
    const hacks = hacksRes.status === 'fulfilled' ? hacksRes.value : (errors.push(formatActionableError(hacksRes.reason, 'Failed to load hackathons')), []);
    const tms = tmsRes.status === 'fulfilled' ? tmsRes.value : (errors.push(formatActionableError(tmsRes.reason, 'Failed to load teams')), []);
    const fetchedCandidates = candidatesRes.status === 'fulfilled' ? candidatesRes.value : (errors.push(formatActionableError(candidatesRes.reason, 'Failed to load teammates')), []);
    const invs = invsRes.status === 'fulfilled' ? invsRes.value : (errors.push(formatActionableError(invsRes.reason, 'Failed to load invitations')), []);

    return { errors, hacks, tms, fetchedCandidates, invs };
  }, [user, profile]);

  const applyMatchingData = useCallback(
    (data: NonNullable<Awaited<ReturnType<typeof fetchMatchingData>>>) => {
      if (data.errors.length > 0) {
        setErrorMsg(data.errors[0]);
      }
      setHackathons(data.hacks);
      setMyTeams(data.tms);
      setCandidates(data.fetchedCandidates);
      setSelectedTeamId((prev) =>
        prev && data.tms.some((x) => x.id === prev) ? prev : data.tms[0]?.id || ''
      );
      setInvitations(data.invs);
    },
    []
  );

  const loadData = useCallback(async () => {
    const data = await fetchMatchingData();
    if (data) applyMatchingData(data);
  }, [applyMatchingData, fetchMatchingData]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const data = await fetchMatchingData();
      if (!active || !data) return;
      applyMatchingData(data);
    })();
    return () => {
      active = false;
    };
  }, [applyMatchingData, fetchMatchingData, emailVerified]);

  const selectedTeam = myTeams.find((tm) => tm.id === selectedTeamId) || myTeams[0] || null;
  const isSelectedTeamLeader = Boolean(selectedTeam && user && selectedTeam.leaderId === user.uid);
  const matches = useMemo(
    () => (profile ? computeFairTeammateMatches(profile, candidates, selectedTeam) : []),
    [profile, candidates, selectedTeam]
  );
  const selectedTeamHackathon = selectedTeam
    ? hackathons.find((h) => h.id === selectedTeam.hackathonId)
    : undefined;
  const isSelectedTeamFull = Boolean(
    selectedTeam &&
      selectedTeamHackathon &&
      selectedTeam.memberIds.length >= selectedTeamHackathon.maxTeamSize
  );
  const isSelectedTeamClosed = Boolean(selectedTeam && selectedTeam.status !== 'forming');

  const handleAnalyzeWithAI = async (match: TeammateMatchRecommendation) => {
    if (!profile) return;
    setBusy(true);
    setAiForUid(match.candidate.uid);
    setErrorMsg('');
    try {
      const prompt = buildTaskPrompt(
        'team_matching',
        {
          requester: {
            skills: profile.skills,
            roles: profile.preferredRoles,
            experience: profile.experienceLevel,
            interests: profile.interests,
            availability: profile.availability
          },
          candidate: {
            skills: match.candidate.skills,
            roles: match.candidate.preferredRoles,
            experience: match.candidate.experienceLevel,
            interests: match.candidate.interests,
            availability: match.candidate.availability
          },
          teamNeeds: selectedTeam?.lookingForRoles || []
        },
        locale
      );
      const res = await executeHybridInference<AIMatchAnalysis>({
        taskKey: 'team_matching',
        prompt,
        preferredMode: aiMode,
        locale,
        cloudConsentGranted: Boolean(privateInfo?.aiCloudConsent),
        userId: user?.uid,
        emailVerified
      });
      setAiResult(res);
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (match: TeammateMatchRecommendation) => {
    if (isSupervisory) {
      setErrorMsg(
        locale === 'ar'
          ? 'حسابات الإدارة والتنظيم لا يمكنها إرسال دعوات فرق كمنافسين؛ استخدم استوديو المنظمين لإدارة الفرق.'
          : 'Admin and organizer accounts cannot send participant team invitations; use Organizer Studio for team oversight.'
      );
      return;
    }
    if (!user || !emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يرجى تأكيد بريدك الإلكتروني قبل إرسال دعوات الفريق.'
          : 'Verify your email address before sending team invitations.'
      );
      return;
    }
    if (!selectedTeam) {
      setErrorMsg(
        locale === 'ar'
          ? 'أنشئ فريقاً في مساحة المشاركين أولاً قبل إرسال الدعوات.'
          : 'Create a team in Builder Workspace first before sending invitations.'
      );
      return;
    }
    if (isSelectedTeamClosed) {
      setErrorMsg(
        locale === 'ar'
          ? 'تشكيلة هذا الفريق مقفلة أو مسلّمة ولا تقبل دعوات جديدة.'
          : 'This team is locked or submitted and cannot send new invitations.'
      );
      return;
    }
    if (isSelectedTeamFull) {
      setErrorMsg(
        locale === 'ar'
          ? `وصل الفريق إلى الحد الأقصى للأعضاء (${selectedTeamHackathon?.maxTeamSize}).`
          : `Team is already at max size (${selectedTeamHackathon?.maxTeamSize} members).`
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await sendTeamInvitation({
        teamId: selectedTeam.id,
        teamName: selectedTeam.name,
        hackathonId: selectedTeam.hackathonId,
        fromUserId: user.uid,
        fromUserName: profile?.displayName || 'Team Lead',
        toUserId: match.candidate.uid,
        toUserName: match.candidate.displayName,
        roleOffered: match.candidate.preferredRoles?.[0] || 'Builder',
        message: `Join team ${selectedTeam.name}! ${match.reasons[0] || ''}`
      });
      await loadData();
      setFeedback(
        locale === 'ar'
          ? `تم إرسال الدعوة إلى ${match.candidate.displayName}.`
          : `Invitation sent to ${match.candidate.displayName}.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to send invitation'));
    } finally {
      setBusy(false);
    }
  };

  const handleRespondInvitation = async (inv: TeamInvitation, accept: boolean) => {
    if (!user) return;
    if (accept && isSupervisory) {
      setErrorMsg(
        locale === 'ar'
          ? 'حسابات الإدارة والتنظيم لا يمكنها قبول دعوات الانضمام لفرق المشاركين.'
          : 'Admin and organizer accounts cannot accept participant team invitations.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      if (accept) {
        const verification = await resolveApprovedRegistrationForHackathon(
          user.uid,
          inv.hackathonId
        );
        if (!verification.approved && verification.status !== 'pending') {
          setErrorMsg(
            locale === 'ar'
              ? verification.status === 'rejected'
                ? 'تم رفض تسجيلك في هذا الهاكاثون من قِبل المنظم.'
                : verification.status === 'withdrawn'
                  ? 'تم سحب تسجيلك في هذا الهاكاثون. أعد التقديم قبل قبول الدعوة.'
                  : 'سجّل في هذا الهاكاثون أولاً قبل قبول الدعوة.'
              : verification.reason
          );
          setBusy(false);
          return;
        }
      }
      await respondToTeamInvitation(
        inv,
        accept,
        profile?.displayName || user.displayName || 'Builder'
      );
      await loadData();
      setFeedback(
        accept
          ? locale === 'ar'
            ? `تم الانضمام إلى فريق ${inv.teamName}.`
            : `Joined ${inv.teamName}.`
          : locale === 'ar'
            ? 'تم رفض الدعوة.'
            : 'Invitation declined.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to respond to invitation'));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelInvitation = async (inv: TeamInvitation) => {
    if (!user || !emailVerified || inv.fromUserId !== user.uid || inv.status !== 'pending') return;
    setBusy(true);
    setErrorMsg('');
    try {
      await cancelTeamInvitation(inv.id);
      await loadData();
      setFeedback(locale === 'ar' ? 'تم إلغاء الدعوة.' : 'Invitation cancelled.');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to cancel invitation'));
    } finally {
      setBusy(false);
    }
  };

  const visibleMatches = matches.filter((m) => !dismissedIds.includes(m.candidate.uid));

  return (
    <div className="space-y-6">
      <PageHeader
        title={t.sidebar.teams}
        description={
          locale === 'ar'
            ? 'مطابقة عادلة تعتمد فقط على المهارات والأدوار والخبرة والتفرغ دون أي تعيين تلقائي.'
            : 'Fair skill, role, availability, and interest matching. You control every invitation and acceptance.'
        }
        icon={<Users className="h-5 w-5" />}
      />

      {isSupervisory && (
        <StatusAlert
          tone="info"
          action={
            <Link to={effectiveRole === 'admin' ? '/app/admin' : '/app/organizer'} className={BTN_SECONDARY_CLS}>
              {effectiveRole === 'admin'
                ? locale === 'ar'
                  ? 'لوحة الإدارة'
                  : 'Admin Console'
                : locale === 'ar'
                  ? 'استوديو المنظمين'
                  : 'Organizer Studio'}
            </Link>
          }
        >
          {locale === 'ar'
            ? 'وضع الإشراف الإداري/التنظيمي: هذه الصفحة مخصصة لتكوين فرق المشاركين، وتتم إدارة فرق الفعاليات من استوديو المنظمين.'
            : 'Supervisory oversight mode: team formation and invitations apply to participant builders; manage competition teams from Organizer Studio.'}
        </StatusAlert>
      )}

      <div className={`${CARD_CLS} p-4`}>
        <InferenceModeSelector
          mode={aiMode}
          onChange={setAiMode}
          cloudConsent={Boolean(privateInfo?.aiCloudConsent)}
          onGrantConsent={() => updateCloudConsent(true)}
        />
      </div>

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {/* Invitations */}
      <div className={`${CARD_CLS} p-5 space-y-3`}>
        <h2 className="font-display text-base font-semibold text-[#0F172A]">
          {locale === 'ar' ? 'دعوات الفرق' : 'Team Invitations'} ({invitations.length})
        </h2>
        {invitations.length === 0 ? (
          <p className="text-xs text-[#64748B]">
            {locale === 'ar'
              ? 'لا توجد دعوات معلقة أو سابقة.'
              : 'No pending or historical team invitations.'}
          </p>
        ) : (
          <div className="space-y-2">
            {invitations.map((inv) => {
              const isIncoming = inv.toUserId === user?.uid;
              const invTone =
                inv.status === 'accepted'
                  ? 'success'
                  : inv.status === 'rejected' || inv.status === 'cancelled'
                    ? 'danger'
                    : 'warning';
              return (
                <div
                  key={inv.id}
                  className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#0F172A]">
                        {inv.teamName} · {inv.roleOffered}
                      </span>
                      <StatusChip tone={invTone}>
                        {formatInvitationStatus(inv.status, locale)}
                      </StatusChip>
                    </div>
                    <div className="text-[#64748B]">
                      {isIncoming
                        ? locale === 'ar'
                          ? `من ${inv.fromUserName}`
                          : `From ${inv.fromUserName}`
                        : locale === 'ar'
                          ? `إلى ${inv.toUserName}`
                          : `To ${inv.toUserName}`}
                    </div>
                  </div>
                  {isIncoming && inv.status === 'pending' && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy || isSupervisory}
                        onClick={() => void handleRespondInvitation(inv, true)}
                        className={BTN_PRIMARY_CLS}
                      >
                        {t.common.accept}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRespondInvitation(inv, false)}
                        className={BTN_SECONDARY_CLS}
                      >
                        {t.common.decline}
                      </button>
                    </div>
                  )}
                  {!isIncoming && inv.status === 'pending' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleCancelInvitation(inv)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-[#FFFFFF] px-3 py-2 min-h-[44px] sm:min-h-[36px] text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      <span>{t.common.cancel}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Matching Recommendations */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            {locale === 'ar' ? 'زملاء الفريق المتوافقون' : 'Compatible Teammates'} (
            {visibleMatches.length})
          </h2>
          {myTeams.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedTeamId}
                onChange={(e) => setSelectedTeamId(e.target.value)}
                className={SELECT_CLS}
              >
                {myTeams.map((tm) => (
                  <option key={tm.id} value={tm.id}>
                    {locale === 'ar' ? 'دعوة إلى:' : 'Invite for:'} {tm.name} ({tm.memberIds.length}
                    {selectedTeamHackathon && tm.id === selectedTeam?.id
                      ? `/${selectedTeamHackathon.maxTeamSize}`
                      : ''}
                    )
                  </option>
                ))}
              </select>
              {selectedTeam && (
                <StatusChip tone={isSelectedTeamLeader ? 'accent' : 'neutral'}>
                  <Crown className="h-3 w-3" />
                  <span>
                    {isSelectedTeamLeader
                      ? locale === 'ar'
                        ? 'قائد الفريق'
                        : 'Team Leader'
                      : locale === 'ar'
                        ? 'عضو فريق'
                        : 'Team Member'}
                  </span>
                </StatusChip>
              )}
            </div>
          ) : !isSupervisory ? (
            <Link to="/app/builder" className={BTN_SECONDARY_CLS}>
              {locale === 'ar' ? 'أنشئ فريقاً في مساحة المشاركين' : 'Create a team in Builder Workspace'}
            </Link>
          ) : null}
        </div>

        {visibleMatches.length === 0 ? (
          <EmptyStateCard
            icon={<Users className="h-5 w-5" />}
            title={locale === 'ar' ? 'لا يوجد مرشحون مطابقون حالياً' : 'No matching candidates available'}
            description={
              locale === 'ar'
                ? 'حدّث مهاراتك وتفضيل الفريق في ملفك الشخصي لتظهر في المطابقة.'
                : 'Update your Profile skills & team preference to appear in matching.'
            }
            action={
              <Link to="/app/profile" className={BTN_PRIMARY_CLS}>
                {t.sidebar.profile}
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleMatches.map((m) => {
              const alreadyInvited = Boolean(
                selectedTeam &&
                  invitations.some(
                    (inv) =>
                      inv.teamId === selectedTeam.id &&
                      inv.toUserId === m.candidate.uid &&
                      inv.status === 'pending'
                  )
              );
              return (
                <div
                  key={m.candidate.uid}
                  className={`${CARD_CLS} p-5 space-y-3`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A] truncate">
                        {m.candidate.displayName}
                      </div>
                      <div className="text-xs text-[#64748B]">
                        {m.candidate.title || m.candidate.experienceLevel} ·{' '}
                        {formatAvailability(m.candidate.availability, locale)}
                      </div>
                    </div>
                    <StatusChip tone="accent" className="font-mono tabular-nums">
                      {m.score}% {locale === 'ar' ? 'توافق' : 'match'}
                    </StatusChip>
                  </div>

                  {m.candidate.skills?.length > 0 && (
                    <div className="text-xs text-[#64748B]">
                      {locale === 'ar' ? 'المهارات:' : 'Skills:'} {m.candidate.skills.join(' · ')}
                    </div>
                  )}

                  <ul className="text-xs text-[#64748B] space-y-1 list-disc ps-4">
                    {m.reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>

                  {aiForUid === m.candidate.uid && aiResult && (
                    <div className="space-y-2 pt-2 border-t border-[#DBEAFE]">
                      <InferenceResultBanner result={aiResult} />
                      {aiResult.ok && aiResult.data && (
                        <div className="text-xs text-[#64748B] space-y-1">
                          <p className="font-medium text-[#0F172A]">{aiResult.data.summary}</p>
                          {aiResult.data.complementaryGaps?.length ? (
                            <p className="text-[#64748B]">
                              {locale === 'ar' ? 'لا يزال مطلوباً:' : 'Still needed:'}{' '}
                              {aiResult.data.complementaryGaps.join(', ')}
                            </p>
                          ) : null}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      disabled={
                        busy ||
                        isSupervisory ||
                        alreadyInvited ||
                        isSelectedTeamClosed ||
                        isSelectedTeamFull
                      }
                      onClick={() => void handleInvite(m)}
                      className={BTN_PRIMARY_CLS}
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>
                        {alreadyInvited
                          ? locale === 'ar'
                            ? 'تمت الدعوة'
                            : 'Invited'
                          : locale === 'ar'
                            ? 'دعوة'
                            : 'Invite'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAnalyzeWithAI(m)}
                      className={BTN_SECONDARY_CLS}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[#3B82F6]" />
                      <span>{locale === 'ar' ? 'تحليل التوافق بالذكاء' : 'AI Match Insight'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedIds((prev) => [...prev, m.candidate.uid])}
                      className="inline-flex items-center justify-center rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-3 py-2 min-h-[44px] sm:min-h-[38px] text-xs text-[#64748B] hover:bg-[#EFF6FF] hover:text-[#0F172A] transition-colors"
                    >
                      {locale === 'ar' ? 'تجاهل' : 'Ignore'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
