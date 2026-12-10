import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import AwsAccountsPanel from './panel';

export const dynamic = 'force-dynamic';
export default async function AwsAccountsPage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect('/login');
  const membership = await prisma.membership.findFirst({
    where: { userId }, orderBy: { createdAt: 'asc' },
    select: { role: true, organization: { select: { id: true, name: true } } },
  });
  if (!membership) redirect('/onboarding');
  return <AwsAccountsPanel organizationId={membership.organization.id} organizationName={membership.organization.name} role={membership.role} />;
}
