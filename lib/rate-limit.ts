import { createHash } from 'node:crypto';
import { prisma } from '@/lib/prisma';

/** Database-backed fixed-window limiter, shared across application instances. */
export async function consumeRateLimit(input: { bucket: string; identity: string; limit: number; windowSeconds: number }): Promise<boolean> {
  const key = createHash('sha256').update(`${input.bucket}:${input.identity}`).digest('hex');
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt", "updatedAt")
    VALUES (${key}, 1, NOW() + (${input.windowSeconds} * INTERVAL '1 second'), NOW())
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."resetAt" <= NOW() THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= NOW() THEN NOW() + (${input.windowSeconds} * INTERVAL '1 second') ELSE "RateLimitBucket"."resetAt" END,
      "updatedAt" = NOW()
    RETURNING "count"
  `;
  return (rows[0]?.count ?? input.limit + 1) <= input.limit;
}

export function requestIdentity(headers: Headers): string {
  // Configure the reverse proxy to overwrite these headers; never trust client-supplied forwarding headers directly.
  return headers.get('x-real-ip') ?? headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}
