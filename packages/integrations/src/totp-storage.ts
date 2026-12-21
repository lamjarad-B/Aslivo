import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function key(encoded: string | undefined) {
  if (!encoded || !/^[a-f0-9]{64}$/i.test(encoded))
    throw new Error('TOTP_ENCRYPTION_KEY doit contenir 32 octets en hexadécimal.');
  return Buffer.from(encoded, 'hex');
}

export function sealTotp(secret: string, email: string, encoded: string | undefined) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(encoded), iv);
  cipher.setAAD(Buffer.from(email.toLowerCase()));
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return 'v1:' + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

export function openTotp(envelope: string, email: string, encoded: string | undefined) {
  if (!envelope.startsWith('v1:')) throw new Error('Exécutez la migration des secrets TOTP.');
  const data = Buffer.from(envelope.slice(3), 'base64url');
  const cipher = createDecipheriv('aes-256-gcm', key(encoded), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(email.toLowerCase()));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}
