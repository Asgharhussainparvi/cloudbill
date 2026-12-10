import { describe, expect, it } from 'vitest';
import { hasPermission, isMembershipAuthorized } from '../lib/rbac';

const membership = {
  userId: 'user-a',
  organizationId: 'org-a',
  role: 'ANALYST',
};

describe('tenant authorization boundaries', () => {
  it('accepts only the authenticated user membership for the requested tenant', () => {
    expect(isMembershipAuthorized(membership, 'user-a', 'org-a')).toBe(true);
    expect(isMembershipAuthorized(membership, 'user-b', 'org-a')).toBe(false);
    expect(isMembershipAuthorized(membership, 'user-a', 'org-b')).toBe(false);
  });

  it('denies missing identity, tenant, or membership', () => {
    expect(isMembershipAuthorized(membership, null, 'org-a')).toBe(false);
    expect(isMembershipAuthorized(membership, 'user-a', '')).toBe(false);
    expect(isMembershipAuthorized(null, 'user-a', 'org-a')).toBe(false);
    expect(isMembershipAuthorized(undefined, 'user-a', 'org-a')).toBe(false);
  });

  it('keeps billing read permission separate from AWS and organization administration', () => {
    for (const role of ['OWNER', 'ADMIN', 'ANALYST', 'VIEWER'] as const) {
      expect(hasPermission(role, 'billing:read')).toBe(true);
    }
    expect(hasPermission('ANALYST', 'aws:manage')).toBe(false);
    expect(hasPermission('VIEWER', 'reports:read')).toBe(false);
    expect(hasPermission('ADMIN', 'organization:manage')).toBe(false);
    expect(hasPermission('OWNER', 'organization:manage')).toBe(true);
  });
});
