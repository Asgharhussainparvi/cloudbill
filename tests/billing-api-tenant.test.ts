import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  authorizeOrganization: vi.fn(),
  accountFindMany: vi.fn(),
  costGroupBy: vi.fn(),
  syncFindMany: vi.fn(),
  costFindMany: vi.fn(),
}));

vi.mock('@/lib/authorization', () => ({ authorizeOrganization: mocks.authorizeOrganization }));
vi.mock('@/lib/prisma', () => ({ prisma: {
  awsAccount: { findMany: mocks.accountFindMany },
  costRecord: { groupBy: mocks.costGroupBy, findMany: mocks.costFindMany },
  syncRun: { findMany: mocks.syncFindMany },
} }));

describe('billing and export API tenant boundaries', () => {
  beforeEach(() => {
    mocks.authorizeOrganization.mockResolvedValue({ userId: 'user-a', organizationId: 'org-a', role: 'OWNER' });
    mocks.accountFindMany.mockResolvedValue([{ id: 'db-account-a' }]);
    mocks.costGroupBy.mockResolvedValue([]);
    mocks.syncFindMany.mockResolvedValue([]);
    mocks.costFindMany.mockResolvedValue([]);
  });

  it('blocks billing retrieval before querying when tenant access is denied', async () => {
    mocks.authorizeOrganization.mockResolvedValue(null);
    const { GET } = await import('../app/api/costs/route');
    const response = await GET(new NextRequest('http://localhost/api/costs?organizationId=org-b'));
    expect(response.status).toBe(403);
    expect(mocks.accountFindMany).not.toHaveBeenCalled();
    expect(mocks.costGroupBy).not.toHaveBeenCalled();
  });

  it('scopes billing reads to authorized tenant and optional AWS account', async () => {
    const { GET } = await import('../app/api/costs/route');
    const response = await GET(new NextRequest('http://localhost/api/costs?organizationId=org-a&accountId=123456789012'));
    expect(response.status).toBe(200);
    expect(mocks.accountFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId: 'org-a', status: 'ACTIVE', awsAccountId: '123456789012' },
    }));
    expect(mocks.costGroupBy).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ account: { is: { organizationId: 'org-a', status: 'ACTIVE', awsAccountId: '123456789012' } } }),
    }));
  });

  it('blocks CSV exports before querying when tenant access is denied', async () => {
    mocks.authorizeOrganization.mockResolvedValue(null);
    const { GET } = await import('../app/api/reports/export/route');
    const response = await GET(new NextRequest('http://localhost/api/reports/export?organizationId=org-b'));
    expect(response.status).toBe(403);
    expect(mocks.costFindMany).not.toHaveBeenCalled();
  });

  it('scopes CSV export rows through active accounts in the authorized tenant', async () => {
    const { GET } = await import('../app/api/reports/export/route');
    const response = await GET(new NextRequest('http://localhost/api/reports/export?organizationId=org-a&accountId=123456789012'));
    expect(response.status).toBe(200);
    expect(mocks.costFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ account: { is: { organizationId: 'org-a', status: 'ACTIVE', awsAccountId: '123456789012' } } }),
    }));
  });
});
