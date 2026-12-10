import { describe, expect, it } from 'vitest';
import { createPasswordResetToken, hashPasswordResetToken, isPasswordVersionCurrent, isValidPasswordResetToken, PASSWORD_RESET_TTL_MS } from '../lib/password-reset';

describe('password recovery primitives', () => {
  it('generates a high-entropy URL-safe token and stores only its SHA-256 hash', () => {
    const result = createPasswordResetToken();
    expect(isValidPasswordResetToken(result.token)).toBe(true);
    expect(result.tokenHash).toBe(hashPasswordResetToken(result.token));
    expect(result.tokenHash).not.toContain(result.token);
    expect(createPasswordResetToken().token).not.toBe(result.token);
  });
  it('rejects malformed token inputs', () => {
    expect(isValidPasswordResetToken(null)).toBe(false);
    expect(isValidPasswordResetToken('short')).toBe(false);
    expect(isValidPasswordResetToken('x'.repeat(64))).toBe(false);
  });
  it('sets a 30-minute expiry window', () => expect(PASSWORD_RESET_TTL_MS).toBe(30 * 60 * 1000));
  it('invalidates sessions when the password-change version differs', () => {
    const changedAt = new Date('2026-12-09T10:00:00.000Z');
    expect(isPasswordVersionCurrent(changedAt.getTime(), changedAt)).toBe(true);
    expect(isPasswordVersionCurrent(null, changedAt)).toBe(false);
    expect(isPasswordVersionCurrent(1, null)).toBe(false);
  });
});
