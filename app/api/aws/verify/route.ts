import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit } from '@/lib/rate-limit';
import { verifyAwsRole } from '@/lib/aws';
import { awsAccountUniqueWhere } from '@/lib/tenant-scope';

export const runtime = 'nodejs';
const schema = z.object({ organizationId: z.string().min(1), accountId: z.string().regex(/^\d{12}$/), externalId: z.string().min(20).max(128) });

export async function POST(request: NextRequest) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Provide a valid organization, AWS account ID, and External ID.' }, { status: 400 });
  const access = await authorizeOrganization(parsed.data.organizationId, ['OWNER', 'ADMIN']);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403 });
  const allowed = await consumeRateLimit({ bucket: 'aws-verify', identity: `${access.userId}:${access.organizationId}:${parsed.data.accountId}`, limit: 8, windowSeconds: 900 });
  if (!allowed) return NextResponse.json({ error: 'Too many AWS verification attempts. Try again later.' }, { status: 429 });
  const account = await prisma.awsAccount.findUnique({ where: awsAccountUniqueWhere(access.organizationId, parsed.data.accountId) });
  if (!account || account.status !== 'PENDING') return NextResponse.json({ error: 'No pending AWS connection challenge was found.' }, { status: 404 });
  if (!account.externalIdExpiresAt || account.externalIdExpiresAt <= new Date()) {
    await prisma.awsAccount.update({ where: { id: account.id }, data: { status: 'ERROR' } });
    return NextResponse.json({ error: 'This AWS connection challenge has expired. Create a new challenge.' }, { status: 410 });
  }
  const submittedHash = createHash('sha256').update(parsed.data.externalId).digest();
  const expectedHash = Buffer.from(account.externalIdHash, 'hex');
  if (submittedHash.length !== expectedHash.length || !timingSafeEqual(submittedHash, expectedHash)) {
    return NextResponse.json({ error: 'External ID did not match the pending connection challenge.' }, { status: 403 });
  }
  try {
    const result = await verifyAwsRole({ accountId: account.awsAccountId, roleArn: account.roleArn, externalId: parsed.data.externalId });
    await prisma.$transaction([
      prisma.awsAccount.update({ where: { id: account.id }, data: { status: 'ACTIVE', lastVerifiedAt: new Date(result.verifiedAt) } }),
      prisma.auditLog.create({ data: { organizationId: access.organizationId, actorUserId: access.userId, action: 'aws.connection_verified', targetType: 'aws_account', targetId: account.id } }),
    ]);
    return NextResponse.json({ status: 'ACTIVE', accountId: result.accountId, verifiedAt: result.verifiedAt }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    await prisma.awsAccount.update({ where: { id: account.id }, data: { status: 'ERROR' } });
    await prisma.auditLog.create({ data: { organizationId: access.organizationId, actorUserId: access.userId, action: 'aws.connection_verification_failed', targetType: 'aws_account', targetId: account.id } });
    return NextResponse.json({ error: 'AWS role verification failed. Confirm the trust policy, External ID, and read-only Cost Explorer permissions.' }, { status: 422 });
  }
}
