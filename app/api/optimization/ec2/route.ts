import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit } from '@/lib/rate-limit';
import { decryptSecret } from '@/lib/crypto';
import { assumeCustomerRole } from '@/lib/aws';
import { inspectEc2Cpu } from '@/lib/cloudwatch';

export const runtime = 'nodejs';
const schema = z.object({
  organizationId: z.string().min(1),
  accountId: z.string().regex(/^\d{12}$/),
  region: z.string().regex(/^[a-z]{2}(?:-gov)?(?:-[a-z0-9]+)+-\d$/, 'Enter a valid AWS region identifier.'),
});

/** On-demand, read-only EC2 CPU evidence. No metrics or resource state are persisted. */
export async function GET(request: NextRequest) {
  const parsed = schema.safeParse({
    organizationId: request.nextUrl.searchParams.get('organizationId'),
    accountId: request.nextUrl.searchParams.get('accountId'),
    region: request.nextUrl.searchParams.get('region'),
  });
  if (!parsed.success) return NextResponse.json({ error: 'Provide an organization, 12-digit AWS account ID, and AWS region.' }, { status: 400 });

  const access = await authorizeOrganization(parsed.data.organizationId);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403 });
  const allowed = await consumeRateLimit({ bucket: 'ec2-cloudwatch-inspection', identity: `${access.userId}:${access.organizationId}:${parsed.data.accountId}`, limit: 4, windowSeconds: 900 });
  if (!allowed) return NextResponse.json({ error: 'EC2 telemetry checks are rate limited. Try again in 15 minutes.' }, { status: 429 });

  const account = await prisma.awsAccount.findUnique({
    where: { organizationId_awsAccountId: { organizationId: access.organizationId, awsAccountId: parsed.data.accountId } },
    select: { id: true, awsAccountId: true, roleArn: true, externalIdEncrypted: true, status: true },
  });
  if (!account || account.status !== 'ACTIVE') return NextResponse.json({ error: 'The selected AWS account is not actively connected to this organization.' }, { status: 404 });

  try {
    const externalId = decryptSecret(account.externalIdEncrypted);
    const assumed = await assumeCustomerRole({ accountId: account.awsAccountId, roleArn: account.roleArn, externalId });
    const result = await inspectEc2Cpu({ credentials: assumed.credentials, region: parsed.data.region });
    await prisma.auditLog.create({ data: {
      organizationId: access.organizationId,
      actorUserId: access.userId,
      action: 'aws.ec2_cloudwatch_inspection_completed',
      targetType: 'aws_account',
      targetId: account.id,
      metadata: { region: parsed.data.region, instancesScanned: result.instancesScanned, truncated: result.truncated },
    } });
    return NextResponse.json({ status: 'ready', accountId: account.awsAccountId, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    await prisma.auditLog.create({ data: {
      organizationId: access.organizationId,
      actorUserId: access.userId,
      action: 'aws.ec2_cloudwatch_inspection_failed',
      targetType: 'aws_account',
      targetId: account.id,
      metadata: { region: parsed.data.region },
    } });
    return NextResponse.json({ error: 'Could not inspect EC2 telemetry. Confirm the customer role grants ec2:DescribeInstances and cloudwatch:GetMetricStatistics in the selected region.' }, { status: 422, headers: { 'Cache-Control': 'no-store' } });
  }
}
