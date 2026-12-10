import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  authorizeOrganization: vi.fn(),
  consumeRateLimit: vi.fn(),
  findUnique: vi.fn(),
  findMany: vi.fn(),
  update: vi.fn(),
  auditCreate: vi.fn(),
  transaction: vi.fn(),
  verifyAwsRole: vi.fn(),
}));

vi.mock('@/lib/authorization', () => ({ authorizeOrganization: mocks.authorizeOrganization }));
vi.mock('@/lib/rate-limit', () => ({ consumeRateLimit: mocks.consumeRateLimit }));
vi.mock('@/lib/crypto', () => ({ encryptSecret: vi.fn(() => 'encrypted') }));
vi.mock('@/lib/aws', () => ({ verifyAwsRole: mocks.verifyAwsRole }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    awsAccount: { findUnique: mocks.findUnique, findMany: mocks.findMany, update: mocks.update },
    auditLog: { create: mocks.auditCreate },
    $transaction: mocks.transaction,
  },
}));

describe('AWS connections API tenant boundaries', () => {
  beforeEach(() => {
    mocks.authorizeOrganization.mockResolvedValue({ userId: 'user-a', organizationId: 'org-a', role: 'OWNER' });
    mocks.consumeRateLimit.mockResolvedValue(true);
    mocks.findUnique.mockResolvedValue({ id: 'account-a', status: 'PENDING' });
    mocks.findMany.mockResolvedValue([]);
    mocks.update.mockResolvedValue({ id: 'account-a' });
    mocks.auditCreate.mockResolvedValue({});
    mocks.transaction.mockResolvedValue([]);
    mocks.verifyAwsRole.mockResolvedValue({ accountId: '123456789012', verifiedAt: new Date().toISOString() });
  });


  it('creates a challenge using the authorized organization and matching account identity', async () => {
    const { POST } = await import('../app/api/aws/connections/route');
    const response = await POST(new NextRequest('http://localhost/api/aws/connections', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId: 'org-a', accountId: '123456789012', roleArn: 'arn:aws:iam::123456789012:role/CloudBillReadOnly' }),
    }));
    expect(response.status).toBe(201);
    expect(mocks.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId_awsAccountId: { organizationId: 'org-a', awsAccountId: '123456789012' } },
    }));
  });

  it('lists only accounts from the organization returned by authorization', async () => {
    const { GET } = await import('../app/api/aws/connections/route');
    const response = await GET(new NextRequest('http://localhost/api/aws/connections?organizationId=org-a'));
    expect(response.status).toBe(200);
    expect(mocks.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org-a' } }));
  });

  it('rejects an unauthorized tenant before reading accounts', async () => {
    mocks.authorizeOrganization.mockResolvedValue(null);
    const { GET } = await import('../app/api/aws/connections/route');
    const response = await GET(new NextRequest('http://localhost/api/aws/connections?organizationId=org-b'));
    expect(response.status).toBe(403);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it('revokes an account only through the authorized organization composite key', async () => {
    const { DELETE } = await import('../app/api/aws/connections/route');
    const response = await DELETE(new NextRequest('http://localhost/api/aws/connections', {
      method: 'DELETE', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId: 'org-a', accountId: '123456789012' }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId_awsAccountId: { organizationId: 'org-a', awsAccountId: '123456789012' } },
    }));
  });


  it('rejects verification for an unauthorized tenant before looking up an AWS account', async () => {
    mocks.authorizeOrganization.mockResolvedValue(null);
    const { POST } = await import('../app/api/aws/verify/route');
    const response = await POST(new NextRequest('http://localhost/api/aws/verify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId: 'org-b', accountId: '123456789012', externalId: 'x'.repeat(32) }),
    }));
    expect(response.status).toBe(403);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.verifyAwsRole).not.toHaveBeenCalled();
  });

  it('looks up verification challenges using the authorized tenant composite key', async () => {
    const { POST } = await import('../app/api/aws/verify/route');
    const response = await POST(new NextRequest('http://localhost/api/aws/verify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId: 'org-a', accountId: '123456789012', externalId: 'x'.repeat(32) }),
    }));
    expect(response.status).toBe(410);
    expect(mocks.findUnique).toHaveBeenCalledWith(expect.objectContaining({
      where: { organizationId_awsAccountId: { organizationId: 'org-a', awsAccountId: '123456789012' } },
    }));
    expect(mocks.verifyAwsRole).not.toHaveBeenCalled();
  });

  it('does not perform a revoke when authorization fails', async () => {
    mocks.authorizeOrganization.mockResolvedValue(null);
    const { DELETE } = await import('../app/api/aws/connections/route');
    const response = await DELETE(new NextRequest('http://localhost/api/aws/connections', {
      method: 'DELETE', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId: 'org-b', accountId: '123456789012' }),
    }));
    expect(response.status).toBe(403);
    expect(mocks.findUnique).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
