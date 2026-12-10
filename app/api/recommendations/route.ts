import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { buildCostOpportunities } from '@/lib/recommendations';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
const accountIdSchema = z.string().regex(/^\d{12}$/);
const metricSchema = z.enum(['UnblendedCost', 'BlendedCost', 'AmortizedCost', 'NetAmortizedCost']);

function comparisonPeriods(now = new Date()) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const currentStart = new Date(Date.UTC(year, month, 1));
  const currentEnd = new Date(Date.UTC(year, month, day + 1));
  const previousStart = new Date(Date.UTC(year, month - 1, 1));
  const daysInPreviousMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const previousEnd = new Date(Date.UTC(year, month - 1, Math.min(day, daysInPreviousMonth) + 1));
  return { currentStart, currentEnd, previousStart, previousEnd };
}

/** Builds read-only investigation recommendations from comparable, fully synced billing periods. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const access = await authorizeOrganization(params.get('organizationId') ?? '');
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  const accountId = params.get('accountId');
  if (accountId && !accountIdSchema.safeParse(accountId).success) return NextResponse.json({ error: 'AWS account ID must contain 12 digits.' }, { status: 400 });
  const metric = metricSchema.safeParse(params.get('metric') ?? 'UnblendedCost');
  if (!metric.success) return NextResponse.json({ error: 'Invalid cost metric.' }, { status: 400 });

  const accountWhere = { organizationId: access.organizationId, status: 'ACTIVE' as const, ...(accountId ? { awsAccountId: accountId } : {}) };
  const accounts = await prisma.awsAccount.findMany({ where: accountWhere, select: { id: true } });
  if (!accounts.length) return NextResponse.json({ status: 'connection_required', recommendations: [], currentPeriod: null, previousPeriod: null }, { headers: { 'Cache-Control': 'no-store' } });

  const periods = comparisonPeriods();
  const accountIds = accounts.map((account) => account.id);
  const [currentSyncs, previousSyncs] = await Promise.all([
    prisma.syncRun.findMany({ where: { awsAccountId: { in: accountIds }, status: 'SUCCEEDED', groupBy: 'SERVICE', metric: metric.data, periodStart: { lte: periods.currentStart }, periodEnd: { gte: periods.currentEnd } }, select: { awsAccountId: true }, distinct: ['awsAccountId'] }),
    prisma.syncRun.findMany({ where: { awsAccountId: { in: accountIds }, status: 'SUCCEEDED', groupBy: 'SERVICE', metric: metric.data, periodStart: { lte: periods.previousStart }, periodEnd: { gte: periods.previousEnd } }, select: { awsAccountId: true }, distinct: ['awsAccountId'] }),
  ]);
  const currentReady = new Set(currentSyncs.map((run) => run.awsAccountId));
  const previousReady = new Set(previousSyncs.map((run) => run.awsAccountId));
  if (!accounts.every((account) => currentReady.has(account.id) && previousReady.has(account.id))) {
    return NextResponse.json({ status: 'sync_required', recommendations: [], currentPeriod: { start: periods.currentStart.toISOString().slice(0, 10), end: periods.currentEnd.toISOString().slice(0, 10) }, previousPeriod: { start: periods.previousStart.toISOString().slice(0, 10), end: periods.previousEnd.toISOString().slice(0, 10) }, reason: 'Complete synchronized data for both comparable periods is required before recommendations can be generated.' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const baseWhere = { metric: metric.data, dimensionType: 'SERVICE', account: { is: accountWhere } };
  const [currentRows, previousRows] = await Promise.all([
    prisma.costRecord.groupBy({ by: ['service', 'currency'], where: { ...baseWhere, periodStart: { gte: periods.currentStart }, periodEnd: { lte: periods.currentEnd } }, _sum: { amount: true } }),
    prisma.costRecord.groupBy({ by: ['service', 'currency'], where: { ...baseWhere, periodStart: { gte: periods.previousStart }, periodEnd: { lte: periods.previousEnd } }, _sum: { amount: true } }),
  ]);
  const previousByKey = new Map(previousRows.map((row) => [`${row.service}\u0000${row.currency}`, row._sum.amount?.toNumber() ?? 0]));
  const currentKeys = new Set(currentRows.map((row) => `${row.service}\u0000${row.currency}`));
  const signals = [
    ...currentRows.map((row) => ({ service: row.service, currency: row.currency, currentAmount: row._sum.amount?.toNumber() ?? 0, previousAmount: previousByKey.get(`${row.service}\u0000${row.currency}`) ?? 0 })),
    ...previousRows.filter((row) => !currentKeys.has(`${row.service}\u0000${row.currency}`)).map((row) => ({ service: row.service, currency: row.currency, currentAmount: 0, previousAmount: row._sum.amount?.toNumber() ?? 0 })),
  ];
  const recommendations = signals.flatMap((signal) => buildCostOpportunities([signal]).map((item) => ({ ...item, currency: signal.currency }))).sort((a, b) => (b.confidence === 'medium' ? 1 : 0) - (a.confidence === 'medium' ? 1 : 0));
  return NextResponse.json({ status: 'ready', metric: metric.data, recommendations, currentPeriod: { start: periods.currentStart.toISOString().slice(0, 10), end: periods.currentEnd.toISOString().slice(0, 10) }, previousPeriod: { start: periods.previousStart.toISOString().slice(0, 10), end: periods.previousEnd.toISOString().slice(0, 10) }, note: 'These are investigation opportunities based on billing data, not verified idle resources or guaranteed savings. Utilization checks require supporting telemetry.' }, { headers: { 'Cache-Control': 'no-store' } });
}
