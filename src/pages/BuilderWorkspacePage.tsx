import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckSquare,
  Copy,
  Crown,
  Edit3,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldOff,
  Trash2,
  UserMinus,
  Users
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import {
  approveOwnPendingRegistration,
  createTeamWithLeader,
  deleteFormingTeam,
  deleteProject,
  deleteRegistration,
  getTeamJoinCodeStatus,
  joinTeamByCode,
  leaveTeam,
  listPublishedHackathons,
  listTeamMembers,
  listUserProjects,
  listUserRegistrations,
  listUserTeams,
  removeTeamMember,
  resolveApprovedRegistrationForHackathon,
  revokeTeamJoinCode,
  rotateTeamJoinCode,
  saveProject,
  transferTeamLeadership,
  updateTeamDetails,
  withdrawParticipantRegistration
} from '../services/firebase/firestoreService';
import type {
  Hackathon,
  HackathonRegistration,
  Project,
  ProjectTask,
  Team,
  TeamMemberRecord
} from '../types/domain';
import { generateFirestoreId, isDeadlinePassed } from '../utils/validation';
import {
  clearLegacyUnscopedDrafts,
  clearOfflineDraftWork,
  loadOfflineDraftWork,
  saveOfflineDraftWork
} from '../services/hybridAI/inferenceManager';
import {
  formatActionableError,
  indexRegistrationsByHackathon,
  selectPreferredRegistration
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
import {
  formatRegistrationStatus,
  formatTaskStatus,
  formatTeamStatus
} from '../i18n/statusLabels';

export function BuilderWorkspacePage() {
  const { user } = useAuth();
  return <BuilderWorkspacePageInner key={user?.uid || 'anon'} />;
}

function BuilderWorkspacePageInner() {
  const { user, profile, emailVerified } = useAuth();
  const { locale, t } = useLanguage();
  const ownerUid = user?.uid || '';
  const activeUidRef = useRef(ownerUid);

  const [hackathons, setHackathons] = useState<Hackathon[]>([]);
  const [registrations, setRegistrations] = useState<HackathonRegistration[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamMembersMap, setTeamMembersMap] = useState<Record<string, TeamMemberRecord[]>>({});
  const [leaderJoinCodes, setLeaderJoinCodes] = useState<Record<string, string>>({});
  const [leaderCodeActive, setLeaderCodeActive] = useState<Record<string, boolean>>({});
  const [projects, setProjects] = useState<Project[]>([]);

  // Team create/edit forms
  const [teamHackathonId, setTeamHackathonId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamTrack, setTeamTrack] = useState('');
  const [lookingRoles, setLookingRoles] = useState('AI Engineer, Frontend Developer');
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editTeamName, setEditTeamName] = useState('');
  const [editTeamTrack, setEditTeamTrack] = useState('');
  const [editTeamRoles, setEditTeamRoles] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');

  // Project forms (lazy-load strictly UID-scoped offline draft after clearing any legacy unscoped keys)
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [projectTitle, setProjectTitle] = useState(() => {
    clearLegacyUnscopedDrafts();
    return (
      loadOfflineDraftWork<{ projectTitle?: string }>('builder_project', ownerUid)?.payload
        ?.projectTitle || ''
    );
  });
  const [problemStatement, setProblemStatement] = useState(
    () =>
      loadOfflineDraftWork<{ problemStatement?: string }>('builder_project', ownerUid)?.payload
        ?.problemStatement || ''
  );
  const [proposedSolution, setProposedSolution] = useState(
    () =>
      loadOfflineDraftWork<{ proposedSolution?: string }>('builder_project', ownerUid)?.payload
        ?.proposedSolution || ''
  );
  const [targetUsers, setTargetUsers] = useState(
    () =>
      loadOfflineDraftWork<{ targetUsers?: string }>('builder_project', ownerUid)?.payload
        ?.targetUsers || ''
  );
  const [techText, setTechText] = useState(
    () =>
      loadOfflineDraftWork<{ techText?: string }>('builder_project', ownerUid)?.payload
        ?.techText || 'React, TypeScript, Firebase'
  );
  const [projectNotes, setProjectNotes] = useState(
    () =>
      loadOfflineDraftWork<{ projectNotes?: string }>('builder_project', ownerUid)?.payload
        ?.projectNotes || ''
  );
  const [projectStatus, setProjectStatus] = useState<'ideation' | 'building'>('building');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [activeProject, setActiveProject] = useState<Project | null>(null);

  const [busy, setBusy] = useState(false);
  const [confirmWithdrawRegId, setConfirmWithdrawRegId] = useState<string | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<
    | { type: 'team'; team: Team }
    | { type: 'project'; project: Project }
    | { type: 'registration'; registration: HackathonRegistration }
    | { type: 'remove_member'; team: Team; memberUid: string; memberName: string }
    | { type: 'leave_team'; team: Team }
    | { type: 'lock_team'; team: Team }
    | { type: 'revoke_code'; team: Team }
    | null
  >(null);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const fetchWorkspaceData = useCallback(async () => {
    if (!user) return null;
    const [hacksRes, regsRes, tmsRes, projsRes] = await Promise.allSettled([
      listPublishedHackathons(),
      listUserRegistrations(user.uid),
      listUserTeams(user.uid),
      listUserProjects(user.uid)
    ]);

    const loadErrors: string[] = [];
    const hacks =
      hacksRes.status === 'fulfilled'
        ? hacksRes.value
        : (loadErrors.push(formatActionableError(hacksRes.reason, 'Failed to load hackathons')), []);
    const regs =
      regsRes.status === 'fulfilled'
        ? regsRes.value
        : (loadErrors.push(formatActionableError(regsRes.reason, 'Failed to load registrations')), []);
    const tms =
      tmsRes.status === 'fulfilled'
        ? tmsRes.value
        : (loadErrors.push(formatActionableError(tmsRes.reason, 'Failed to load teams')), []);
    const projs =
      projsRes.status === 'fulfilled'
        ? projsRes.value
        : (loadErrors.push(formatActionableError(projsRes.reason, 'Failed to load projects')), []);

    const rosterEntries =
      tms.length > 0
        ? await Promise.all(
            tms.map(async (tm) => {
              try {
                const members = await listTeamMembers(tm.id);
                return [tm.id, members] as const;
              } catch (err) {
                loadErrors.push(
                  formatActionableError(err, `Failed to load team roster (${tm.name || tm.id})`)
                );
                return [tm.id, [] as TeamMemberRecord[]] as const;
              }
            })
          )
        : [];
    const rosterMap = Object.fromEntries(rosterEntries);

    const leaderTeams = tms.filter((tm) => tm.leaderId === user.uid);
    const codeActiveMap =
      leaderTeams.length > 0
        ? Object.fromEntries(
            await Promise.all(
              leaderTeams.map(async (tm) => {
                const status = await getTeamJoinCodeStatus(tm.id);
                return [tm.id, Boolean(status?.active)] as const;
              })
            )
          )
        : {};

    return { loadErrors, hacks, regs, tms, projs, rosterMap, codeActiveMap };
  }, [user]);

  const applyWorkspaceData = useCallback(
    (data: NonNullable<Awaited<ReturnType<typeof fetchWorkspaceData>>>, expectedUid: string) => {
      if (!user || activeUidRef.current !== expectedUid || user.uid !== expectedUid) return;
      if (data.loadErrors.length > 0) {
        setErrorMsg(data.loadErrors.join(' · '));
      }
      setHackathons(data.hacks);
      setRegistrations(data.regs);
      setTeams(data.tms);
      setProjects(data.projs);
      setTeamMembersMap(data.rosterMap);
      setLeaderCodeActive(data.codeActiveMap);

      const indexed = indexRegistrationsByHackathon(data.regs, user.uid);
      const approvedReg = Array.from(indexed.values()).find((r) => r.status === 'approved');
      setTeamHackathonId((prev) => {
        if (prev && data.hacks.some((h) => h.id === prev)) {
          return prev;
        }
        if (approvedReg) return approvedReg.hackathonId;
        if (data.regs.length > 0) return data.regs[0].hackathonId;
        if (data.hacks.length > 0) return data.hacks[0].id;
        return '';
      });

      if (data.tms.length > 0) {
        setSelectedTeamId((prev) => prev || data.tms[0].id);
      }
      setActiveProject((prev) => {
        if (data.projs.length === 0) return null;
        const synced = prev ? data.projs.find((p) => p.id === prev.id) : undefined;
        return synced || data.projs[0];
      });
    },
    [user]
  );

  const loadWorkspace = useCallback(async () => {
    const capturedUid = user?.uid || '';
    if (!capturedUid) return;
    const data = await fetchWorkspaceData();
    if (data) applyWorkspaceData(data, capturedUid);
  }, [applyWorkspaceData, fetchWorkspaceData, user?.uid]);

  useEffect(() => {
    activeUidRef.current = ownerUid;
    let active = true;
    const capturedUid = ownerUid;
    if (!capturedUid) return;
    void (async () => {
      const data = await fetchWorkspaceData();
      if (!active || !data || activeUidRef.current !== capturedUid) return;
      applyWorkspaceData(data, capturedUid);
    })();
    return () => {
      active = false;
    };
  }, [applyWorkspaceData, fetchWorkspaceData, emailVerified, ownerUid]);

  useEffect(() => {
    if (!ownerUid || editingProjectId) return;
    if (projectTitle || problemStatement || proposedSolution || targetUsers || projectNotes) {
      saveOfflineDraftWork(
        'builder_project',
        {
          projectTitle,
          problemStatement,
          proposedSolution,
          targetUsers,
          projectNotes,
          techText
        },
        ownerUid
      );
    } else {
      clearOfflineDraftWork('builder_project', ownerUid);
    }
  }, [
    ownerUid,
    editingProjectId,
    projectTitle,
    problemStatement,
    proposedSolution,
    targetUsers,
    projectNotes,
    techText
  ]);

  const resetProjectForm = () => {
    setEditingProjectId(null);
    setProjectTitle('');
    setProblemStatement('');
    setProposedSolution('');
    setTargetUsers('');
    setProjectNotes('');
    setTechText('React, TypeScript, Firebase');
    setProjectStatus('building');
    if (ownerUid) {
      clearOfflineDraftWork('builder_project', ownerUid);
    }
  };

  const loadProjectIntoForm = (p: Project) => {
    setEditingProjectId(p.id);
    setSelectedTeamId(p.teamId);
    setProjectTitle(p.title);
    setProblemStatement(p.problemStatement || '');
    setProposedSolution(p.proposedSolution || '');
    setTargetUsers(p.targetUsers || '');
    setProjectNotes(p.notes || '');
    setTechText((p.technologies || []).join(', '));
    setProjectStatus(p.status === 'ideation' ? 'ideation' : 'building');
    setErrorMsg('');
    setFeedback('');
  };

  const handleWithdrawReg = async (reg: HackathonRegistration) => {
    if (!user || !emailVerified) return;
    if (confirmWithdrawRegId !== reg.id) {
      setConfirmWithdrawRegId(reg.id);
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await withdrawParticipantRegistration({
        registration: reg,
        actorId: user.uid,
        actorName: profile?.displayName || user.displayName || 'Participant',
        confirmed: true
      });
      setConfirmWithdrawRegId(null);
      await loadWorkspace();
      setFeedback(locale === 'ar' ? 'تم سحب التسجيل.' : 'Registration withdrawn.');
    } catch (err) {
      setConfirmWithdrawRegId(null);
      setErrorMsg(formatActionableError(err, 'Failed to withdraw registration'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteReg = async (reg: HackathonRegistration) => {
    if (!user || !emailVerified) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await deleteRegistration(reg.id);
      await loadWorkspace();
      setFeedback(locale === 'ar' ? 'تم حذف التسجيل.' : 'Registration deleted.');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to delete registration'));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPendingReg = async (reg: HackathonRegistration) => {
    if (!user || !emailVerified) return;
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await approveOwnPendingRegistration(reg.id);
      await loadWorkspace();
      setFeedback(
        locale === 'ar'
          ? 'تم تأكيد تسجيلك وتفعيله! يمكنك الآن إنشاء فريق أو الانضمام إلى فريق.'
          : 'Registration confirmed and approved! Team creation is now enabled.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to confirm registration'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTeam = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم حساب موثق البريد لإنشاء فريق.'
          : 'Verified account required to create a team.'
      );
      return;
    }
    const hack = hackathons.find((h) => h.id === teamHackathonId);
    if (!hack) {
      setErrorMsg(locale === 'ar' ? 'اختر هاكاثوناً منشوراً أولاً.' : 'Select a published hackathon first.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      let verification = await resolveApprovedRegistrationForHackathon(user.uid, hack.id);
      if (
        !verification.approved &&
        verification.status === 'pending' &&
        verification.registration &&
        hack.registrationApprovalMode !== 'manual'
      ) {
        await approveOwnPendingRegistration(verification.registration.id);
        verification = await resolveApprovedRegistrationForHackathon(user.uid, hack.id);
      }
      if (!verification.approved) {
        setErrorMsg(
          locale === 'ar'
            ? verification.status === 'pending'
              ? hack.registrationApprovalMode === 'manual'
                ? 'طلب تسجيلك في هذا الهاكاثون بانتظار موافقة المنظّم قبل إنشاء الفريق.'
                : 'يلزم تأكيد تسجيلك المعلق قبل إنشاء فريق لهذا الهاكاثون.'
              : verification.status === 'rejected'
                ? 'تم رفض تسجيلك في هذا الهاكاثون من قِبل المنظم.'
                : verification.status === 'withdrawn'
                  ? 'تم سحب تسجيلك. أعد التقديم في صفحة استكشاف الهاكاثونات قبل انتهاء الموعد.'
                  : 'يجب التسجيل في هذا الهاكاثون أولاً من صفحة استكشاف الهاكاثونات.'
            : verification.status === 'pending' && hack.registrationApprovalMode === 'manual'
              ? 'Your registration is awaiting organizer approval before creating a team.'
              : verification.reason
        );
        setBusy(false);
        return;
      }
      const { id, joinCode } = await createTeamWithLeader({
        hackathonId: hack.id,
        organizerId: hack.organizerId,
        name: teamName,
        description: '',
        leaderId: user.uid,
        memberIds: [user.uid],
        memberNames: [profile?.displayName || user.displayName || 'Builder'],
        lookingForRoles: lookingRoles.split(',').map((s) => s.trim()).filter(Boolean),
        track: teamTrack || hack.tracks?.[0] || 'General',
        status: 'forming'
      });
      setTeamName('');
      setSelectedTeamId(id);
      setLeaderJoinCodes((prev) => ({ ...prev, [id]: joinCode }));
      await loadWorkspace();
      setFeedback(
        locale === 'ar'
          ? `تم إنشاء الفريق! رمز الدعوة القابل لإعادة الاستخدام (احفظه الآن — لا يُخزن كنص صريح): ${joinCode}`
          : `Team created! Reusable invite code (copy now — never stored in plaintext): ${joinCode}`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to create team'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTeamEdit = async (tm: Team) => {
    if (!user || !emailVerified || tm.leaderId !== user.uid) return;
    if (editTeamName.trim().length < 2) {
      setErrorMsg(locale === 'ar' ? 'اسم الفريق مطلوب.' : 'Team name must be at least 2 characters.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      await updateTeamDetails(tm.id, {
        name: editTeamName,
        description: tm.description || '',
        track: editTeamTrack,
        lookingForRoles: editTeamRoles.split(',').map((s) => s.trim()).filter(Boolean),
        status: tm.status
      });
      setEditingTeamId(null);
      await loadWorkspace();
      setFeedback(locale === 'ar' ? 'تم تحديث بيانات الفريق.' : 'Team details updated.');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to update team'));
    } finally {
      setBusy(false);
    }
  };

  const handleLockTeam = async (tm: Team) => {
    if (!user || !emailVerified || tm.leaderId !== user.uid) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await updateTeamDetails(tm.id, {
        name: tm.name,
        description: tm.description || '',
        track: tm.track || '',
        lookingForRoles: tm.lookingForRoles || [],
        status: 'locked'
      });
      await loadWorkspace();
      setFeedback(locale === 'ar' ? 'تم قفل تشكيلة الفريق.' : 'Team roster locked.');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to lock team'));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveMember = async (tm: Team, targetUid: string) => {
    if (!user || !emailVerified || tm.leaderId !== user.uid || targetUid === tm.leaderId) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await removeTeamMember(tm.id, targetUid);
      await loadWorkspace();
      setFeedback(locale === 'ar' ? 'تمت إزالة العضو من الفريق.' : 'Member removed from team.');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to remove team member'));
    } finally {
      setBusy(false);
    }
  };

  const handleTransferLeadership = async (tm: Team, newLeaderUid: string, newLeaderName: string) => {
    if (!user || !emailVerified || tm.leaderId !== user.uid || newLeaderUid === tm.leaderId) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await transferTeamLeadership(tm.id, newLeaderUid);
      await loadWorkspace();
      setFeedback(
        locale === 'ar'
          ? `تم نقل قيادة الفريق إلى ${newLeaderName}.`
          : `Team leadership transferred to ${newLeaderName}.`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to transfer team leadership'));
    } finally {
      setBusy(false);
    }
  };

  const handleLeaveTeam = async (tm: Team) => {
    if (!user || !emailVerified || tm.leaderId === user.uid) return;
    setBusy(true);
    setErrorMsg('');
    try {
      await leaveTeam(tm.id, user.uid);
      await loadWorkspace();
      setFeedback(locale === 'ar' ? `غادرت فريق "${tm.name}".` : `Left team "${tm.name}".`);
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to leave team'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTeam = async (tm: Team) => {
    if (!user || !emailVerified || tm.leaderId !== user.uid || tm.status !== 'forming') return;
    setBusy(true);
    setErrorMsg('');
    try {
      await deleteFormingTeam(tm.id);
      if (projects.some((p) => p.teamId === tm.id && p.id === editingProjectId)) {
        resetProjectForm();
      }
      await loadWorkspace();
      setFeedback(locale === 'ar' ? `تم حذف الفريق "${tm.name}".` : `Forming team "${tm.name}" deleted.`);
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to delete team'));
    } finally {
      setBusy(false);
    }
  };

  const handleRotateJoinCode = async (teamId: string) => {
    if (!user || !emailVerified) return;
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const nextCode = await rotateTeamJoinCode(teamId);
      setLeaderJoinCodes((prev) => ({ ...prev, [teamId]: nextCode }));
      setLeaderCodeActive((prev) => ({ ...prev, [teamId]: true }));
      setFeedback(
        locale === 'ar'
          ? `تم إصدار رمز انضمام جديد قابل لإعادة الاستخدام (تم إبطال الرمز السابق): ${nextCode}`
          : `New reusable join code issued (previous code invalidated, never stored in plaintext): ${nextCode}`
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to rotate join code'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeJoinCode = async (teamId: string) => {
    if (!user || !emailVerified) return;
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      await revokeTeamJoinCode(teamId);
      setLeaderJoinCodes((prev) => {
        const next = { ...prev };
        delete next[teamId];
        return next;
      });
      setLeaderCodeActive((prev) => ({ ...prev, [teamId]: false }));
      setFeedback(
        locale === 'ar'
          ? 'تم إبطال رمز الدعوة. يمكنك تدويره في أي وقت لإصدار رمز جديد.'
          : 'Team join code revoked. Rotate anytime to issue a new invite code.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to revoke join code'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyJoinCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback(locale === 'ar' ? 'تم نسخ رمز الدعوة القابل لإعادة الاستخدام.' : 'Reusable invite code copied to clipboard.');
    } catch {
      setFeedback(`Invite code: ${code}`);
    }
  };

  const handleJoinByCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم حساب موثق البريد للانضمام إلى فريق.'
          : 'Verified account required to join a team.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setFeedback('');
    try {
      const joined = await joinTeamByCode(
        joinCodeInput,
        user.uid,
        profile?.displayName || user.displayName || 'Builder'
      );
      if (!joined) {
        setErrorMsg(
          locale === 'ar'
            ? 'لا يوجد فريق نشط يطابق رمز الانضمام المدخل.'
            : 'No active forming team matched that join code.'
        );
      } else {
        setJoinCodeInput('');
        await loadWorkspace();
        setFeedback(
          locale === 'ar'
            ? `تم الانضمام إلى فريق "${joined.name}" بنجاح.`
            : `Joined team "${joined.name}" successfully.`
        );
      }
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to join team'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProject = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم حساب موثق البريد لحفظ المشروع.'
          : 'Verified account required to save a project.'
      );
      return;
    }
    const editingExisting = editingProjectId
      ? projects.find((p) => p.id === editingProjectId)
      : undefined;
    const team = teams.find((tm) => tm.id === (editingExisting?.teamId || selectedTeamId));
    if (!team && !editingExisting) {
      setErrorMsg(
        locale === 'ar'
          ? 'أنشئ فريقاً أو انضم إلى فريق قبل إنشاء مشروع.'
          : 'Create or join a team before creating a project.'
      );
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      const targetId = editingExisting?.id || generateFirestoreId('proj');
      const syncedMemberIds = team ? team.memberIds : editingExisting!.memberIds;
      const syncedMemberNames = team ? team.memberNames : editingExisting?.memberNames;
      const membershipChanged = Boolean(
        editingExisting &&
          team &&
          (editingExisting.memberIds.length !== team.memberIds.length ||
            !editingExisting.memberIds.every((id, idx) => id === team.memberIds[idx]))
      );
      const payload: Omit<Project, 'createdAt' | 'updatedAt'> = {
        id: targetId,
        hackathonId: editingExisting?.hackathonId || team!.hackathonId,
        organizerId: editingExisting?.organizerId || team!.organizerId,
        teamId: editingExisting?.teamId || team!.id,
        ownerId: editingExisting?.ownerId || user.uid,
        memberIds: syncedMemberIds,
        ...(syncedMemberNames ? { memberNames: syncedMemberNames } : {}),
        title: projectTitle,
        problemStatement,
        proposedSolution,
        targetUsers,
        technologies: techText.split(',').map((s) => s.trim()).filter(Boolean),
        roadmap: editingExisting?.roadmap || [],
        tasks: editingExisting?.tasks || [],
        notes: projectNotes,
        aiMentorApprovedSummary: editingExisting?.aiMentorApprovedSummary || '',
        status: projectStatus
      };
      await saveProject(
        payload,
        !editingExisting,
        membershipChanged ? { updateMembership: true } : undefined
      );
      resetProjectForm();
      await loadWorkspace();
      setActiveProject(payload);
      setFeedback(
        editingExisting
          ? locale === 'ar'
            ? 'تم تحديث بيانات المشروع.'
            : 'Project workspace updated.'
          : locale === 'ar'
            ? 'تم إنشاء مساحة المشروع.'
            : 'Project workspace created.'
      );
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to save project'));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProject = async (p: Project) => {
    if (!user || !emailVerified || p.ownerId !== user.uid || p.status === 'submitted') return;
    setBusy(true);
    setErrorMsg('');
    try {
      await deleteProject(p.id);
      if (editingProjectId === p.id) resetProjectForm();
      if (activeProject?.id === p.id) setActiveProject(null);
      await loadWorkspace();
      setFeedback(locale === 'ar' ? 'تم حذف المشروع.' : 'Project deleted.');
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to delete project'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddTask = async () => {
    if (!user || !emailVerified) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم حساب موثق لإضافة المهام.'
          : 'Verified account required to add tasks.'
      );
      return;
    }
    if (!activeProject || !newTaskTitle.trim()) return;
    const task: ProjectTask = {
      id: generateFirestoreId('tsk'),
      title: newTaskTitle.trim(),
      assigneeName: profile?.displayName || 'Team',
      status: 'todo',
      dueDate: ''
    };
    const updated = { ...activeProject, tasks: [...(activeProject.tasks || []), task] };
    setBusy(true);
    setErrorMsg('');
    try {
      await saveProject(updated, false);
      setActiveProject(updated);
      setNewTaskTitle('');
      await loadWorkspace();
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to save task'));
    } finally {
      setBusy(false);
    }
  };

  const toggleTaskStatus = async (taskId: string) => {
    if (!user || !emailVerified || !activeProject) {
      setErrorMsg(
        locale === 'ar'
          ? 'يلزم حساب موثق لتحديث حالة المهام.'
          : 'Verified account required to update tasks.'
      );
      return;
    }
    const nextOrder: Record<ProjectTask['status'], ProjectTask['status']> = {
      todo: 'in_progress',
      in_progress: 'done',
      done: 'todo'
    };
    const nextTasks = (activeProject.tasks || []).map((tsk) =>
      tsk.id === taskId ? { ...tsk, status: nextOrder[tsk.status] } : tsk
    );
    const updated = { ...activeProject, tasks: nextTasks };
    setBusy(true);
    setErrorMsg('');
    try {
      await saveProject(updated, false);
      setActiveProject(updated);
    } catch (err) {
      setErrorMsg(formatActionableError(err, 'Failed to update task status'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t.sidebar.builder}
        description={
          locale === 'ar'
            ? 'أدر تسجيلاتك، كوّن فريقك أو انضم برمز دعوة، ونظّم مهام مشروعك.'
            : 'Manage hackathon registrations, team formation, and project tasks.'
        }
        icon={<Users className="h-5 w-5" />}
      />

      {errorMsg && <StatusAlert tone="error">{errorMsg}</StatusAlert>}
      {feedback && <StatusAlert tone="success">{feedback}</StatusAlert>}

      {/* Registrations + Team Formation */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-6">
          <div className={`${CARD_CLS} p-5 space-y-3`}>
            {(() => {
              const resolvedRegistrations = Array.from(
                indexRegistrationsByHackathon(registrations, user?.uid).values()
              );
              return (
                <>
                  <h2 className="font-display text-base font-semibold text-[#0F172A]">
                    {locale === 'ar' ? 'الهاكاثونات المسجل بها' : 'Registered Hackathons'} (
                    {resolvedRegistrations.length})
                  </h2>
                  {resolvedRegistrations.length === 0 ? (
                    <EmptyStateCard
                      icon={<Users className="h-5 w-5" />}
                      title={locale === 'ar' ? 'لا توجد تسجيلات بعد' : 'No registrations yet'}
                      description={
                        locale === 'ar'
                          ? 'انتقل إلى استكشاف الهاكاثونات للتسجيل في منافسة.'
                          : 'Visit Discover Hackathons to register for a competition.'
                      }
                      action={
                        <Link to="/app/discover" className={BTN_PRIMARY_CLS}>
                          {t.sidebar.discover}
                        </Link>
                      }
                    />
                  ) : (
                    <div className="space-y-2.5">
                      {resolvedRegistrations.map((reg) => {
                        const h = hackathons.find((x) => x.id === reg.hackathonId);
                        const isConfirming = confirmWithdrawRegId === reg.id;
                        const regTone =
                          reg.status === 'approved'
                            ? 'success'
                            : reg.status === 'rejected'
                              ? 'danger'
                              : reg.status === 'withdrawn'
                                ? 'neutral'
                                : 'warning';
                        return (
                          <div
                            key={reg.id}
                            className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-3.5 text-xs space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A]">
                                {h?.title || reg.hackathonId}
                              </span>
                              <StatusChip tone={regTone}>
                                {formatRegistrationStatus(reg.status, locale)}
                              </StatusChip>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                              <span>{reg.preferredTrack}</span>
                              <div className="flex flex-wrap items-center gap-2">
                                {reg.status === 'pending' &&
                                  h?.registrationApprovalMode !== 'manual' &&
                                  emailVerified &&
                                  (!h || (h.status === 'published' && !isDeadlinePassed(h.registrationDeadline))) && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleConfirmPendingReg(reg)}
                                      className="rounded-full bg-[#EFF6FF] border border-[#38BDF8]/45 px-2.5 py-1.5 min-h-[36px] sm:min-h-0 font-semibold text-[#2563EB] hover:bg-[#DBEAFE]"
                                    >
                                      {locale === 'ar' ? 'تأكيد وتفعيل' : 'Confirm'}
                                    </button>
                                  )}
                                {(reg.status === 'pending' || reg.status === 'approved') &&
                                  !isConfirming && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => setConfirmWithdrawRegId(reg.id)}
                                      className="rounded-full bg-[#EDE9FE]/70 border border-[#7C3AED]/30 px-2.5 py-1.5 min-h-[36px] sm:min-h-0 font-medium text-[#7C3AED] hover:bg-[#EDE9FE]"
                                    >
                                      {locale === 'ar' ? 'سحب' : 'Withdraw'}
                                    </button>
                                  )}
                                {(reg.status === 'pending' || reg.status === 'withdrawn') && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      setConfirmDeleteTarget({ type: 'registration', registration: reg })
                                    }
                                    className="rounded-full bg-rose-50 border border-rose-200 px-2.5 py-1.5 min-h-[36px] sm:min-h-0 font-medium text-rose-700 hover:bg-rose-100"
                                  >
                                    {t.common.delete}
                                  </button>
                                )}
                              </div>
                            </div>
                            {isConfirming && (
                              <div className="rounded-2xl border border-[#7C3AED]/30 bg-[#EDE9FE]/70 p-3 text-[11px] text-[#4C1D95] space-y-2">
                                <div>
                                  {reg.status === 'approved'
                                    ? locale === 'ar'
                                      ? 'تأكيد سحب التسجيل المقبول؟ ستفقد أهلية إنشاء فريق حتى إعادة التقديم قبل انتهاء الموعد.'
                                      : 'Confirm withdrawing this approved registration? You will lose team creation eligibility until you re-apply before the deadline.'
                                    : locale === 'ar'
                                      ? 'تأكيد سحب هذا التسجيل؟'
                                      : 'Confirm withdrawing this registration?'}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleWithdrawReg(reg)}
                                    className="rounded-full bg-[#7C3AED] px-3 py-1.5 min-h-[36px] sm:min-h-0 font-semibold text-[#FFFFFF] hover:bg-[#6D28D9] disabled:opacity-50"
                                  >
                                    {locale === 'ar' ? 'تأكيد السحب' : 'Confirm Withdraw'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setConfirmWithdrawRegId(null)}
                                    className="rounded-full border border-[#DBEAFE] bg-[#FFFFFF] px-3 py-1.5 min-h-[36px] sm:min-h-0 font-semibold text-[#0F172A] hover:bg-[#EFF6FF]"
                                  >
                                    {t.common.cancel}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          <form
            onSubmit={(e) => void handleCreateTeam(e)}
            className={`${CARD_CLS} p-5 space-y-3`}
          >
            <h2 className="font-display text-base font-semibold flex items-center gap-2 text-[#0F172A]">
              <Users className="h-4 w-4 text-[#3B82F6]" />
              <span>{locale === 'ar' ? 'إنشاء فريق جديد' : 'Create a Team'}</span>
            </h2>
            {(() => {
              const regByHackathon = indexRegistrationsByHackathon(registrations, user?.uid);
              const selectedHack = hackathons.find((h) => h.id === teamHackathonId);
              const selectedReg = teamHackathonId
                ? selectPreferredRegistration(registrations, teamHackathonId, user?.uid)
                : null;
              const isSelectedApproved = selectedReg?.status === 'approved';
              const isSelectedManual = selectedHack?.registrationApprovalMode === 'manual';
              const isSelectedPendingEligible = Boolean(
                selectedReg?.status === 'pending' &&
                  !isSelectedManual &&
                  selectedHack &&
                  selectedHack.status === 'published' &&
                  !isDeadlinePassed(selectedHack.registrationDeadline)
              );
              const canCreateTeam = Boolean(
                teamHackathonId &&
                  (isSelectedApproved || isSelectedPendingEligible) &&
                  emailVerified
              );

              return (
                <>
                  <select
                    value={teamHackathonId}
                    onChange={(e) => setTeamHackathonId(e.target.value)}
                    className={`${SELECT_CLS} w-full`}
                  >
                    {hackathons.map((h) => {
                      const reg = regByHackathon.get(h.id);
                      const statusLabel = reg
                        ? reg.status === 'approved'
                          ? (locale === 'ar' ? ' (مقبول)' : ' (Approved)')
                          : reg.status === 'pending'
                            ? h.registrationApprovalMode === 'manual'
                              ? (locale === 'ar' ? ' (بانتظار المنظّم)' : ' (Awaiting Organizer)')
                              : (locale === 'ar' ? ' (بانتظار التأكيد)' : ' (Pending Confirmation)')
                            : reg.status === 'rejected'
                              ? (locale === 'ar' ? ' (مرفوض)' : ' (Rejected)')
                              : (locale === 'ar' ? ' (منسحب)' : ' (Withdrawn)')
                        : (locale === 'ar' ? ' (غير مسجل)' : ' (Not Registered)');
                      return (
                        <option key={h.id} value={h.id}>
                          {h.title}{statusLabel}
                        </option>
                      );
                    })}
                  </select>

                  {teamHackathonId && !emailVerified && (
                    <StatusAlert tone="warning">
                      {locale === 'ar'
                        ? 'يرجى تأكيد بريدك الإلكتروني لتمكين إنشاء الفريق.'
                        : 'Verify your email address before creating a team.'}
                    </StatusAlert>
                  )}

                  {teamHackathonId && emailVerified && isSelectedApproved && (
                    <StatusAlert tone="success">
                      {locale === 'ar'
                        ? 'تمت الموافقة — إنشاء الفريق متاح'
                        : 'Approved — Team creation enabled'}
                    </StatusAlert>
                  )}

                  {teamHackathonId && emailVerified && !isSelectedApproved && (
                    <StatusAlert
                      tone={selectedReg?.status === 'rejected' ? 'error' : 'warning'}
                      action={
                        selectedReg?.status === 'pending' && isSelectedPendingEligible ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleConfirmPendingReg(selectedReg)}
                            className="rounded-full bg-gradient-to-r from-[#2563EB] to-[#4F46E5] px-3 py-1.5 min-h-[36px] text-[11px] font-semibold text-[#FFFFFF] hover:brightness-110 disabled:opacity-50"
                          >
                            {locale === 'ar' ? 'تأكيد وتفعيل التسجيل' : 'Confirm & Activate Registration'}
                          </button>
                        ) : undefined
                      }
                    >
                      {selectedReg?.status === 'pending'
                        ? isSelectedManual
                          ? locale === 'ar'
                            ? 'طلب تسجيلك بانتظار مراجعة وموافقة المنظّم. سيتم تفعيل إنشاء الفرق فور اعتماد المنظّم.'
                            : 'Your registration is awaiting organizer approval. Team creation will unlock once approved.'
                          : isSelectedPendingEligible
                            ? locale === 'ar'
                              ? 'تسجيلك قيد الانتظار. اضغط لتأكيده فوراً أو أرسل النموذج لتفعيله وإنشاء الفريق تلقائياً.'
                              : 'Your registration is still pending. Confirm below or submit this form to activate it immediately and create your team.'
                            : locale === 'ar'
                              ? 'تسجيلك معلق وقد انتهى الموعد النهائي للتسجيل في هذا الهاكاثون.'
                              : 'Your registration is pending and the registration deadline for this hackathon has passed.'
                        : selectedReg?.status === 'rejected'
                          ? locale === 'ar'
                            ? 'تم رفض تسجيلك في هذا الهاكاثون من قِبل المنظم.'
                            : 'Your registration for this hackathon was rejected by the organizer.'
                          : selectedReg?.status === 'withdrawn'
                            ? locale === 'ar'
                              ? 'تم سحب تسجيلك. أعد التقديم في صفحة استكشاف الهاكاثونات قبل انتهاء الموعد.'
                              : 'Your registration was withdrawn. Re-apply in Discover Hackathons before the deadline to unlock team creation.'
                            : locale === 'ar'
                              ? 'أنت غير مسجل في هذا الهاكاثون بعد. سجّل من صفحة استكشاف الهاكاثونات لتفعيل إنشاء الفريق فوراً.'
                              : 'Not registered for this hackathon yet. Register in Discover Hackathons to unlock team creation immediately.'}
                    </StatusAlert>
                  )}

                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={teamName}
                    onChange={(e) => setTeamName(e.target.value)}
                    placeholder={locale === 'ar' ? 'اسم الفريق' : 'Team name'}
                    className={INPUT_CLS}
                  />
                  <input
                    type="text"
                    value={teamTrack}
                    onChange={(e) => setTeamTrack(e.target.value)}
                    placeholder={locale === 'ar' ? 'المسار (اختياري)' : 'Track (optional)'}
                    className={INPUT_CLS}
                  />
                  <input
                    type="text"
                    value={lookingRoles}
                    onChange={(e) => setLookingRoles(e.target.value)}
                    placeholder={
                      locale === 'ar'
                        ? 'الأدوار المطلوبة (مفصولة بفاصلة)'
                        : 'Looking for roles (comma-separated)'
                    }
                    className={INPUT_CLS}
                  />
                  <button
                    type="submit"
                    disabled={busy || !canCreateTeam}
                    className={`${BTN_PRIMARY_CLS} w-full`}
                  >
                    {locale === 'ar' ? 'إنشاء الفريق' : 'Create Team'}
                  </button>
                </>
              );
            })()}
          </form>

          <form
            onSubmit={(e) => void handleJoinByCode(e)}
            className={`${CARD_CLS} p-5 space-y-3`}
          >
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">
              {locale === 'ar' ? 'الانضمام لفريق برمز الدعوة' : 'Join Team by Code'}
            </h2>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                required
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value)}
                placeholder="HM-XXXXX"
                className={`${INPUT_CLS} flex-1 font-mono uppercase`}
              />
              <button
                type="submit"
                disabled={busy}
                className={BTN_SECONDARY_CLS}
              >
                {locale === 'ar' ? 'انضمام' : 'Join'}
              </button>
            </div>
          </form>
        </div>

        {/* Right column: My Teams + Project Workspace */}
        <div className="lg:col-span-7 space-y-6">
          <div className={`${CARD_CLS} p-5 space-y-3`}>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              {locale === 'ar' ? 'فرقي' : 'My Teams'} ({teams.length})
            </h2>
            {teams.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                {locale === 'ar' ? 'لست منضماً إلى أي فريق بعد.' : 'You are not in a team yet.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {teams.map((tm) => {
                  const isLeader = tm.leaderId === user?.uid;
                  const ephemCode = leaderJoinCodes[tm.id];
                  const codeActive = Boolean(leaderCodeActive[tm.id]);
                  const roster = teamMembersMap[tm.id] || [];
                  const isEditingThisTeam = editingTeamId === tm.id;
                  const teamTone =
                    tm.status === 'submitted'
                      ? 'success'
                      : tm.status === 'locked'
                        ? 'warning'
                        : 'accent';
                  return (
                    <div
                      key={tm.id}
                      className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-4 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-[#0F172A]">
                            {tm.name}
                          </span>
                          <StatusChip tone={isLeader ? 'accent' : 'info'}>
                            <Crown className="h-3 w-3" />
                            <span>
                              {isLeader
                                ? locale === 'ar'
                                  ? 'قائد الفريق'
                                  : 'Team Leader'
                                : locale === 'ar'
                                  ? 'عضو فريق'
                                  : 'Team Member'}
                            </span>
                          </StatusChip>
                          <StatusChip tone={teamTone}>
                            {formatTeamStatus(tm.status, locale)}
                          </StatusChip>
                        </div>
                        {isLeader ? (
                          <StatusChip tone={codeActive ? 'success' : 'neutral'}>
                            {codeActive
                              ? locale === 'ar'
                                ? 'رمز الدعوة نشط'
                                : 'Invite code active'
                              : locale === 'ar'
                                ? 'رمز الدعوة معطّل'
                                : 'Invite code revoked'}
                          </StatusChip>
                        ) : (
                          <span className="text-[11px] text-[#64748B]">
                            {locale === 'ar' ? 'الرمز لدى قائد الفريق' : 'Leader-only code'}
                          </span>
                        )}
                      </div>

                      <div className="text-[#64748B]">
                        {locale === 'ar' ? 'المسار:' : 'Track:'} {tm.track || 'General'} ·{' '}
                        {locale === 'ar' ? 'الأعضاء:' : 'Members:'}{' '}
                        <span className="font-mono tabular-nums text-[#2563EB] font-semibold">{tm.memberIds.length}</span>
                      </div>

                      {/* Member Roster */}
                      <div className="flex flex-wrap gap-2">
                        {roster.length > 0
                          ? roster.map((m) => (
                              <div
                                key={m.uid}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DBEAFE] bg-[#FFFFFF] px-2.5 py-1"
                              >
                                <span className="font-medium text-[#0F172A]">
                                  {m.displayName}
                                </span>
                                <span className="text-[10px] text-[#64748B]">({m.roleInTeam})</span>
                                {isLeader && m.uid !== tm.leaderId && (
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleTransferLeadership(tm, m.uid, m.displayName)}
                                      title={locale === 'ar' ? 'نقل القيادة' : 'Transfer leadership'}
                                      className="p-1 text-[#2563EB] hover:text-[#1D4ED8]"
                                    >
                                      <Crown className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        setConfirmDeleteTarget({
                                          type: 'remove_member',
                                          team: tm,
                                          memberUid: m.uid,
                                          memberName: m.displayName
                                        })
                                      }
                                      title={locale === 'ar' ? 'إزالة العضو' : 'Remove member'}
                                      className="p-1 text-rose-600 hover:text-rose-500"
                                    >
                                      <UserMinus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            ))
                          : (tm.memberNames || []).map((name, i) => (
                              <span
                                key={`${name}-${i}`}
                                className="rounded-lg border border-[#DBEAFE] bg-[#FFFFFF] text-[#0F172A] px-2.5 py-1"
                              >
                                {name}
                              </span>
                            ))}
                      </div>

                      {isEditingThisTeam && isLeader && (
                        <div className="rounded-xl border border-[#60A5FA]/50 bg-[#FFFFFF] p-3 space-y-2.5">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="text"
                              value={editTeamName}
                              onChange={(e) => setEditTeamName(e.target.value)}
                              placeholder={locale === 'ar' ? 'اسم الفريق' : 'Team name'}
                              className={INPUT_CLS}
                            />
                            <input
                              type="text"
                              value={editTeamTrack}
                              onChange={(e) => setEditTeamTrack(e.target.value)}
                              placeholder={locale === 'ar' ? 'المسار' : 'Track'}
                              className={INPUT_CLS}
                            />
                            <input
                              type="text"
                              value={editTeamRoles}
                              onChange={(e) => setEditTeamRoles(e.target.value)}
                              placeholder={locale === 'ar' ? 'الأدوار المطلوبة' : 'Looking for roles'}
                              className={INPUT_CLS}
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingTeamId(null)}
                              className={BTN_SECONDARY_CLS}
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveTeamEdit(tm)}
                              className={BTN_PRIMARY_CLS}
                            >
                              {t.common.save}
                            </button>
                          </div>
                        </div>
                      )}

                      {isLeader ? (
                        <div className="pt-2 border-t border-[#DBEAFE] space-y-2">
                          {ephemCode && (
                            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#FFFFFF] border border-[#DBEAFE] px-3 py-1.5">
                              <span
                                className="font-mono text-xs text-[#2563EB] font-semibold truncate"
                                title={ephemCode}
                              >
                                {ephemCode}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleCopyJoinCode(ephemCode)}
                                className="inline-flex items-center gap-1 min-h-[36px] sm:min-h-0 px-2 text-xs text-[#64748B] hover:text-[#0F172A]"
                              >
                                <Copy className="h-3.5 w-3.5 text-[#3B82F6]" />
                                <span>{locale === 'ar' ? 'نسخ' : 'Copy'}</span>
                              </button>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRotateJoinCode(tm.id)}
                              className="inline-flex items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-[#FFFFFF] text-[#0F172A] px-3 py-1.5 min-h-[40px] sm:min-h-[32px] text-[11px] font-medium hover:bg-[#EFF6FF] disabled:opacity-50"
                            >
                              <RefreshCw className="h-3 w-3 text-[#3B82F6]" />
                              <span>{locale === 'ar' ? 'تدوير الرمز' : 'Rotate Code'}</span>
                            </button>
                            {codeActive && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDeleteTarget({ type: 'revoke_code', team: tm })}
                                className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 min-h-[40px] sm:min-h-[32px] text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                              >
                                <ShieldOff className="h-3 w-3" />
                                <span>{locale === 'ar' ? 'إبطال' : 'Revoke'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditingTeamId(tm.id);
                                setEditTeamName(tm.name);
                                setEditTeamTrack(tm.track || '');
                                setEditTeamRoles((tm.lookingForRoles || []).join(', '));
                              }}
                              className="inline-flex items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-[#FFFFFF] text-[#0F172A] px-3 py-1.5 min-h-[40px] sm:min-h-[32px] text-[11px] font-medium hover:bg-[#EFF6FF]"
                            >
                              <Edit3 className="h-3 w-3 text-[#3B82F6]" />
                              <span>{t.common.edit}</span>
                            </button>
                            {tm.status === 'forming' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmDeleteTarget({ type: 'lock_team', team: tm })}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-[#7C3AED]/30 bg-[#EDE9FE]/70 px-3 py-1.5 min-h-[40px] sm:min-h-[32px] text-[11px] font-medium text-[#7C3AED] hover:bg-[#EDE9FE]"
                                >
                                  <Lock className="h-3 w-3" />
                                  <span>{locale === 'ar' ? 'قفل التشكيلة' : 'Lock Team'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => setConfirmDeleteTarget({ type: 'team', team: tm })}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 min-h-[40px] sm:min-h-[32px] text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>{t.common.delete}</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="pt-2 border-t border-[#DBEAFE] flex justify-end">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmDeleteTarget({ type: 'leave_team', team: tm })}
                            className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 min-h-[40px] sm:min-h-[32px] text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                          >
                            <LogOut className="h-3 w-3" />
                            <span>{locale === 'ar' ? 'مغادرة الفريق' : 'Leave Team'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => void handleSaveProject(e)}
            className={`${CARD_CLS} p-5 space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                {editingProjectId
                  ? locale === 'ar'
                    ? 'تعديل المشروع'
                    : 'Edit Team Project'
                  : locale === 'ar'
                    ? 'إنشاء مشروع الفريق'
                    : 'Create Team Project'}
              </h2>
              {editingProjectId && (
                <button
                  type="button"
                  onClick={resetProjectForm}
                  className={BTN_SECONDARY_CLS}
                >
                  {locale === 'ar' ? 'مشروع جديد' : 'New Project'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                value={selectedTeamId}
                disabled={Boolean(editingProjectId)}
                onChange={(e) => setSelectedTeamId(e.target.value)}
                className={SELECT_CLS}
              >
                <option value="">{locale === 'ar' ? 'اختر فريقاً...' : 'Select team...'}</option>
                {teams.map((tm) => (
                  <option key={tm.id} value={tm.id}>
                    {tm.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                minLength={2}
                value={projectTitle}
                onChange={(e) => setProjectTitle(e.target.value)}
                placeholder={locale === 'ar' ? 'عنوان المشروع' : 'Project title'}
                className={INPUT_CLS}
              />
              <select
                value={projectStatus}
                onChange={(e) => setProjectStatus(e.target.value as 'ideation' | 'building')}
                className={SELECT_CLS}
              >
                <option value="ideation">{locale === 'ar' ? 'بلورة الفكرة' : 'Ideation'}</option>
                <option value="building">{locale === 'ar' ? 'قيد البناء' : 'Building'}</option>
              </select>
            </div>
            <textarea
              rows={2}
              value={problemStatement}
              onChange={(e) => setProblemStatement(e.target.value)}
              placeholder={locale === 'ar' ? 'وصف المشكلة' : 'Problem statement'}
              className={`${INPUT_CLS} text-xs`}
            />
            <textarea
              rows={2}
              value={proposedSolution}
              onChange={(e) => setProposedSolution(e.target.value)}
              placeholder={locale === 'ar' ? 'الحل المقترح' : 'Proposed solution'}
              className={`${INPUT_CLS} text-xs`}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={targetUsers}
                onChange={(e) => setTargetUsers(e.target.value)}
                placeholder={locale === 'ar' ? 'الفئة المستهدفة' : 'Target users'}
                className={INPUT_CLS}
              />
              <input
                type="text"
                value={techText}
                onChange={(e) => setTechText(e.target.value)}
                placeholder={
                  locale === 'ar'
                    ? 'التقنيات (مفصولة بفاصلة)'
                    : 'Technologies (comma-separated)'
                }
                className={INPUT_CLS}
              />
            </div>
            <textarea
              rows={2}
              value={projectNotes}
              onChange={(e) => setProjectNotes(e.target.value)}
              placeholder={locale === 'ar' ? 'ملاحظات التنفيذ أو المعمارية' : 'Architecture & engineering notes'}
              className={`${INPUT_CLS} text-xs`}
            />
            <button
              type="submit"
              disabled={busy}
              className={BTN_PRIMARY_CLS}
            >
              {editingProjectId
                ? locale === 'ar'
                  ? 'تحديث المشروع'
                  : 'Update Project'
                : locale === 'ar'
                  ? 'حفظ المشروع'
                  : 'Save Project'}
            </button>
          </form>

          {/* Active Project Tasks & AI Approved Notes */}
          {projects.length > 0 && (
            <div className={`${CARD_CLS} p-5 space-y-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold flex items-center gap-2 text-[#0F172A]">
                  <CheckSquare className="h-4 w-4 text-[#3B82F6]" />
                  <span>
                    {locale === 'ar' ? 'مهام المشروع ومعالمه' : 'Project Tasks & Milestones'}
                  </span>
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={activeProject?.id || ''}
                    onChange={(e) =>
                      setActiveProject(projects.find((p) => p.id === e.target.value) || null)
                    }
                    className={SELECT_CLS}
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                  {activeProject && (
                    <>
                      <button
                        type="button"
                        onClick={() => loadProjectIntoForm(activeProject)}
                        className={BTN_SECONDARY_CLS}
                      >
                        {t.common.edit}
                      </button>
                      {activeProject.ownerId === user?.uid && activeProject.status !== 'submitted' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setConfirmDeleteTarget({ type: 'project', project: activeProject })
                          }
                          className="inline-flex items-center justify-center rounded-full border border-rose-200 bg-rose-50 px-3 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          {t.common.delete}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {activeProject && (
                <>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder={locale === 'ar' ? 'أضف مهمة...' : 'Add task...'}
                      className={`${INPUT_CLS} flex-1`}
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddTask()}
                      className={BTN_PRIMARY_CLS}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{locale === 'ar' ? 'إضافة' : 'Add'}</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    {(activeProject.tasks || []).length === 0 ? (
                      <p className="text-xs text-[#64748B]">
                        {locale === 'ar'
                          ? 'لا توجد مهام بعد. أضف مهمة أو أنشئ خارطة طريق عبر المرشد الذكي.'
                          : 'No tasks yet. Add tasks or generate a roadmap in AI Mentor.'}
                      </p>
                    ) : (
                      (activeProject.tasks || []).map((tsk) => (
                        <button
                          key={tsk.id}
                          type="button"
                          onClick={() => void toggleTaskStatus(tsk.id)}
                          className="w-full flex items-center justify-between gap-2 rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3.5 py-2.5 min-h-[44px] text-xs text-start hover:bg-[#DBEAFE]/40 transition-colors"
                        >
                          <span className={tsk.status === 'done' ? 'line-through text-[#64748B]' : 'text-[#0F172A]'}>
                            {tsk.title}
                          </span>
                          <StatusChip
                            tone={
                              tsk.status === 'done'
                                ? 'success'
                                : tsk.status === 'in_progress'
                                  ? 'accent'
                                  : 'neutral'
                            }
                          >
                            {formatTaskStatus(tsk.status, locale)}
                          </StatusChip>
                        </button>
                      ))
                    )}
                  </div>

                  {activeProject.aiMentorApprovedSummary && (
                    <div className="border-t border-[#DBEAFE] pt-3 text-xs space-y-1">
                      <div className="font-semibold text-[#0F172A]">
                        {locale === 'ar' ? 'خطة المرشد الذكي المعتمدة' : 'Approved AI Mentor Plan'}
                      </div>
                      <p className="text-[#64748B] whitespace-pre-line">
                        {activeProject.aiMentorApprovedSummary}
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        tone={confirmDeleteTarget?.type === 'lock_team' ? 'primary' : 'danger'}
        busy={busy}
        title={
          confirmDeleteTarget?.type === 'team'
            ? locale === 'ar'
              ? 'حذف الفريق قيد التشكيل'
              : 'Delete Forming Team'
            : confirmDeleteTarget?.type === 'project'
              ? locale === 'ar'
                ? 'حذف المشروع'
                : 'Delete Project'
              : confirmDeleteTarget?.type === 'registration'
                ? locale === 'ar'
                  ? 'حذف سجل التسجيل'
                  : 'Delete Registration'
                : confirmDeleteTarget?.type === 'remove_member'
                  ? locale === 'ar'
                    ? 'إزالة عضو من الفريق'
                    : 'Remove Team Member'
                  : confirmDeleteTarget?.type === 'leave_team'
                    ? locale === 'ar'
                      ? 'مغادرة الفريق'
                      : 'Leave Team'
                    : confirmDeleteTarget?.type === 'lock_team'
                      ? locale === 'ar'
                        ? 'قفل تشكيلة الفريق'
                        : 'Lock Team Roster'
                      : locale === 'ar'
                        ? 'إبطال رمز الدعوة'
                        : 'Revoke Invite Code'
        }
        description={
          confirmDeleteTarget?.type === 'team'
            ? locale === 'ar'
              ? `هل أنت متأكد من حذف الفريق "${confirmDeleteTarget.team.name}" نهائياً؟`
              : `Are you sure you want to permanently delete team "${confirmDeleteTarget.team.name}"?`
            : confirmDeleteTarget?.type === 'project'
              ? locale === 'ar'
                ? `هل أنت متأكد من حذف المشروع "${confirmDeleteTarget.project.title}" وجميع مهامه؟`
                : `Are you sure you want to delete project "${confirmDeleteTarget.project.title}" and its tasks?`
              : confirmDeleteTarget?.type === 'registration'
                ? locale === 'ar'
                  ? 'هل أنت متأكد من حذف سجل التسجيل هذا نهائياً؟'
                  : 'Are you sure you want to permanently delete this registration record?'
                : confirmDeleteTarget?.type === 'remove_member'
                  ? locale === 'ar'
                    ? `هل تريد إزالة العضو "${confirmDeleteTarget.memberName}" من الفريق "${confirmDeleteTarget.team.name}"؟`
                    : `Remove "${confirmDeleteTarget.memberName}" from team "${confirmDeleteTarget.team.name}"?`
                  : confirmDeleteTarget?.type === 'leave_team'
                    ? locale === 'ar'
                      ? `هل تريد مغادرة فريق "${confirmDeleteTarget.team.name}"؟`
                      : `Are you sure you want to leave team "${confirmDeleteTarget.team.name}"?`
                    : confirmDeleteTarget?.type === 'lock_team'
                      ? locale === 'ar'
                        ? `قفل تشكيلة الفريق "${confirmDeleteTarget.team.name}"؟ لن يتمكن الأعضاء الجدد من الانضمام بعد القفل.`
                        : `Lock roster for team "${confirmDeleteTarget.team.name}"? No new members will be able to join.`
                      : confirmDeleteTarget?.type === 'revoke_code'
                        ? locale === 'ar'
                          ? `إبطال رمز الدعوة الحالي للفريق "${confirmDeleteTarget.team.name}"؟ يمكنك تدويره لإصدار رمز جديد لاحقاً.`
                          : `Revoke the active join code for team "${confirmDeleteTarget.team.name}"? You can rotate a new code anytime.`
                        : ''
        }
        confirmLabel={
          confirmDeleteTarget?.type === 'lock_team'
            ? locale === 'ar'
              ? 'تأكيد'
              : 'Confirm'
            : confirmDeleteTarget?.type === 'leave_team'
              ? locale === 'ar'
                ? 'مغادرة'
                : 'Leave'
              : t.common.delete
        }
        cancelLabel={t.common.cancel}
        onCancel={() => setConfirmDeleteTarget(null)}
        onConfirm={() => {
          const target = confirmDeleteTarget;
          setConfirmDeleteTarget(null);
          if (!target) return;
          if (target.type === 'team') {
            void handleDeleteTeam(target.team);
          } else if (target.type === 'project') {
            void handleDeleteProject(target.project);
          } else if (target.type === 'registration') {
            void handleDeleteReg(target.registration);
          } else if (target.type === 'remove_member') {
            void handleRemoveMember(target.team, target.memberUid);
          } else if (target.type === 'leave_team') {
            void handleLeaveTeam(target.team);
          } else if (target.type === 'lock_team') {
            void handleLockTeam(target.team);
          } else if (target.type === 'revoke_code') {
            void handleRevokeJoinCode(target.team.id);
          }
        }}
      />
    </div>
  );
}
