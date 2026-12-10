import { describe, expect, it } from 'vitest';
import { hasPermission } from '../lib/rbac';

describe('organization RBAC', () => {
  it('allows owners to manage all organization resources', () => {
    expect(hasPermission('OWNER', 'organization:manage')).toBe(true);
    expect(hasPermission('OWNER', 'aws:manage')).toBe(true);
  });
  it('limits admins from transferring organization ownership settings', () => {
    expect(hasPermission('ADMIN', 'aws:manage')).toBe(true);
    expect(hasPermission('ADMIN', 'organization:manage')).toBe(false);
  });
  it('keeps analysts read-only while allowing billing analysis', () => {
    expect(hasPermission('ANALYST', 'billing:read')).toBe(true);
    expect(hasPermission('ANALYST', 'aws:manage')).toBe(false);
    expect(hasPermission('ANALYST', 'members:manage')).toBe(false);
  });
  it('limits viewers to billing read access', () => {
    expect(hasPermission('VIEWER', 'billing:read')).toBe(true);
    expect(hasPermission('VIEWER', 'reports:read')).toBe(false);
  });
});
