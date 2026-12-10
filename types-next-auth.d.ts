import 'next-auth';
import type { DefaultSession } from 'next-auth';
declare module 'next-auth' {
  interface User { passwordChangedAt?: number | null }
  interface Session {
    user: { id: string } & DefaultSession['user'];
  }
}
declare module 'next-auth/jwt' {
  interface JWT { userId?: string; passwordChangedAt?: number | null; invalidated?: boolean }
}
