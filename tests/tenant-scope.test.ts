import { describe, expect, it } from 'vitest';
import {
  activeAwsAccountWhere,
  awsAccountUniqueWhere,
  costRecordTenantWhere,
} from '../lib/tenant-scope';

describe('tenant-scoped Prisma filters', () => {
  it('uses the authorized organization in unique AWS account lookups', () => {
    expect(awsAccountUniqueWhere('org-a', '123456789012')).toEqual({
      organizationId_awsAccountId: {
        organizationId: 'org-a',
        awsAccountId: '123456789012',
      },
    });
  });

  it('always restricts account lists to active accounts in one tenant', () => {
    expect(activeAwsAccountWhere('org-a')).toEqual({
      organizationId: 'org-a',
      status: 'ACTIVE',
    });
    expect(activeAwsAccountWhere('org-a', '123456789012')).toEqual({
      organizationId: 'org-a',
      status: 'ACTIVE',
      awsAccountId: '123456789012',
    });
  });

  it('nests cost-record filters through an active account owned by that tenant', () => {
    expect(costRecordTenantWhere('org-a', '123456789012')).toEqual({
      account: {
        is: {
          organizationId: 'org-a',
          status: 'ACTIVE',
          awsAccountId: '123456789012',
        },
      },
    });
    expect(costRecordTenantWhere('org-b')).not.toEqual(costRecordTenantWhere('org-a'));
  });
});
