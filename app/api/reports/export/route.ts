import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { CostQuerySchema } from '@/lib/cost-explorer';
import { toCsv } from '@/lib/csv';
import { prisma } from '@/lib/prisma';
import { costRecordTenantWhere } from '@/lib/tenant-scope';

export const runtime = 'nodejs';
const accountIdSchema = z.string().regex(/^\d{12}$/);
const MAX_EXPORT_ROWS = 50_000;

/** Export persisted Cost Explorer dimension rows; no live AWS calls or cross-tenant queries. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const organizationId = params.get('organizationId') ?? '';
  const access = await authorizeOrganization(organizationId);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });

  const accountId = params.get('accountId');
  const dimensionFilter = (params.get('dimension') ?? '').trim();
  if (dimensionFilter.length > 100) return NextResponse.json({ error: 'Dimension filter must be 100 characters or fewer.' }, { status: 400 });
  if (accountId && !accountIdSchema.safeParse(accountId).success) {
    return NextResponse.json({ error: 'AWS account ID must contain 12 digits.' }, { status: 400 });
  }
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString().slice(0, 10);
  const query = CostQuerySchema.safeParse({
    start: params.get('start') ?? monthStart,
    end: params.get('end') ?? tomorrow,
    granularity: 'DAILY',
    groupBy: params.get('groupBy') ?? 'SERVICE',
    metric: params.get('metric') ?? 'UnblendedCost',
  });
  if (!query.success) return NextResponse.json({ error: 'Invalid date range or cost metric.' }, { status: 400 });

  const rows = await prisma.costRecord.findMany({
    where: {
      metric: query.data.metric,
      dimensionType: query.data.groupBy,
      ...(dimensionFilter ? { dimensionValue: { contains: dimensionFilter, mode: 'insensitive' as const } } : {}),
      periodStart: { gte: new Date(`${query.data.start}T00:00:00.000Z`) },
      periodEnd: { lte: new Date(`${query.data.end}T00:00:00.000Z`) },
      ...costRecordTenantWhere(access.organizationId, accountId),
    },
    select: {
      periodStart: true, periodEnd: true, service: true, dimensionValue: true, amount: true, currency: true,
      account: { select: { awsAccountId: true } },
    },
    orderBy: [{ periodStart: 'asc' }, { service: 'asc' }],
    take: MAX_EXPORT_ROWS + 1,
  });
  if (rows.length > MAX_EXPORT_ROWS) {
    return NextResponse.json({ error: `Export exceeds ${MAX_EXPORT_ROWS.toLocaleString()} rows. Narrow the date range or select one AWS account.` }, { status: 413 });
  }

  const csv = toCsv([
    ['Period start (UTC)', 'Period end (UTC)', 'AWS account ID', 'Dimension type', 'Dimension', 'Cost metric', 'Amount', 'Currency'],
    ...rows.map((row) => [
      row.periodStart.toISOString().slice(0, 10),
      row.periodEnd.toISOString().slice(0, 10),
      row.account.awsAccountId,
      query.data.groupBy,
      row.dimensionValue,
      query.data.metric,
      row.amount.toString(),
      row.currency,
    ]),
  ]);
  const filename = `cloudbill-costs-${query.data.groupBy.toLowerCase()}-${query.data.start}-to-${query.data.end}.csv`;
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
