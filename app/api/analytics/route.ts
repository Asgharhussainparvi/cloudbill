import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { detectServiceAnomalies, forecastMonthEnd } from '@/lib/analytics';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
const querySchema = z.object({ organizationId: z.string().min(1), accountId: z.string().regex(/^\d{12}$/).optional(), metric: z.enum(['UnblendedCost', 'BlendedCost', 'AmortizedCost', 'NetAmortizedCost']).default('UnblendedCost') });

/** Analytics are derived exclusively from persisted Cost Explorer records. */
export async function GET(request: NextRequest) {
  const parsed = querySchema.safeParse({
    organizationId: request.nextUrl.searchParams.get('organizationId'),
    accountId: request.nextUrl.searchParams.get('accountId') ?? undefined,
    metric: request.nextUrl.searchParams.get('metric') ?? undefined,
  });
  if (!parsed.success) return NextResponse.json({ error: 'Invalid analytics query.' }, { status: 400 });
  const access = await authorizeOrganization(parsed.data.organizationId);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const historyStart = new Date(today.getTime() - 28 * 86400000);
  const dataStart = historyStart < monthStart ? historyStart : monthStart;
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsedDays = Math.max(1, Math.floor((today.getTime() - monthStart.getTime()) / 86400000));
  const accountWhere = { organizationId: access.organizationId, status: 'ACTIVE' as const, ...(parsed.data.accountId ? { awsAccountId: parsed.data.accountId } : {}) };
  const accounts = await prisma.awsAccount.findMany({ where: accountWhere, select: { id: true } });
  if (!accounts.length) return NextResponse.json({ status: 'connection_required', anomalies: [], forecast: null, currency: null }, { headers: { 'Cache-Control': 'no-store' } });

  const [rows, syncs, historySyncs] = await Promise.all([
    prisma.costRecord.groupBy({
      by: ['periodStart', 'service', 'currency'],
      where: { metric: parsed.data.metric, dimensionType: 'SERVICE', periodStart: { gte: dataStart, lt: today }, account: { is: accountWhere } },
      _sum: { amount: true }, orderBy: { periodStart: 'asc' }, take: 50000,
    }),
    prisma.syncRun.findMany({
      where: { awsAccountId: { in: accounts.map((account) => account.id) }, status: 'SUCCEEDED', groupBy: 'SERVICE', metric: parsed.data.metric, periodStart: { lte: monthStart }, periodEnd: { gte: today } },
      select: { awsAccountId: true }, distinct: ['awsAccountId'],
    }),
    prisma.syncRun.findMany({
      where: { awsAccountId: { in: accounts.map((account) => account.id) }, status: 'SUCCEEDED', groupBy: 'SERVICE', metric: parsed.data.metric, periodStart: { lte: historyStart }, periodEnd: { gte: today } },
      select: { awsAccountId: true }, distinct: ['awsAccountId'],
    }),
  ]);
  const currencies = [...new Set(rows.map((row) => row.currency))];
  if (currencies.length > 1) return NextResponse.json({ error: 'Select one AWS account to analyze multiple currencies separately.' }, { status: 409, headers: { 'Cache-Control': 'no-store' } });
  const currency = currencies[0] ?? null;
  const records = rows.map((row) => ({ date: row.periodStart.toISOString().slice(0, 10), service: row.service, amount: Number(row._sum.amount ?? 0), currency: row.currency }));
  const synced = new Set(syncs.map((sync) => sync.awsAccountId));
  const completeCurrentMonth = accounts.every((account) => synced.has(account.id));
  const dailyTotals = new Map<string, number>();
  for (const row of records.filter((item) => item.date >= monthStart.toISOString().slice(0, 10))) {
    dailyTotals.set(row.date, (dailyTotals.get(row.date) ?? 0) + row.amount);
  }
  // A complete sync establishes that absent calendar dates had no reported spend.
  const completeDailySeries = Array.from({ length: elapsedDays }, (_, index) => {
    const day = new Date(monthStart.getTime() + index * 86400000).toISOString().slice(0, 10);
    return dailyTotals.get(day) ?? 0;
  });
  const forecast = completeCurrentMonth
    ? forecastMonthEnd(completeDailySeries, elapsedDays, daysInMonth)
    : null;
  const historySyncedIds = new Set(historySyncs.map((sync) => sync.awsAccountId));
  const completeHistory = accounts.every((account) => historySyncedIds.has(account.id));
  const anomalies = completeHistory ? detectServiceAnomalies(records) : [];
  return NextResponse.json({
    status: completeCurrentMonth ? 'ready' : 'sync_required',
    metric: parsed.data.metric,
    currency,
    forecast: forecast ? { ...forecast, currency } : null,
    forecastUnavailableReason: completeCurrentMonth ? 'At least three observed days are required.' : 'A successful current-month sync covering all selected accounts is required.',
    anomalies: anomalies.map((item) => ({ ...item, currency })),
    anomalyHistoryDays: 28,
    anomalyUnavailableReason: completeHistory ? null : 'A successful sync covering the previous 28 days is required for every selected account.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}
