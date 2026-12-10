import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { compare } from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { consumeRateLimit, requestIdentity } from '@/lib/rate-limit';
import { isPasswordVersionCurrent } from '@/lib/password-reset';

const credentialsSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(72).refine((value) => Buffer.byteLength(value, 'utf8') <= 72),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
  session: { strategy: 'jwt', maxAge: 60 * 60 * 8 },
  pages: { signIn: '/login' },
  providers: [Credentials({
    name: 'Email and password',
    credentials: { email: { label: 'Email', type: 'email' }, password: { label: 'Password', type: 'password' } },
    async authorize(raw, request) {
      const parsed = credentialsSchema.safeParse(raw);
      if (!parsed.success) return null;
      const email = parsed.data.email.toLowerCase();
      const [ipAllowed, emailAllowed] = await Promise.all([
        consumeRateLimit({ bucket: 'login-ip', identity: requestIdentity(request.headers), limit: 20, windowSeconds: 900 }),
        consumeRateLimit({ bucket: 'login-email', identity: email, limit: 10, windowSeconds: 900 }),
      ]);
      if (!ipAllowed || !emailAllowed) return null;
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user?.passwordHash) return null;
      const valid = await compare(parsed.data.password, user.passwordHash);
      if (!valid) return null;
      return { id: user.id, email: user.email, name: user.name, passwordChangedAt: user.passwordChangedAt?.getTime() ?? null };
    },
  })],
  callbacks: {
    async jwt({ token, user }) {
      if (user?.id) {
        token.userId = user.id;
        token.passwordChangedAt = typeof user.passwordChangedAt === 'number' ? user.passwordChangedAt : null;
        token.invalidated = false;
      }
      if (typeof token.userId === 'string' && !token.invalidated) {
        const current = await prisma.user.findUnique({ where: { id: token.userId }, select: { passwordChangedAt: true } });
        if (!current || !isPasswordVersionCurrent(token.passwordChangedAt, current.passwordChangedAt)) {
          delete token.userId;
          token.invalidated = true;
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && typeof token.userId === 'string' && !token.invalidated) {
        (session.user as typeof session.user & { id: string }).id = token.userId;
      }
      return session;
    },
  },
  trustHost: process.env.AUTH_TRUST_HOST === 'true',
});
