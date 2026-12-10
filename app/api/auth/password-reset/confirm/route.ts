import { NextRequest, NextResponse } from 'next/server';
import { hash } from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit, requestIdentity } from '@/lib/rate-limit';
import { hashPasswordResetToken, isValidPasswordResetToken } from '@/lib/password-reset';

export const runtime = 'nodejs';
const schema = z.object({
  token: z.string().refine(isValidPasswordResetToken),
  password: z.string().min(12).max(72).regex(/[a-z]/).regex(/[A-Z]/).regex(/[0-9]/)
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72),
});

export async function POST(request: NextRequest) {
  const allowed = await consumeRateLimit({ bucket: 'password-reset-confirm', identity: requestIdentity(request.headers), limit: 10, windowSeconds: 900 });
  if (!allowed) return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid or expired reset request.' }, { status: 400 });
  const tokenHash = hashPasswordResetToken(parsed.data.token);
  const reset = await prisma.passwordResetToken.findUnique({ where: { tokenHash }, select: { id: true, userId: true, expiresAt: true } });
  if (!reset || reset.expiresAt <= new Date()) {
    if (reset) await prisma.passwordResetToken.delete({ where: { id: reset.id } });
    return NextResponse.json({ error: 'Invalid or expired reset request.' }, { status: 400 });
  }
  const passwordHash = await hash(parsed.data.password, 12);
  try {
    await prisma.$transaction(async (tx) => {
      // Conditional deletion makes token consumption atomic under concurrent requests.
      const consumed = await tx.passwordResetToken.deleteMany({ where: { id: reset.id, expiresAt: { gt: new Date() } } });
      if (consumed.count !== 1) throw new Error('RESET_TOKEN_ALREADY_USED');
      await tx.user.update({ where: { id: reset.userId }, data: { passwordHash, passwordChangedAt: new Date() } });
      await tx.passwordResetToken.deleteMany({ where: { userId: reset.userId } });
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'RESET_TOKEN_ALREADY_USED') {
      return NextResponse.json({ error: 'Invalid or expired reset request.' }, { status: 400 });
    }
    throw error;
  }
  return NextResponse.json({ message: 'Password updated. Please sign in again.' }, { headers: { 'Cache-Control': 'no-store' } });
}
