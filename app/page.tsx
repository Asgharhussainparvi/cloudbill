import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import DashboardContent from './dashboard-content';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect('/login');
  const membership = await prisma.membership.findFirst({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    select: { role: true, organization: { select: { id: true, name: true } } },
  });
  if (!membership) redirect('/onboarding');
  return <DashboardContent userName={session.user?.name ?? session.user?.email ?? 'Account'} organizationName={membership.organization.name} organizationId={membership.organization.id} role={membership.role} />;
}
