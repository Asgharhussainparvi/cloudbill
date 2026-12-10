import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { CostQuerySchema } from '@/lib/cost-explorer';
import { prisma } from '@/lib/prisma';
import { activeAwsAccountWhere, costRecordTenantWhere } from '@/lib/tenant-scope';

export const runtime = 'nodejs';
const accountIdSchema = z.string().regex(/^\d{12}$/);
function defaultDateRange() {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Returns persisted Cost Explorer dimensions, always scoped to an authenticated organization. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const organizationId = params.get('organizationId') ?? '';
  const access = await authorizeOrganization(organizationId);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });

  const accountId = params.get('accountId');
  const dimensionFilter = (params.get('dimension') ?? '').trim();
  if (dimensionFilter.length > 100) return NextResponse.json({ error: 'Dimension filter must be 100 characters or fewer.' }, { status: 400 });
  if (accountId && !accountIdSchema.safeParse(accountId).success) return NextResponse.json({ error: 'AWS account ID must contain 12 digits.' }, { status: 400 });
  const defaults = defaultDateRange();
  const query = CostQuerySchema.safeParse({
    start: params.get('start') ?? defaults.start,
    end: params.get('end') ?? defaults.end,
    granularity: 'DAILY',
    groupBy: params.get('groupBy') ?? 'SERVICE',
    metric: params.get('metric') ?? 'UnblendedCost',
  });
  if (!query.success) return NextResponse.json({ error: 'Invalid date range, dimension, or cost metric.', details: query.error.issues.map((issue) => issue.message) }, { status: 400 });

  const accountWhere = activeAwsAccountWhere(access.organizationId, accountId);
  const activeAccounts = await prisma.awsAccount.findMany({ where: accountWhere, select: { id: true } });
  if (!activeAccounts.length) return NextResponse.json({ status: 'connection_required', metric: query.data.metric, groupBy: query.data.groupBy, currency: null, data: [], totalsByDimension: [], totalsByService: [], total: null }, { headers: { 'Cache-Control': 'no-store' } });

  const where = {
    metric: query.data.metric,
    dimensionType: query.data.groupBy,
    ...(dimensionFilter ? { dimensionValue: { contains: dimensionFilter, mode: 'insensitive' as const } } : {}),
    periodStart: { gte: new Date(`${query.data.start}T00:00:00.000Z`) },
    periodEnd: { lte: new Date(`${query.data.end}T00:00:00.000Z`) },
    ...costRecordTenantWhere(access.organizationId, accountId),
  };
  const [grouped, dimensionTotals, currencyTotals, successfulSyncs] = await Promise.all([
    prisma.costRecord.groupBy({
      by: ['periodStart', 'currency'], where, _sum: { amount: true },
      orderBy: { periodStart: 'asc' }, take: 1000,
    }),
    prisma.costRecord.groupBy({
      by: ['dimensionValue', 'currency'], where, _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
    }),
    prisma.costRecord.groupBy({ by: ['currency'], where, _sum: { amount: true } }),
    prisma.syncRun.findMany({ where: { awsAccountId: { in: activeAccounts.map((account) => account.id) }, status: 'SUCCEEDED', groupBy: query.data.groupBy, metric: query.data.metric, periodStart: { lte: new Date(`${query.data.start}T00:00:00.000Z`) }, periodEnd: { gte: new Date(`${query.data.end}T00:00:00.000Z`) } }, select: { awsAccountId: true }, distinct: ['awsAccountId'] }),
  ]);
  const data = grouped.map((row) => ({ date: row.periodStart.toISOString().slice(0, 10), amount: row._sum.amount?.toString() ?? '0', currency: row.currency }));
  const totalsByDimension = dimensionTotals.map((row) => ({ dimension: row.dimensionValue, amount: row._sum.amount?.toString() ?? '0', currency: row.currency }));
  const totalsByService = query.data.groupBy === 'SERVICE' ? totalsByDimension.map((row) => ({ service: row.dimension, amount: row.amount, currency: row.currency })) : [];
  if (currencyTotals.length > 1) return NextResponse.json({ error: 'This workspace has billing data in multiple currencies. Select one AWS account in the dashboard to view a single currency.', currencies: currencyTotals.map((row) => row.currency) }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
  const currency = currencyTotals[0]?.currency ?? null;
  const total = currencyTotals[0]?._sum.amount?.toString() ?? null;
  const syncedIds = new Set(successfulSyncs.map((run) => run.awsAccountId));
  const allAccountsSynced = activeAccounts.every((account) => syncedIds.has(account.id));
  const status = allAccountsSynced ? 'ready' : successfulSyncs.length ? 'partial_sync_required' : 'sync_required';
  return NextResponse.json({ status, metric: query.data.metric, groupBy: query.data.groupBy, dimensionFilter: dimensionFilter || null, currency, total, totalsByDimension, totalsByService, data }, { headers: { 'Cache-Control': 'no-store' } });
}
