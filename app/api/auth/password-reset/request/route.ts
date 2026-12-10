import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit, requestIdentity } from '@/lib/rate-limit';
import { createPasswordResetToken, PASSWORD_RESET_TTL_MS } from '@/lib/password-reset';
import { sendPasswordResetEmail } from '@/lib/email';

export const runtime = 'nodejs';
const schema = z.object({ email: z.string().trim().email().max(254) });
const generic = { message: 'If an account exists for that email, password reset instructions will be sent.' };

export async function POST(request: NextRequest) {
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  const email = body.data.email.toLowerCase();
  const [ipAllowed, emailAllowed] = await Promise.all([
    consumeRateLimit({ bucket: 'password-reset-ip', identity: requestIdentity(request.headers), limit: 10, windowSeconds: 900 }),
    consumeRateLimit({ bucket: 'password-reset-email', identity: email, limit: 3, windowSeconds: 3600 }),
  ]);
  if (!ipAllowed || !emailAllowed) return NextResponse.json({ error: 'Too many requests. Try again later.' }, { status: 429 });
  const baseUrl = process.env.AUTH_URL;
  if (!baseUrl || !process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    return NextResponse.json({ error: 'Password recovery is temporarily unavailable.' }, { status: 503 });
  }
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, email: true } });
  if (!user) return NextResponse.json(generic, { headers: { 'Cache-Control': 'no-store' } });

  const { token, tokenHash } = createPasswordResetToken();
  await prisma.$transaction(async (tx) => {
    await tx.passwordResetToken.deleteMany({ where: { userId: user.id } });
    await tx.passwordResetToken.create({ data: { userId: user.id, tokenHash, expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS) } });
  });
  try {
    const resetUrl = new URL(`/reset-password?token=${encodeURIComponent(token)}`, baseUrl).toString();
    await sendPasswordResetEmail({ to: user.email, resetUrl });
  } catch {
    await prisma.passwordResetToken.deleteMany({ where: { tokenHash } });
    // Keep the response identical to the unknown-account path to avoid email enumeration.
    return NextResponse.json(generic, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json(generic, { headers: { 'Cache-Control': 'no-store' } });
}
