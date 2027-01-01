import type {
  Hackathon,
  HackathonRegistration,
  Project,
  ProjectSubmission,
  Team
} from '../types/domain';
import { selectPreferredRegistration } from './registrationResolution';

export type FeaturedEventRegistrationState =
  | 'none'
  | 'pending'
  | 'approved'
  | 'waitlisted'
  | 'rejected'
  | 'withdrawn'
  | 'unknown';

export interface FeaturedEventActionResolution {
  state: FeaturedEventRegistrationState;
  registration: HackathonRegistration | null;
  primaryTo: string;
  secondaryTo: string | null;
}

export function resolveFeaturedEventAction(params: {
  event: Hackathon | null;
  registrations: HackathonRegistration[];
  userId?: string;
  registrationsLoaded: boolean;
}): FeaturedEventActionResolution {
  const { event, registrations, userId, registrationsLoaded } = params;
  if (!event) {
    return {
      state: 'none',
      registration: null,
      primaryTo: '/app/discover',
      secondaryTo: null
    };
  }

  const eventUrl = `/app/hackathons/${event.id}`;
  if (!registrationsLoaded) {
    return {
      state: 'unknown',
      registration: null,
      primaryTo: eventUrl,
      secondaryTo: null
    };
  }

  const registration = selectPreferredRegistration(registrations, event.id, userId);
  if (!registration) {
    return {
      state: 'none',
      registration: null,
      primaryTo: eventUrl,
      secondaryTo: null
    };
  }

  if (registration.status === 'rejected') {
    return {
      state: 'rejected',
      registration,
      primaryTo: eventUrl,
      secondaryTo: '/app/discover'
    };
  }

  return {
    state: registration.status,
    registration,
    primaryTo: eventUrl,
    secondaryTo: null
  };
}

/**
 * Collects unique hackathon IDs relevant to a participant (prioritizing the featured event first).
 */
export function collectParticipantHackathonIds(params: {
  featuredEventId?: string | null;
  registrations: HackathonRegistration[];
  teams: Team[];
  projects: Project[];
  submissions: ProjectSubmission[];
}): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (id: string | null | undefined) => {
    const clean = typeof id === 'string' ? id.trim() : '';
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    ids.push(clean);
  };

  add(params.featuredEventId);
  for (const r of params.registrations) add(r.hackathonId);
  for (const t of params.teams) add(t.hackathonId);
  for (const p of params.projects) add(p.hackathonId);
  for (const s of params.submissions) add(s.hackathonId);

  return ids;
}

export type ChecklistStepKey = 'reg' | 'team' | 'proj' | 'sub';
export type ChecklistBadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export interface ParticipantReadinessStep {
  key: ChecklistStepKey;
  done: boolean;
  tone: ChecklistBadgeTone;
  statusCode: 'done' | 'next' | 'pending' | 'rejected' | 'draft' | 'error';
  to: string;
}

export function buildParticipantReadinessSteps(params: {
  hackathonId?: string | null;
  userId?: string;
  registrations: HackathonRegistration[];
  teams: Team[];
  projects: Project[];
  submissions: ProjectSubmission[];
  registrationsCount: number | null;
  teamsCount: number | null;
  projectsCount: number | null;
  submissionsCount: number | null;
}): ParticipantReadinessStep[] {
  const {
    hackathonId,
    userId,
    registrations,
    teams,
    projects,
    submissions,
    registrationsCount,
    teamsCount,
    projectsCount,
    submissionsCount
  } = params;

  const hasContext = Boolean(hackathonId && hackathonId.trim());

  const scopedReg = hasContext
    ? selectPreferredRegistration(registrations, hackathonId!, userId)
    : null;
  const scopedTeams = hasContext
    ? teams.filter((t) => t.hackathonId === hackathonId)
    : [];
  const scopedProjects = hasContext
    ? projects.filter((p) => p.hackathonId === hackathonId)
    : [];
  const scopedSubmissions = hasContext
    ? submissions.filter((s) => s.hackathonId === hackathonId)
    : [];

  const regStep: ParticipantReadinessStep =
    registrationsCount === null
      ? { key: 'reg', done: false, tone: 'danger', statusCode: 'error', to: '/app/discover' }
      : !hasContext
        ? { key: 'reg', done: false, tone: 'neutral', statusCode: 'next', to: '/app/discover' }
        : scopedReg?.status === 'approved'
          ? {
              key: 'reg',
              done: true,
              tone: 'success',
              statusCode: 'done',
              to: `/app/hackathons/${hackathonId}`
            }
          : scopedReg?.status === 'pending'
            ? {
                key: 'reg',
                done: false,
                tone: 'warning',
                statusCode: 'pending',
                to: `/app/hackathons/${hackathonId}`
              }
            : scopedReg?.status === 'rejected'
              ? {
                  key: 'reg',
                  done: false,
                  tone: 'danger',
                  statusCode: 'rejected',
                  to: '/app/discover'
                }
              : {
                  key: 'reg',
                  done: false,
                  tone: 'neutral',
                  statusCode: 'next',
                  to: `/app/hackathons/${hackathonId}`
                };

  const hasTeam = scopedTeams.length > 0;
  const teamStep: ParticipantReadinessStep =
    teamsCount === null
      ? { key: 'team', done: false, tone: 'danger', statusCode: 'error', to: '/app/teams' }
      : hasTeam
        ? { key: 'team', done: true, tone: 'success', statusCode: 'done', to: '/app/builder' }
        : { key: 'team', done: false, tone: 'neutral', statusCode: 'next', to: '/app/teams' };

  const hasProject = scopedProjects.length > 0;
  const projStep: ParticipantReadinessStep =
    projectsCount === null
      ? { key: 'proj', done: false, tone: 'danger', statusCode: 'error', to: '/app/builder' }
      : hasProject
        ? { key: 'proj', done: true, tone: 'success', statusCode: 'done', to: '/app/builder' }
        : { key: 'proj', done: false, tone: 'neutral', statusCode: 'next', to: '/app/builder' };

  const finalizedSubmission =
    scopedSubmissions.find(
      (s) => s.status === 'evaluated' || s.status === 'under_review' || s.status === 'submitted'
    ) ?? null;
  const draftSubmission = scopedSubmissions.find((s) => s.status === 'draft') ?? null;

  const subStep: ParticipantReadinessStep =
    submissionsCount === null
      ? { key: 'sub', done: false, tone: 'danger', statusCode: 'error', to: '/app/submissions' }
      : finalizedSubmission
        ? { key: 'sub', done: true, tone: 'success', statusCode: 'done', to: '/app/submissions' }
        : draftSubmission
          ? { key: 'sub', done: false, tone: 'info', statusCode: 'draft', to: '/app/submissions' }
          : { key: 'sub', done: false, tone: 'neutral', statusCode: 'next', to: '/app/submissions' };

  return [regStep, teamStep, projStep, subStep];
}

const SUB_PRIORITY: Record<ProjectSubmission['status'], number> = {
  evaluated: 4,
  under_review: 3,
  submitted: 2,
  draft: 1
};

const PROJ_PRIORITY: Record<Project['status'], number> = {
  submitted: 3,
  building: 2,
  ideation: 1
};

export interface ParticipantPersonalStatus {
  hackathonId: string | null;
  registration: HackathonRegistration | null;
  team: Team | null;
  project: Project | null;
  submission: ProjectSubmission | null;
}

/**
 * Resolves a participant's status strictly within the specified hackathon context.
 * Never mixes or falls back to records belonging to another hackathon.
 */
export function resolveParticipantPersonalStatus(params: {
  registrations: HackathonRegistration[];
  teams: Team[];
  projects: Project[];
  submissions: ProjectSubmission[];
  hackathonId?: string | null;
  userId?: string;
}): ParticipantPersonalStatus {
  const { registrations, teams, projects, submissions, hackathonId, userId } = params;

  const targetHackathonId = typeof hackathonId === 'string' && hackathonId.trim() ? hackathonId.trim() : null;
  if (!targetHackathonId) {
    return {
      hackathonId: null,
      registration: null,
      team: null,
      project: null,
      submission: null
    };
  }

  const registration = selectPreferredRegistration(registrations, targetHackathonId, userId);

  const scopedTeams = teams.filter((t) => t.hackathonId === targetHackathonId);
  const team = scopedTeams[0] ?? null;

  const scopedProjects = projects.filter((p) => p.hackathonId === targetHackathonId);
  const project =
    (team ? scopedProjects.find((p) => p.teamId === team.id) : null) ??
    [...scopedProjects].sort(
      (a, b) => (PROJ_PRIORITY[b.status] ?? 0) - (PROJ_PRIORITY[a.status] ?? 0)
    )[0] ??
    null;

  const scopedSubs = submissions.filter((s) => s.hackathonId === targetHackathonId);
  const matchingProjectSubs = project
    ? scopedSubs.filter((s) => s.projectId === project.id)
    : scopedSubs;
  const submissionPool = matchingProjectSubs.length > 0 ? matchingProjectSubs : scopedSubs;
  const submission =
    [...submissionPool].sort(
      (a, b) => (SUB_PRIORITY[b.status] ?? 0) - (SUB_PRIORITY[a.status] ?? 0)
    )[0] ?? null;

  return {
    hackathonId: targetHackathonId,
    registration,
    team,
    project,
    submission
  };
}
