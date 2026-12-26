import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** `owner` is not secret: it keeps the text of one project from being read as that of another. */
export function encrypt(text: string, key: Buffer, owner: string) {
  const initVector = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, initVector, { authTagLength: TAG_BYTES }).setAAD(Buffer.from(owner));
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([initVector, cipher.getAuthTag(), encrypted]).toString('base64');
}

export function decrypt(encoded: string, key: Buffer, owner: string) {
  const bytes = Buffer.from(encoded, 'base64');
  const initVector = bytes.subarray(0, IV_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, initVector, { authTagLength: TAG_BYTES })
    .setAAD(Buffer.from(owner))
    .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES), undefined, 'utf8') + decipher.final('utf8');
}
