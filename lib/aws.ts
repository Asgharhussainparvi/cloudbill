import { STSClient, AssumeRoleCommand } from '@aws-sdk/client-sts';
import { randomUUID } from 'node:crypto';
import { CostExplorerClient, GetCostAndUsageCommand } from '@aws-sdk/client-cost-explorer';
import { z } from 'zod';

export const AwsConnectSchema = z.object({
  accountId: z.string().regex(/^\d{12}$/, 'AWS account ID must contain 12 digits'),
  roleArn: z.string().regex(/^arn:aws:iam::\d{12}:role\/[A-Za-z0-9+=,.@_/-]+$/, 'Enter a valid IAM role ARN'),
  externalId: z.string().min(20).max(128),
}).refine((v) => v.roleArn.split(':')[4] === v.accountId, {
  message: 'Role ARN account must match the supplied AWS account ID', path: ['roleArn'],
});

export type AwsTemporaryCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiration?: Date;
};

/** Assumes a customer-created, read-only cross-account role. Credentials stay server-side. */
export async function assumeCustomerRole(input: z.infer<typeof AwsConnectSchema>) {
  const sts = new STSClient({ region: process.env.AWS_REGION ?? 'us-east-1' });
  const assumed = await sts.send(new AssumeRoleCommand({
    RoleArn: input.roleArn,
    RoleSessionName: `cloudbill-${randomUUID().slice(0, 8)}`,
    ExternalId: input.externalId,
    DurationSeconds: 900,
  }));
  const c = assumed.Credentials;
  if (!c?.AccessKeyId || !c.SecretAccessKey || !c.SessionToken) {
    throw new Error('AWS did not return temporary credentials');
  }
  const returnedAccount = assumed.AssumedRoleUser?.Arn?.split(':')[4];
  if (returnedAccount !== input.accountId) {
    throw new Error('Assumed role account does not match the supplied AWS account ID');
  }
  return {
    accountId: returnedAccount,
    assumedRoleArn: assumed.AssumedRoleUser?.Arn ?? null,
    credentials: {
      accessKeyId: c.AccessKeyId,
      secretAccessKey: c.SecretAccessKey,
      sessionToken: c.SessionToken,
      expiration: c.Expiration,
    } satisfies AwsTemporaryCredentials,
  };
}

export async function verifyAwsRole(input: z.infer<typeof AwsConnectSchema>) {
  const assumed = await assumeCustomerRole(input);
  const ce = new CostExplorerClient({ region: 'us-east-1', credentials: assumed.credentials });
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  await ce.send(new GetCostAndUsageCommand({
    TimePeriod: { Start: start.toISOString().slice(0, 10), End: end.toISOString().slice(0, 10) },
    Granularity: 'MONTHLY', Metrics: ['UnblendedCost'],
  }));
  return {
    accountId: assumed.accountId,
    assumedRoleArn: assumed.assumedRoleArn,
    verifiedAt: new Date().toISOString(),
  };
}
