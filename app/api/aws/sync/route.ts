import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { assumeCustomerRole } from '@/lib/aws';
import { getCostAndUsage, CostQuerySchema } from '@/lib/cost-explorer';
import { decryptSecret } from '@/lib/crypto';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
const requestSchema = z.object({
  organizationId: z.string().min(1),
  accountId: z.string().regex(/^\d{12}$/),
  start: z.string().optional(),
  end: z.string().optional(),
  metric: z.enum(['UnblendedCost', 'BlendedCost', 'AmortizedCost', 'NetAmortizedCost']).optional(),
  groupBy: z.enum(['SERVICE', 'REGION', 'USAGE_TYPE', 'LINKED_ACCOUNT']).optional(),
});

function defaultDateRange() {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Pull and persist real daily service costs for one verified tenant-owned AWS account. */
export async function POST(request: NextRequest) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Provide a valid organization and 12-digit AWS account ID.' }, { status: 400 });
  const access = await authorizeOrganization(parsed.data.organizationId, ['OWNER', 'ADMIN', 'ANALYST']);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403 });
  const allowed = await consumeRateLimit({ bucket: 'aws-sync', identity: `${access.userId}:${access.organizationId}:${parsed.data.accountId}`, limit: 6, windowSeconds: 900 });
  if (!allowed) return NextResponse.json({ error: 'Too many billing sync attempts. Try again later.' }, { status: 429 });
  const account = await prisma.awsAccount.findUnique({
    where: { organizationId_awsAccountId: { organizationId: access.organizationId, awsAccountId: parsed.data.accountId } },
  });
  if (!account || account.status !== 'ACTIVE') return NextResponse.json({ error: 'A verified active AWS account is required before syncing billing data.' }, { status: 409 });

  const defaults = defaultDateRange();
  const query = CostQuerySchema.safeParse({
    start: parsed.data.start ?? defaults.start,
    end: parsed.data.end ?? defaults.end,
    granularity: 'DAILY',
    groupBy: parsed.data.groupBy ?? 'SERVICE',
    metric: parsed.data.metric ?? 'UnblendedCost',
  });
  if (!query.success) return NextResponse.json({ error: 'Invalid billing date range or cost metric.', details: query.error.issues.map((issue) => issue.message) }, { status: 400 });

  const syncRun = await prisma.syncRun.create({ data: { awsAccountId: account.id, status: 'RUNNING', source: 'COST_EXPLORER', periodStart: new Date(`${query.data.start}T00:00:00.000Z`), periodEnd: new Date(`${query.data.end}T00:00:00.000Z`), metric: query.data.metric, groupBy: query.data.groupBy } });
  try {
    const externalId = decryptSecret(account.externalIdEncrypted);
    const assumed = await assumeCustomerRole({ accountId: account.awsAccountId, roleArn: account.roleArn, externalId });
    const rows = await getCostAndUsage(assumed.credentials, query.data);
    const start = new Date(`${query.data.start}T00:00:00.000Z`);
    const end = new Date(`${query.data.end}T00:00:00.000Z`);
    const importedAt = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "AwsAccount" WHERE "id" = ${account.id} FOR UPDATE`;
      await tx.costRecord.deleteMany({ where: { awsAccountId: account.id, metric: query.data.metric, dimensionType: query.data.groupBy, periodStart: { gte: start }, periodEnd: { lte: end } } });
      if (rows.length) {
        await tx.costRecord.createMany({ data: rows.map((row) => ({
          awsAccountId: account.id,
          periodStart: new Date(`${row.periodStart}T00:00:00.000Z`),
          periodEnd: new Date(`${row.periodEnd}T00:00:00.000Z`),
          service: query.data.groupBy === 'SERVICE' ? row.dimension : 'All services',
          dimensionType: query.data.groupBy,
          dimensionValue: row.dimension,
          ...(query.data.groupBy === 'REGION' ? { region: row.dimension } : {}),
          ...(query.data.groupBy === 'USAGE_TYPE' ? { usageType: row.dimension } : {}),
          ...(query.data.groupBy === 'LINKED_ACCOUNT' ? { linkedAccount: row.dimension } : {}),
          metric: row.metric,
          amount: new Prisma.Decimal(row.amount),
          currency: row.unit,
        })) });
      }
      await tx.syncRun.update({ where: { id: syncRun.id }, data: { status: 'SUCCEEDED', finishedAt: importedAt, detail: `Imported ${rows.length} daily ${query.data.groupBy.toLowerCase()} cost rows (${query.data.metric}).` } });
      await tx.awsAccount.update({ where: { id: account.id }, data: { lastSyncedAt: importedAt } });
      await tx.auditLog.create({ data: { organizationId: access.organizationId, actorUserId: access.userId, action: 'aws.billing_sync_completed', targetType: 'aws_account', targetId: account.id, metadata: { source: 'COST_EXPLORER', metric: query.data.metric, groupBy: query.data.groupBy, rows: rows.length, start: query.data.start, end: query.data.end } } });
    });
    return NextResponse.json({ status: 'SUCCEEDED', accountId: account.awsAccountId, source: 'COST_EXPLORER', metric: query.data.metric, groupBy: query.data.groupBy, start: query.data.start, end: query.data.end, rowsImported: rows.length }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    await prisma.syncRun.update({ where: { id: syncRun.id }, data: { status: 'FAILED', finishedAt: new Date(), detail: 'Billing sync failed. See server-side operational logs.' } });
    await prisma.auditLog.create({ data: { organizationId: access.organizationId, actorUserId: access.userId, action: 'aws.billing_sync_failed', targetType: 'aws_account', targetId: account.id } });
    return NextResponse.json({ error: 'Billing synchronization failed. Verify AWS role access and try again.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
