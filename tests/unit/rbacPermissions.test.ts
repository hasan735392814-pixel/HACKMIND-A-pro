import { describe, expect, it } from 'vitest';
import {
  authorizeResourceAction,
  canAccessRoute,
  getRolePermissions,
  getWorkspaceNavCapabilities,
  hasRolePermission,
  resolveEffectiveRole
} from '../../src/services/auth/rbac';

describe('Centralized RBAC Policy & Multi-Role Isolation', () => {
  it('resolves effective roles cleanly and rejects unauthorized privilege assumptions', () => {
    expect(resolveEffectiveRole({ isAdmin: true, approvedRole: 'participant' })).toBe('admin');
    expect(resolveEffectiveRole({ isAdmin: false, approvedRole: 'organizer' })).toBe('organizer');
    expect(resolveEffectiveRole({ isAdmin: false, approvedRole: 'judge' })).toBe('judge');
    expect(resolveEffectiveRole({ isAdmin: false, approvedRole: 'sponsor' })).toBe('sponsor');
    expect(resolveEffectiveRole({ isAdmin: false, approvedRole: undefined })).toBe('participant');
  });

  it('enforces least-privilege permission matrix across participant, judge, sponsor, organizer, and admin', () => {
    expect(getRolePermissions('participant')).not.toContain('judge:evaluate');
    expect(getRolePermissions('participant')).not.toContain('hackathon:create');
    expect(getRolePermissions('judge')).toContain('judge:evaluate');
    expect(getRolePermissions('judge')).not.toContain('submission:author');
    expect(getRolePermissions('judge')).not.toContain('users:manage_roles');
    expect(getRolePermissions('sponsor')).toContain('sponsor:view_analytics');
    expect(getRolePermissions('sponsor')).not.toContain('judge:assign');
    expect(
      hasRolePermission({ isAdmin: false, approvedRole: 'organizer', permission: 'hackathon:manage' })
    ).toBe(true);
    expect(
      hasRolePermission({ isAdmin: false, approvedRole: 'organizer', permission: 'users:manage_roles' })
    ).toBe(false);
    expect(
      hasRolePermission({ isAdmin: true, approvedRole: 'participant', permission: 'ai:diagnostics' })
    ).toBe(true);
    expect(getRolePermissions('organizer')).not.toContain('team:participate');
    expect(getRolePermissions('organizer')).not.toContain('submission:author');
    expect(getRolePermissions('admin')).not.toContain('team:participate');
    expect(getRolePermissions('admin')).not.toContain('submission:author');

    expect(
      authorizeResourceAction('competition:register', {
        actorUid: 'part_1',
        isAdmin: false,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'published',
        resultsPublished: false
      }).allowed
    ).toBe(true);
    for (const deniedRole of ['organizer', 'judge', 'sponsor'] as const) {
      expect(
        authorizeResourceAction('competition:register', {
          actorUid: 'u_denied',
          isAdmin: false,
          approvedRole: deniedRole,
          emailVerified: true,
          organizerId: 'org_1',
          hackathonStatus: 'published',
          resultsPublished: false
        }).allowed
      ).toBe(false);
    }
    expect(
      authorizeResourceAction('competition:register', {
        actorUid: 'admin_1',
        isAdmin: true,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'published',
        resultsPublished: false
      }).allowed
    ).toBe(false);
    expect(
      authorizeResourceAction('competition:register', {
        actorUid: 'org_1',
        isAdmin: false,
        approvedRole: 'participant',
        emailVerified: true,
        organizerId: 'org_1',
        hackathonStatus: 'published',
        resultsPublished: false
      }).allowed
    ).toBe(false);
  });

  it('gates route access and navigation capabilities strictly by role', () => {
    expect(
      canAccessRoute({ isAdmin: false, approvedRole: 'judge', requireOrganizerOrAdmin: true })
    ).toBe(false);
    expect(
      canAccessRoute({ isAdmin: false, approvedRole: 'judge', allowedRoles: ['judge', 'organizer'] })
    ).toBe(true);
    expect(
      canAccessRoute({ isAdmin: false, approvedRole: 'sponsor', allowedRoles: ['participant'] })
    ).toBe(false);
    expect(
      canAccessRoute({ isAdmin: true, approvedRole: 'participant', requireAdmin: true })
    ).toBe(true);
    expect(
      canAccessRoute({ isAdmin: true, approvedRole: 'participant', allowedRoles: ['participant'] })
    ).toBe(false);
    expect(
      canAccessRoute({
        isAdmin: true,
        approvedRole: 'participant',
        allowedRoles: ['participant', 'organizer', 'admin']
      })
    ).toBe(true);

    const adminNav = getWorkspaceNavCapabilities({ isAdmin: true, approvedRole: 'participant' });
    expect(adminNav.showBuilderWorkspace).toBe(false);
    expect(adminNav.showAIMentor).toBe(false);
    expect(adminNav.showAdminConsole).toBe(true);
    expect(adminNav.showTeams).toBe(true);
    expect(adminNav.showSubmissions).toBe(true);

    const judgeNav = getWorkspaceNavCapabilities({ isAdmin: false, approvedRole: 'judge' });
    expect(judgeNav.showJudgingWorkspace).toBe(true);
    expect(judgeNav.showOrganizerStudio).toBe(false);
    expect(judgeNav.showSubmissions).toBe(false);
    expect(judgeNav.showAdminConsole).toBe(false);
  });

  it('denies self-role-escalation, cross-organizer hackathon tampering, and unverified mutations', () => {
    const selfEscalate = authorizeResourceAction('user:elevate_role', {
      actorUid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true,
      targetUid: 'org_1'
    });
    expect(selfEscalate.allowed).toBe(false);

    const crossOrganizer = authorizeResourceAction('hackathon:mutate', {
      actorUid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true,
      organizerId: 'org_2'
    });
    expect(crossOrganizer.allowed).toBe(false);

    const adminCrossOrganizer = authorizeResourceAction('hackathon:mutate', {
      actorUid: 'admin_1',
      isAdmin: true,
      approvedRole: 'participant',
      emailVerified: true,
      organizerId: 'org_2'
    });
    expect(adminCrossOrganizer.allowed).toBe(true);

    const unverifiedJudge = authorizeResourceAction('judge:score', {
      actorUid: 'judge_1',
      isAdmin: false,
      approvedRole: 'judge',
      emailVerified: false,
      assignmentStatus: 'accepted',
      conflictDeclared: false,
      hackathonStatus: 'judging',
      resultsPublished: false
    });
    expect(unverifiedJudge.allowed).toBe(false);
  });

  it('enforces judge COI exclusion, assignment acceptance, and strict AND judging closure lock', () => {
    const coiBlocked = authorizeResourceAction('judge:score', {
      actorUid: 'judge_1',
      isAdmin: false,
      approvedRole: 'judge',
      emailVerified: true,
      assignmentStatus: 'accepted',
      conflictDeclared: true,
      hackathonStatus: 'judging',
      resultsPublished: false
    });
    expect(coiBlocked.allowed).toBe(false);

    const lockedClosed = authorizeResourceAction('judge:score', {
      actorUid: 'judge_1',
      isAdmin: false,
      approvedRole: 'judge',
      emailVerified: true,
      assignmentStatus: 'accepted',
      conflictDeclared: false,
      hackathonStatus: 'completed',
      resultsPublished: true
    });
    expect(lockedClosed.allowed).toBe(false);

    // Strict AND rule: completed + resultsPublished=false remains unlocked
    const completedUnpublished = authorizeResourceAction('judge:assign', {
      actorUid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true,
      organizerId: 'org_1',
      hackathonStatus: 'completed',
      resultsPublished: false
    });
    expect(completedUnpublished.allowed).toBe(true);

    // Strict AND rule: judging + resultsPublished=true remains unlocked
    const judgingPublished = authorizeResourceAction('judge:assign', {
      actorUid: 'org_1',
      isAdmin: false,
      approvedRole: 'organizer',
      emailVerified: true,
      organizerId: 'org_1',
      hackathonStatus: 'judging',
      resultsPublished: true
    });
    expect(judgingPublished.allowed).toBe(true);
  });

  it('prevents non-members from mutating another team submission', () => {
    const outsiderMutation = authorizeResourceAction('submission:mutate', {
      actorUid: 'user_outsider',
      isAdmin: false,
      approvedRole: 'participant',
      emailVerified: true,
      ownerId: 'owner_1',
      memberIds: ['owner_1', 'member_2']
    });
    expect(outsiderMutation.allowed).toBe(false);

    const memberMutation = authorizeResourceAction('submission:mutate', {
      actorUid: 'member_2',
      isAdmin: false,
      approvedRole: 'participant',
      emailVerified: true,
      ownerId: 'owner_1',
      memberIds: ['owner_1', 'member_2']
    });
    expect(memberMutation.allowed).toBe(true);
  });

  it('denies even super admins once completed AND resultsPublished == true (strict closure lock)', () => {
    const baseAdminContext = {
      actorUid: 'admin_1',
      isAdmin: true,
      approvedRole: 'participant' as const,
      emailVerified: true,
      organizerId: 'org_2',
      ownerId: 'user_1',
      hackathonStatus: 'completed' as const,
      resultsPublished: true
    };

    expect(authorizeResourceAction('hackathon:mutate', baseAdminContext).allowed).toBe(false);
    expect(authorizeResourceAction('hackathon:moderate_status', baseAdminContext).allowed).toBe(false);
    expect(authorizeResourceAction('results:publish', baseAdminContext).allowed).toBe(false);
    expect(authorizeResourceAction('judge:assign', baseAdminContext).allowed).toBe(false);
    expect(authorizeResourceAction('submission:mutate', baseAdminContext).allowed).toBe(false);
  });
});

