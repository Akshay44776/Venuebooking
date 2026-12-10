import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** URL-safe random token. */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

export const sha256Hex = (value: string): string => createHash('sha256').update(value).digest('hex');

export const hmacHex = (secret: string, value: string): string => createHmac('sha256', secret).update(value).digest('hex');

/** Constant-time string comparison (length differences are not secret here). */
export const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * DATA_ENCRYPTION_KEY is documented as 32 bytes base64. Anything else (a test string, a hex string)
 * is stretched with SHA-256 so the key is always exactly 32 bytes.
 */
export const deriveDataKey = (raw: string): Buffer => {
  const decoded = Buffer.from(raw, 'base64');
  return decoded.length === 32 ? decoded : createHash('sha256').update(raw).digest();
};

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext>, all base64url. */
export const encryptJson = (key: Buffer, value: unknown): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
};

/** Returns null for anything that is not a valid blob made with this key (tampered, wrong key, wrong format). */
export const decryptJson = <T>(key: Buffer, blob: string | null | undefined): T | null => {
  if (!blob) return null;
  const parts = blob.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1] as string, 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2] as string, 'base64url'));
    const plain = Buffer.concat([decipher.update(Buffer.from(parts[3] as string, 'base64url')), decipher.final()]);
    return JSON.parse(plain.toString('utf8')) as T;
  } catch {
    return null;
  }
};
