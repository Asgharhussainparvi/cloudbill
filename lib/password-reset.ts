import { createHash, randomBytes } from 'node:crypto';

export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
export function createPasswordResetToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashPasswordResetToken(token) };
}
export function hashPasswordResetToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
export function isValidPasswordResetToken(token: unknown): token is string {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{40,60}$/.test(token);
}

export function isPasswordVersionCurrent(tokenVersion: number | null | undefined, databaseVersion: Date | null | undefined): boolean {
  return (databaseVersion?.getTime() ?? null) === (tokenVersion ?? null);
}
