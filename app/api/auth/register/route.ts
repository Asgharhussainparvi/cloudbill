import { NextRequest, NextResponse } from 'next/server';
import { hash } from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit, requestIdentity } from '@/lib/rate-limit';

export const runtime = 'nodejs';
const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(72).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/).refine((value) => Buffer.byteLength(value, 'utf8') <= 72),
});

export async function POST(request: NextRequest) {
  const allowed = await consumeRateLimit({ bucket: 'register', identity: requestIdentity(request.headers), limit: 5, windowSeconds: 900 });
  if (!allowed) return NextResponse.json({ error: 'Too many registration attempts. Try again later.' }, { status: 429 });
  const parsed = registerSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Provide a valid name, email, and password (12+ characters with upper/lowercase letters and a number).' }, { status: 400 });
  const email = parsed.data.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 });
  const passwordHash = await hash(parsed.data.password, 12);
  try {
    const user = await prisma.user.create({ data: { name: parsed.data.name, email, passwordHash }, select: { id: true, name: true, email: true, createdAt: true } });
    return NextResponse.json({ user }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') return NextResponse.json({ error: 'An account with this email already exists.' }, { status: 409 });
    throw error;
  }
}
