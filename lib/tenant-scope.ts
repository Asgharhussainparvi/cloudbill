/** Shared Prisma filters that keep AWS resources inside the authorized tenant. */
export function awsAccountUniqueWhere(organizationId: string, awsAccountId: string) {
  return { organizationId_awsAccountId: { organizationId, awsAccountId } };
}

export function activeAwsAccountWhere(organizationId: string, awsAccountId?: string | null) {
  return {
    organizationId,
    status: 'ACTIVE' as const,
    ...(awsAccountId ? { awsAccountId } : {}),
  };
}

export function costRecordTenantWhere(organizationId: string, awsAccountId?: string | null) {
  return { account: { is: activeAwsAccountWhere(organizationId, awsAccountId) } };
}
