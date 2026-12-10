import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  hash: vi.fn(),
  auth: vi.fn(),
  consumeRateLimit: vi.fn(),
  requestIdentity: vi.fn(),
  userFindUnique: vi.fn(),
  userCreate: vi.fn(),
  membershipFindMany: vi.fn(),
  organizationFindUnique: vi.fn(),
  organizationCreate: vi.fn(),
  membershipCreate: vi.fn(),
  auditCreate: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('bcryptjs', () => ({ hash: mocks.hash }));
vi.mock('@/auth', () => ({ auth: mocks.auth }));
vi.mock('@/lib/rate-limit', () => ({
  consumeRateLimit: mocks.consumeRateLimit,
  requestIdentity: mocks.requestIdentity,
}));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    user: { findUnique: mocks.userFindUnique, create: mocks.userCreate },
    membership: { findMany: mocks.membershipFindMany },
    organization: { findUnique: mocks.organizationFindUnique },
    $transaction: mocks.transaction,
  },
}));

const request = (url: string, body: unknown) => new NextRequest(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('registration and workspace onboarding APIs', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.hash.mockResolvedValue('bcrypt-hash');
    mocks.auth.mockResolvedValue({ user: { id: 'user-a', email: 'a@example.com' } });
    mocks.consumeRateLimit.mockResolvedValue(true);
    mocks.requestIdentity.mockReturnValue('ip-test');
    mocks.userFindUnique.mockResolvedValue(null);
    mocks.userCreate.mockResolvedValue({ id: 'user-a', name: 'Alex Example', email: 'alex@example.com', createdAt: new Date('2026-01-01') });
    mocks.membershipFindMany.mockResolvedValue([]);
    mocks.organizationFindUnique.mockResolvedValue(null);
    mocks.organizationCreate.mockResolvedValue({ id: 'org-a', name: 'Acme Cloud', slug: 'acme-cloud' });
    mocks.membershipCreate.mockResolvedValue({});
    mocks.auditCreate.mockResolvedValue({});
    mocks.transaction.mockImplementation(async (callback: (tx: unknown) => unknown) => callback({
      organization: { findUnique: mocks.organizationFindUnique, create: mocks.organizationCreate },
      membership: { create: mocks.membershipCreate },
      auditLog: { create: mocks.auditCreate },
    }));
  });

  it('normalizes email and stores only a password hash on successful registration', async () => {
    const { POST } = await import('../app/api/auth/register/route');
    const response = await POST(request('http://localhost/api/auth/register', {
      name: ' Alex Example ', email: 'ALEX@EXAMPLE.COM', password: 'StrongPassword123',
    }));
    expect(response.status).toBe(201);
    expect(mocks.userFindUnique).toHaveBeenCalledWith({ where: { email: 'alex@example.com' }, select: { id: true } });
    expect(mocks.hash).toHaveBeenCalledWith('StrongPassword123', 12);
    expect(mocks.userCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: { name: 'Alex Example', email: 'alex@example.com', passwordHash: 'bcrypt-hash' },
    }));
  });

  it('rejects weak or malformed registration data before touching the database', async () => {
    const { POST } = await import('../app/api/auth/register/route');
    const response = await POST(request('http://localhost/api/auth/register', {
      name: 'A', email: 'not-an-email', password: 'weak',
    }));
    expect(response.status).toBe(400);
    expect(mocks.userFindUnique).not.toHaveBeenCalled();
    expect(mocks.userCreate).not.toHaveBeenCalled();
  });

  it('returns conflict for an already registered email', async () => {
    mocks.userFindUnique.mockResolvedValue({ id: 'existing-user' });
    const { POST } = await import('../app/api/auth/register/route');
    const response = await POST(request('http://localhost/api/auth/register', {
      name: 'Alex Example', email: 'alex@example.com', password: 'StrongPassword123',
    }));
    expect(response.status).toBe(409);
    expect(mocks.userCreate).not.toHaveBeenCalled();
  });

  it('rate-limits registration attempts', async () => {
    mocks.consumeRateLimit.mockResolvedValue(false);
    const { POST } = await import('../app/api/auth/register/route');
    const response = await POST(request('http://localhost/api/auth/register', {
      name: 'Alex Example', email: 'alex@example.com', password: 'StrongPassword123',
    }));
    expect(response.status).toBe(429);
    expect(mocks.userFindUnique).not.toHaveBeenCalled();
  });

  it('requires authentication before creating a workspace', async () => {
    mocks.auth.mockResolvedValue(null);
    const { POST } = await import('../app/api/organizations/route');
    const response = await POST(request('http://localhost/api/organizations', { name: 'Acme Cloud' }));
    expect(response.status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('creates a workspace, OWNER membership, and audit event in one transaction', async () => {
    const { POST } = await import('../app/api/organizations/route');
    const response = await POST(request('http://localhost/api/organizations', { name: 'Acme Cloud' }));
    expect(response.status).toBe(201);
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.organizationCreate).toHaveBeenCalledWith({ data: { name: 'Acme Cloud', slug: 'acme-cloud' } });
    expect(mocks.membershipCreate).toHaveBeenCalledWith({ data: { userId: 'user-a', organizationId: 'org-a', role: 'OWNER' } });
    expect(mocks.auditCreate).toHaveBeenCalledWith({ data: expect.objectContaining({
      organizationId: 'org-a', actorUserId: 'user-a', action: 'organization.created',
    }) });
  });

  it('rejects invalid workspace names', async () => {
    const { POST } = await import('../app/api/organizations/route');
    const response = await POST(request('http://localhost/api/organizations', { name: ' ' }));
    expect(response.status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it('lists only organizations belonging to the authenticated user', async () => {
    const { GET } = await import('../app/api/organizations/route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect(mocks.membershipFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-a' },
    }));
  });

  it('does not disclose organization memberships to an anonymous visitor', async () => {
    mocks.auth.mockResolvedValue(null);
    const { GET } = await import('../app/api/organizations/route');
    const response = await GET();
    expect(response.status).toBe(401);
    expect(mocks.membershipFindMany).not.toHaveBeenCalled();
  });
});
