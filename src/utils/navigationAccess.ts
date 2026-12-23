import { hasRolePermission, resolveEffectiveRole, type EffectiveRole } from '../services/auth/rbac';
import type { AccountRole } from '../types/domain';

export type CreateHackathonTargetKind = 'auth' | 'studio' | 'request_access';

export interface CreateHackathonTarget {
  kind: CreateHackathonTargetKind;
  to: '/auth' | '/app/organizer' | '/app/profile';
  allowed: boolean;
  effectiveRole: EffectiveRole | null;
}

/**
 * Resolves the safe navigation target for "Create a Hackathon" CTAs without
 * expanding any role permissions or routing unauthorized users to /app/organizer.
 */
export function resolveCreateHackathonTarget(params: {
  isAuthenticated: boolean;
  isAdmin?: boolean;
  approvedRole?: AccountRole | null;
}): CreateHackathonTarget {
  if (!params.isAuthenticated) {
    return {
      kind: 'auth',
      to: '/auth',
      allowed: false,
      effectiveRole: null
    };
  }

  const effectiveRole = resolveEffectiveRole({
    isAdmin: params.isAdmin,
    approvedRole: params.approvedRole
  });

  if (
    hasRolePermission({
      isAdmin: params.isAdmin,
      approvedRole: params.approvedRole,
      permission: 'hackathon:create'
    })
  ) {
    return {
      kind: 'studio',
      to: '/app/organizer',
      allowed: true,
      effectiveRole
    };
  }

  return {
    kind: 'request_access',
    to: '/app/profile',
    allowed: false,
    effectiveRole
  };
}
