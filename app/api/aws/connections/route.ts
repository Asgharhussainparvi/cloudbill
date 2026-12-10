import { createHash, randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { prisma } from '@/lib/prisma';
import { encryptSecret } from '@/lib/crypto';
import { consumeRateLimit } from '@/lib/rate-limit';
import { awsAccountUniqueWhere } from '@/lib/tenant-scope';

export const runtime = 'nodejs';
const schema = z.object({
  organizationId: z.string().min(1),
  accountId: z.string().regex(/^\d{12}$/),
  roleArn: z.string().regex(/^arn:aws:iam::\d{12}:role\/[A-Za-z0-9+=,.@_/-]+$/),
}).refine((v) => v.roleArn.split(':')[4] === v.accountId, { path: ['roleArn'], message: 'Role ARN account must match AWS account ID.' });

/** Create a one-time External ID challenge for the authenticated tenant. */
export async function POST(request: NextRequest) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Provide a valid organization, 12-digit AWS account ID, and matching IAM role ARN.' }, { status: 400 });
  const access = await authorizeOrganization(parsed.data.organizationId, ['OWNER', 'ADMIN']);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403 });
  const allowed = await consumeRateLimit({ bucket: 'aws-connect-challenge', identity: `${access.userId}:${access.organizationId}`, limit: 10, windowSeconds: 900 });
  if (!allowed) return NextResponse.json({ error: 'Too many AWS connection attempts. Try again later.' }, { status: 429 });
  const existing = await prisma.awsAccount.findUnique({ where: awsAccountUniqueWhere(access.organizationId, parsed.data.accountId) });
  if (existing?.status === 'ACTIVE') return NextResponse.json({ error: 'This AWS account is already connected to the organization.' }, { status: 409 });
  const externalId = randomBytes(32).toString('base64url');
  let externalIdEncrypted: string;
  try { externalIdEncrypted = encryptSecret(externalId); } catch { return NextResponse.json({ error: 'Server encryption is not configured. Set APP_ENCRYPTION_KEY before connecting AWS accounts.' }, { status: 503 }); }
  const externalIdHash = createHash('sha256').update(externalId).digest('hex');
  const externalIdExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const account = existing
    ? await prisma.awsAccount.update({ where: { id: existing.id }, data: { roleArn: parsed.data.roleArn, externalIdHash, externalIdEncrypted, externalIdExpiresAt, status: 'PENDING', lastVerifiedAt: null } })
    : await prisma.awsAccount.create({ data: { organizationId: access.organizationId, awsAccountId: parsed.data.accountId, roleArn: parsed.data.roleArn, externalIdHash, externalIdEncrypted, externalIdExpiresAt, status: 'PENDING' } });
  await prisma.auditLog.create({ data: { organizationId: access.organizationId, actorUserId: access.userId, action: 'aws.connection_challenge_created', targetType: 'aws_account', targetId: account.id } });
  return NextResponse.json({ connectionId: account.id, externalId, expiresAt: externalIdExpiresAt.toISOString(), status: 'PENDING', warning: 'Copy this External ID now. It is shown once and cannot be retrieved later.' }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}


export async function GET(request: NextRequest) {
  const organizationId = request.nextUrl.searchParams.get('organizationId') ?? '';
  const access = await authorizeOrganization(organizationId);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403 });
  const accounts = await prisma.awsAccount.findMany({
    where: { organizationId: access.organizationId },
    select: { id: true, awsAccountId: true, roleArn: true, status: true, lastVerifiedAt: true, lastSyncedAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  });
  return NextResponse.json({ accounts }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(request: NextRequest) {
  const parsed = z.object({ organizationId: z.string().min(1), accountId: z.string().regex(/^\d{12}$/) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Provide a valid organization and AWS account ID.' }, { status: 400 });
  const access = await authorizeOrganization(parsed.data.organizationId, ['OWNER', 'ADMIN']);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403 });
  const account = await prisma.awsAccount.findUnique({ where: awsAccountUniqueWhere(access.organizationId, parsed.data.accountId), select: { id: true } });
  if (!account) return NextResponse.json({ error: 'AWS account not found.' }, { status: 404 });
  await prisma.$transaction([
    prisma.awsAccount.update({ where: { id: account.id }, data: { status: 'REVOKED', externalIdHash: 'revoked', externalIdEncrypted: 'revoked', externalIdExpiresAt: null } }),
    prisma.auditLog.create({ data: { organizationId: access.organizationId, actorUserId: access.userId, action: 'aws.connection_revoked', targetType: 'aws_account', targetId: account.id } }),
  ]);
  return NextResponse.json({ status: 'REVOKED' }, { headers: { 'Cache-Control': 'no-store' } });
}
