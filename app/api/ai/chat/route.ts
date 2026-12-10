import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { authorizeOrganization } from '@/lib/authorization';
import { CostQuerySchema } from '@/lib/cost-explorer';
import { explainBillingQuestion } from '@/lib/ai';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
const requestSchema = z.object({
  organizationId: z.string().min(1),
  accountId: z.string().regex(/^\d{12}$/).optional(),
  question: z.string().trim().min(4).max(1500),
  start: z.string().optional(),
  end: z.string().optional(),
  metric: z.enum(['UnblendedCost', 'BlendedCost', 'AmortizedCost', 'NetAmortizedCost']).optional(),
});

function defaultRange() {
  const now = new Date();
  return {
    start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10),
    end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString().slice(0, 10),
  };
}
function previousMonthWindow(start: string, end: string) {
  const startDate = new Date(`${start}T00:00:00.000Z`);
  const endDate = new Date(`${end}T00:00:00.000Z`);
  const previousStartMonth = new Date(Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() - 1, 1));
  const previousEndMonth = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() - 1, 1));
  const lastDayOfPreviousStartMonth = new Date(Date.UTC(previousStartMonth.getUTCFullYear(), previousStartMonth.getUTCMonth() + 1, 0)).getUTCDate();
  const lastDayOfPreviousEndMonth = new Date(Date.UTC(previousEndMonth.getUTCFullYear(), previousEndMonth.getUTCMonth() + 1, 0)).getUTCDate();
  const previousStart = new Date(Date.UTC(previousStartMonth.getUTCFullYear(), previousStartMonth.getUTCMonth(), Math.min(startDate.getUTCDate(), lastDayOfPreviousStartMonth)));
  const previousEnd = new Date(Date.UTC(previousEndMonth.getUTCFullYear(), previousEndMonth.getUTCMonth(), Math.min(endDate.getUTCDate(), lastDayOfPreviousEndMonth)));
  return { start: previousStart.toISOString().slice(0, 10), end: previousEnd.toISOString().slice(0, 10) };
}

/** Bedrock explains server-calculated billing facts; it does not calculate or invent money. */
export async function POST(request: NextRequest) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Provide an organization, a question, and valid optional billing filters.' }, { status: 400 });
  const access = await authorizeOrganization(parsed.data.organizationId);
  if (!access) return NextResponse.json({ error: 'Organization access denied.' }, { status: 403 });
  const allowed = await consumeRateLimit({ bucket: 'ai-chat', identity: `${access.userId}:${access.organizationId}`, limit: 12, windowSeconds: 900 });
  if (!allowed) return NextResponse.json({ error: 'Too many AI requests. Try again later.' }, { status: 429 });
  if (!process.env.BEDROCK_MODEL_ID) return NextResponse.json({ error: 'Amazon Bedrock is not configured. Set BEDROCK_REGION and BEDROCK_MODEL_ID.' }, { status: 503 });

  const defaults = defaultRange();
  const current = CostQuerySchema.safeParse({ start: parsed.data.start ?? defaults.start, end: parsed.data.end ?? defaults.end, granularity: 'DAILY', groupBy: 'SERVICE', metric: parsed.data.metric ?? 'UnblendedCost' });
  if (!current.success) return NextResponse.json({ error: 'Invalid billing date range or cost metric.' }, { status: 400 });
  let previous = previousMonthWindow(current.data.start, current.data.end);
  if (Date.parse(`${previous.start}T00:00:00.000Z`) >= Date.parse(`${previous.end}T00:00:00.000Z`)) {
    const duration = Date.parse(`${current.data.end}T00:00:00.000Z`) - Date.parse(`${current.data.start}T00:00:00.000Z`);
    const previousEnd = new Date(`${current.data.start}T00:00:00.000Z`);
    const previousStart = new Date(previousEnd.getTime() - duration);
    previous = { start: previousStart.toISOString().slice(0, 10), end: previousEnd.toISOString().slice(0, 10) };
  }
  const previousQuery = CostQuerySchema.safeParse({ ...current.data, ...previous });
  if (!previousQuery.success) return NextResponse.json({ error: 'The comparison period is outside the supported date range.' }, { status: 400 });

  const accountWhere = { organizationId: access.organizationId, status: 'ACTIVE' as const, ...(parsed.data.accountId ? { awsAccountId: parsed.data.accountId } : {}) };
  const accounts = await prisma.awsAccount.findMany({ where: accountWhere, select: { id: true } });
  if (!accounts.length) return NextResponse.json({ error: 'Connect and verify an AWS account before asking billing questions.' }, { status: 409 });

  const previousStart = new Date(`${previous.start}T00:00:00.000Z`);
  const currentEnd = new Date(`${current.data.end}T00:00:00.000Z`);
  const previousEnd = new Date(`${previous.end}T00:00:00.000Z`);
  const currentStart = new Date(`${current.data.start}T00:00:00.000Z`);
  const [currentSyncs, previousSyncs] = await Promise.all([
    prisma.syncRun.findMany({ where: { awsAccountId: { in: accounts.map((account) => account.id) }, status: 'SUCCEEDED', groupBy: 'SERVICE', metric: current.data.metric, periodStart: { lte: currentStart }, periodEnd: { gte: currentEnd } }, select: { awsAccountId: true }, distinct: ['awsAccountId'] }),
    prisma.syncRun.findMany({ where: { awsAccountId: { in: accounts.map((account) => account.id) }, status: 'SUCCEEDED', groupBy: 'SERVICE', metric: current.data.metric, periodStart: { lte: previousStart }, periodEnd: { gte: previousEnd } }, select: { awsAccountId: true }, distinct: ['awsAccountId'] }),
  ]);
  const currentSyncedIds = new Set(currentSyncs.map((run) => run.awsAccountId));
  const previousSyncedIds = new Set(previousSyncs.map((run) => run.awsAccountId));
  if (!accounts.every((account) => currentSyncedIds.has(account.id) && previousSyncedIds.has(account.id))) return NextResponse.json({ error: 'Sync every active AWS account for the current and comparison periods before asking billing questions.' }, { status: 409 });

  const makeWhere = (start: string, end: string) => ({
    metric: current.data.metric,
    dimensionType: 'SERVICE',
    periodStart: { gte: new Date(`${start}T00:00:00.000Z`) },
    periodEnd: { lte: new Date(`${end}T00:00:00.000Z`) },
    account: { is: accountWhere },
  });
  const [currentServices, previousServices, currentAggregate, previousAggregate] = await Promise.all([
    prisma.costRecord.groupBy({ by: ['service', 'currency'], where: makeWhere(current.data.start, current.data.end), _sum: { amount: true }, orderBy: { _sum: { amount: 'desc' } } }),
    prisma.costRecord.groupBy({ by: ['service', 'currency'], where: makeWhere(previous.start, previous.end), _sum: { amount: true } }),
    prisma.costRecord.aggregate({ where: makeWhere(current.data.start, current.data.end), _sum: { amount: true } }),
    prisma.costRecord.aggregate({ where: makeWhere(previous.start, previous.end), _sum: { amount: true } }),
  ]);
  if (!currentServices.length) return NextResponse.json({ error: 'No Cost Explorer cost rows were returned for the selected period.' }, { status: 409 });
  const currencies = new Set([...currentServices, ...previousServices].map((row) => row.currency));
  if (currencies.size > 1) return NextResponse.json({ error: 'This workspace has billing data in multiple currencies. Select one AWS account.' }, { status: 409 });
  const currency = currentServices[0].currency;
  const currentTotal = currentAggregate._sum.amount ?? new Prisma.Decimal(0);
  const previousTotal = previousAggregate._sum.amount ?? new Prisma.Decimal(0);
  const delta = currentTotal.sub(previousTotal);
  const changePercent = previousTotal.isZero() ? null : delta.div(previousTotal.abs()).mul(100).toDecimalPlaces(2).toString();
  const currentByService = new Map(currentServices.map((row) => [row.service, row._sum.amount ?? new Prisma.Decimal(0)]));
  const priorByService = new Map(previousServices.map((row) => [row.service, row._sum.amount ?? new Prisma.Decimal(0)]));
  const serviceNames = new Set([...currentByService.keys(), ...priorByService.keys()]);
  const serviceFacts = [...serviceNames].map((service) => {
    const amount = currentByService.get(service) ?? new Prisma.Decimal(0);
    const prior = priorByService.get(service) ?? new Prisma.Decimal(0);
    return { service, currentAmount: amount.toString(), previousAmount: prior.toString(), changeAmount: amount.sub(prior).toString() };
  }).sort((a, b) => new Prisma.Decimal(b.currentAmount).comparedTo(a.currentAmount));
  const facts = {
    period: { start: current.data.start, endExclusive: current.data.end },
    comparisonPeriod: { start: previous.start, endExclusive: previous.end },
    metric: current.data.metric,
    currency,
    currentTotal: currentTotal.toString(),
    previousTotal: previousTotal.toString(),
    changeAmount: delta.toString(),
    changePercent,
    services: serviceFacts,
  };

  try {
    const explanation = await explainBillingQuestion({ question: parsed.data.question, context: facts });
    return NextResponse.json({ explanation, facts }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'CloudBill could not generate a safe billing explanation. Check Bedrock access and try again.' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
