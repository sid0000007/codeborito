import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export const nonce = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('base64url');

export function sealToken(token: string, key: Buffer, userId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((v) => v.toString('base64url')).join('.');
}

export function openToken(ciphertext: string, key: Buffer, userId: string) {
  const [iv, tag, body] = ciphertext.split('.');
  if (!iv || !tag || !body) throw new Error('Invalid encrypted GitHub credential');
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  cipher.setAAD(Buffer.from(userId));
  cipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([cipher.update(Buffer.from(body, 'base64url')), cipher.final()]).toString(
    'utf8',
  );
}

export function validSignature(raw: Buffer, header: unknown, secret: string) {
  if (typeof header !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(header)) return false;
  return timingSafeEqual(
    createHmac('sha256', secret).update(raw).digest(),
    Buffer.from(header.slice(7), 'hex'),
  );
}
