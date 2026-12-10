import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
const createSchema = z.object({ name: z.string().trim().min(2).max(80) });
const slugify = (value: string) => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const organizations = await prisma.membership.findMany({
    where: { userId },
    select: { role: true, organization: { select: { id: true, name: true, slug: true, createdAt: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return NextResponse.json({ organizations }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const allowed = await consumeRateLimit({ bucket: 'organization-create', identity: userId, limit: 10, windowSeconds: 3600 });
  if (!allowed) return NextResponse.json({ error: 'Too many workspace creation attempts. Try again later.' }, { status: 429 });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Organization name must be between 2 and 80 characters.' }, { status: 400 });
  const base = slugify(parsed.data.name) || 'workspace';
  const organization = await prisma.$transaction(async (tx) => {
    let slug = base;
    let suffix = 1;
    while (await tx.organization.findUnique({ where: { slug }, select: { id: true } })) {
      slug = `${base}-${suffix++}`;
    }
    const created = await tx.organization.create({ data: { name: parsed.data.name, slug } });
    await tx.membership.create({ data: { userId, organizationId: created.id, role: 'OWNER' } });
    await tx.auditLog.create({ data: { organizationId: created.id, actorUserId: userId, action: 'organization.created', targetType: 'organization', targetId: created.id } });
    return created;
  });
  return NextResponse.json({ organization, role: 'OWNER' }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
