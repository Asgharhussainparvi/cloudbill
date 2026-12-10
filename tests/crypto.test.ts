import { afterEach, describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from '../lib/crypto';

describe('encrypted connection metadata', () => {
  const previous = process.env.APP_ENCRYPTION_KEY;
  afterEach(() => {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous;
  });
  it('round-trips with authenticated AES-256-GCM encryption', () => {
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const encrypted = encryptSecret('customer-external-id');
    expect(encrypted).not.toContain('customer-external-id');
    expect(decryptSecret(encrypted)).toBe('customer-external-id');
  });
  it('uses a fresh nonce for every encryption', () => {
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    expect(encryptSecret('same-value')).not.toBe(encryptSecret('same-value'));
  });
  it('rejects ciphertext tampering', () => {
    process.env.APP_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
    const encrypted = encryptSecret('tamper-check');
    const parts = encrypted.split('.');
    parts[3] = `${parts[3].slice(0, -1)}A`;
    expect(() => decryptSecret(parts.join('.'))).toThrow();
  });
});
