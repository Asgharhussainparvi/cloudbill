import type { OrgRole } from '@prisma/client';

export type Permission = 'organization:manage' | 'members:manage' | 'aws:manage' | 'billing:read' | 'reports:read';
const grants: Record<OrgRole, readonly Permission[]> = {
  OWNER: ['organization:manage', 'members:manage', 'aws:manage', 'billing:read', 'reports:read'],
  ADMIN: ['members:manage', 'aws:manage', 'billing:read', 'reports:read'],
  ANALYST: ['billing:read', 'reports:read'],
  VIEWER: ['billing:read'],
};
export function hasPermission(role: OrgRole, permission: Permission): boolean {
  return grants[role].includes(permission);
}

/** Pure tenant membership gate shared by the server authorization layer and tests. */
export function isMembershipAuthorized(
  membership: { userId: string; organizationId: string } | null | undefined,
  userId: string | null | undefined,
  organizationId: string,
): boolean {
  return Boolean(userId && organizationId && membership && membership.userId === userId && membership.organizationId === organizationId);
}
