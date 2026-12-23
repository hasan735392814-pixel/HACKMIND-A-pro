import { describe, expect, it } from 'vitest';
import {
  evaluateHybridAIHealth,
  getAdminGovernanceShortcuts,
  resolveAdminQueryDiagnostics
} from '../../src/utils/adminDashboard';
import type { UserProfile } from '../../src/types/domain';

describe('Admin Dashboard & Hybrid AI Health Helpers', () => {
  const healthyFbConfig = {
    configured: true,
    projectIdMismatch: false,
    databaseIdMismatch: false
  };
  const healthyAppCheck = {
    initialized: true,
    lastTokenError: null
  };
  const onlineCapability = {
    cloudOnline: true,
    localAvailability: 'unsupported_browser' as const
  };

  it('never infers Hybrid AI Health as healthy from execution counts when runtime probes fail or are unconfigured', () => {
    const unconfigured = evaluateHybridAIHealth({
      fbConfig: {
        configured: false,
        projectIdMismatch: false,
        databaseIdMismatch: false
      },
      appCheck: healthyAppCheck,
      capability: { cloudOnline: true, localAvailability: 'available' },
      summary: {
        failedRequests: 0,
        totalFallbacks: 0
      }
    });
    expect(unconfigured.status).toBe('unavailable');
    expect(unconfigured.tone).toBe('danger');
    expect(unconfigured.checks.firebaseConfigured).toBe(false);

    const projectMismatch = evaluateHybridAIHealth({
      fbConfig: {
        configured: true,
        projectIdMismatch: true,
        databaseIdMismatch: false
      },
      appCheck: healthyAppCheck,
      capability: onlineCapability,
      summary: { failedRequests: 0, totalFallbacks: 0 }
    });
    expect(projectMismatch.status).toBe('unavailable');

    const appCheckInactive = evaluateHybridAIHealth({
      fbConfig: healthyFbConfig,
      appCheck: { initialized: false, lastTokenError: null },
      capability: onlineCapability,
      summary: { failedRequests: 0, totalFallbacks: 0 }
    });
    expect(appCheckInactive.status).toBe('attention-required');
    expect(appCheckInactive.tone).toBe('warning');

    const withFailedRequests = evaluateHybridAIHealth({
      fbConfig: healthyFbConfig,
      appCheck: healthyAppCheck,
      capability: onlineCapability,
      summary: { failedRequests: 2, totalFallbacks: 0 }
    });
    expect(withFailedRequests.status).toBe('attention-required');

    const withFallbacks = evaluateHybridAIHealth({
      fbConfig: healthyFbConfig,
      appCheck: healthyAppCheck,
      capability: onlineCapability,
      summary: { failedRequests: 0, totalFallbacks: 1 }
    });
    expect(withFallbacks.status).toBe('degraded');
    expect(withFallbacks.tone).toBe('warning');

    const offlineNoLocal = evaluateHybridAIHealth({
      fbConfig: healthyFbConfig,
      appCheck: healthyAppCheck,
      capability: { cloudOnline: false, localAvailability: 'unavailable' },
      summary: { failedRequests: 0, totalFallbacks: 0 }
    });
    expect(offlineNoLocal.status).toBe('unavailable');

    const probeFailed = evaluateHybridAIHealth({
      fbConfig: healthyFbConfig,
      appCheck: healthyAppCheck,
      capability: null,
      summary: { failedRequests: 0, totalFallbacks: 0 },
      probeError: 'LanguageModel probe failed'
    });
    expect(probeFailed.status).toBe('unavailable');
  });

  it('reports healthy when all verified runtime checks succeed even with zero prior AI executions', () => {
    const res = evaluateHybridAIHealth({
      fbConfig: healthyFbConfig,
      appCheck: healthyAppCheck,
      capability: onlineCapability,
      summary: { failedRequests: 0, totalFallbacks: 0 }
    });
    expect(res.status).toBe('healthy');
    expect(res.tone).toBe('success');
    expect(res.labelEn).toBe('Healthy');
  });

  it('resolves Admin query errors truthfully without masking failed Firestore queries as 0', () => {
    const pendingUser = {
      uid: 'u_pending',
      displayName: 'Pending Org',
      requestedRole: 'organizer',
      approvedRole: 'participant'
    } as UserProfile;

    const failed = resolveAdminQueryDiagnostics({
      adminUsers: { status: 'rejected', reason: new Error('Missing permissions on users') },
      pendingRoles: { status: 'fulfilled', value: [pendingUser] },
      adminHacks: { status: 'rejected', reason: new Error('Hackathons query denied') },
      auditLogs: { status: 'rejected', reason: new Error('Audit query denied') }
    });

    expect(failed.adminUsersCount).toBeNull();
    expect(failed.adminUsersError).toContain('Missing permissions on users');
    expect(failed.pendingRoleRequests).toHaveLength(1);
    expect(failed.allHackathonsCount).toBeNull();
    expect(failed.recentAuditCount).toBeNull();
    expect(failed.queryErrors.map((e) => e.key)).toEqual([
      'adminUsers',
      'adminHacks',
      'auditLogs'
    ]);
  });

  it('provides strictly governance-scoped Admin shortcuts excluding participant-only routes', () => {
    const shortcuts = getAdminGovernanceShortcuts('en');
    const destinations = shortcuts.map((s) => s.to);
    expect(destinations).toContain('/app/admin');
    expect(destinations).toContain('/app/admin?tab=users#pending-role-queue');
    expect(destinations).toContain('/app/organizer');
    expect(destinations).toContain('/app/judging-v2');
    expect(destinations).toContain('/app/diagnostics');
    expect(destinations).toContain('/app/profile');
    expect(destinations).not.toContain('/app/builder');
    expect(destinations).not.toContain('/app/mentor');
  });
});
