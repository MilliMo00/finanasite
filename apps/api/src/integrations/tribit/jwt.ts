import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Verifies the POSTBACK `token` (JWT, HS256, signed with the project SECRET KEY, valid 5 minutes —
 * per TriBit docs). Unlike the docs' sample handlers, a missing token is rejected: an unsigned
 * request could come from anyone.
 */
export function verifyHs256(token: unknown, secret: string, now = Date.now()): boolean {
  if (typeof token !== 'string' || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [h, p, s] = parts as [string, string, string];
  try {
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    if (header?.alg !== 'HS256') return false;
    const expected = createHmac('sha256', secret).update(`${h}.${p}`).digest();
    const given = Buffer.from(s, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    const sec = Math.floor(now / 1000);
    if (typeof payload?.exp === 'number' && sec >= payload.exp) return false;
    if (typeof payload?.nbf === 'number' && sec < payload.nbf) return false;
    return true;
  } catch {
    return false;
  }
}
