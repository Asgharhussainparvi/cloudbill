import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import type { OrgRole } from '@prisma/client';
import { isMembershipAuthorized } from '@/lib/rbac';

export type AuthorizedOrganization = {
  userId: string;
  organizationId: string;
  role: OrgRole;
};

/** Resolve tenant access from the signed-in identity and persisted membership, never client claims. */
export async function authorizeOrganization(organizationId: string, allowedRoles?: OrgRole[]): Promise<AuthorizedOrganization | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId || !organizationId) return null;
  const membership = await prisma.membership.findUnique({
    where: { userId_organizationId: { userId, organizationId } },
    select: { userId: true, organizationId: true, role: true },
  });
  if (!isMembershipAuthorized(membership, userId, organizationId)) return null;
  if (allowedRoles && !allowedRoles.includes(membership.role)) return null;
  return membership;
}
