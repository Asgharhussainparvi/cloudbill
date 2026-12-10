import { CostExplorerClient, GetCostAndUsageCommand } from '@aws-sdk/client-cost-explorer';
import type { AwsTemporaryCredentials } from './aws';
import { z } from 'zod';

export const CostQuerySchema = z.object({
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  granularity: z.enum(['DAILY', 'MONTHLY']).default('DAILY'),
  groupBy: z.enum(['SERVICE', 'REGION', 'USAGE_TYPE', 'LINKED_ACCOUNT']).default('SERVICE'),
  metric: z.enum(['UnblendedCost', 'BlendedCost', 'AmortizedCost', 'NetAmortizedCost']).default('UnblendedCost'),
}).superRefine((v, ctx) => {
  const start = Date.parse(`${v.start}T00:00:00Z`);
  const end = Date.parse(`${v.end}T00:00:00Z`);
  const validDate = (value: string, timestamp: number) => Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
  if (!validDate(v.start, start) || !validDate(v.end, end) || start >= end) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Start date must be earlier than end date' });
  }
  if (end - start > 366 * 24 * 60 * 60 * 1000) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A single query cannot exceed 366 days' });
  }
});

export type CostQuery = z.infer<typeof CostQuerySchema>;
export type NormalizedCost = {
  periodStart: string;
  periodEnd: string;
  dimension: string;
  amount: string;
  unit: string;
  metric: CostQuery['metric'];
};

/** Retrieves actual Cost Explorer data, handling AWS pagination and preserving metric labels. */
export async function getCostAndUsage(
  credentials: AwsTemporaryCredentials,
  rawQuery: CostQuery,
): Promise<NormalizedCost[]> {
  const query = CostQuerySchema.parse(rawQuery);
  const client = new CostExplorerClient({ region: 'us-east-1', credentials });
  const rows: NormalizedCost[] = [];
  let nextToken: string | undefined;
  do {
    const response = await client.send(new GetCostAndUsageCommand({
      TimePeriod: { Start: query.start, End: query.end },
      Granularity: query.granularity,
      Metrics: [query.metric],
      GroupBy: [{ Type: 'DIMENSION', Key: query.groupBy }],
      ...(nextToken ? { NextPageToken: nextToken } : {}),
    }));
    for (const result of response.ResultsByTime ?? []) {
      for (const group of result.Groups ?? []) {
        const metric = group.Metrics?.[query.metric];
        const amount = metric?.Amount ?? '0';
        if (!amount.trim() || !Number.isFinite(Number(amount))) throw new Error('AWS returned a non-finite cost amount');
        rows.push({
          periodStart: result.TimePeriod?.Start ?? query.start,
          periodEnd: result.TimePeriod?.End ?? query.end,
          dimension: group.Keys?.[0] ?? 'Unknown',
          amount,
          unit: metric?.Unit ?? 'USD',
          metric: query.metric,
        });
      }
    }
    nextToken = response.NextPageToken;
  } while (nextToken);
  return rows;
}
