import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { badRequest } from './errors';

/** AES-256-GCM for small secrets (integration credentials). Format: v1.<iv>.<tag>.<ciphertext>, base64url. */
function key(secret: string | undefined) {
  if (!secret) throw badRequest('Integration credentials cannot be stored: INTEGRATIONS_SECRET is not configured on the server');
  return createHash('sha256').update(secret).digest();
}

export function seal(secret: string | undefined, data: Record<string, string>): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret), iv);
  const body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

export function open(secret: string | undefined, sealed: string): Record<string, string> {
  const [v, iv, tag, body] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !body) throw new Error('Unsupported credential format');
  const d = createDecipheriv('aes-256-gcm', key(secret), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8'));
}
