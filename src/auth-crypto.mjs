import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { hash, verify, Algorithm } from '@node-rs/argon2';

const scrypt = promisify(crypto.scrypt);
const argon = { algorithm: Algorithm.Argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
const common = new Set(['password123456', 'password12345678', '123456789012', '1234567890123456', 'qwerty123456', 'letmein123456', 'administrator', 'changeme12345']);
export const randomToken = () => crypto.randomBytes(32).toString('base64url');
export const digestToken = (value) => crypto.createHash('sha256').update(value).digest('hex');
export const keyedDigest = (key, ...parts) => crypto.createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');

export function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const [local, domain, extra] = email.split('@');
  if (extra !== undefined || !local || local.length > 64 || email.length > 254 ||
      !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) || local.includes('..') ||
      local.startsWith('.') || local.endsWith('.') || !domain || !domain.includes('.') ||
      !domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return '';
  return email;
}

export function passwordError(password) {
  if (typeof password !== 'string' || [...password].length < 12 || Buffer.byteLength(password) > 1024) {
    return 'Use a password of at least 12 characters and at most 1024 bytes.';
  }
  if (common.has(password.toLowerCase()) || /^(.)\1+$/u.test(password)) return 'Choose a less common password.';
  return '';
}

export const hashPassword = (password) => hash(password, argon);

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || Buffer.byteLength(password) > 1024) return false;
  if (stored?.startsWith('$argon2id$')) return verify(stored, password);
  if (/^[0-9a-f]{32}:[0-9a-f]{128}$/.test(stored || '')) {
    const [salt, hex] = stored.split(':');
    return crypto.timingSafeEqual(await scrypt(password, salt, 64), Buffer.from(hex, 'hex'));
  }
  // Spend comparable time on unknown emails and OAuth-only accounts.
  await hashPassword(password);
  return false;
}

export function tokenVault(key) {
  if (!/^[0-9a-f]{64}$/i.test(key || '')) throw new Error('TOKEN_ENCRYPTION_KEY must be 64 hexadecimal characters.');
  const secret = Buffer.from(key, 'hex');
  return {
    seal(value, account, kind) {
      if (!value) return '';
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv);
      cipher.setAAD(Buffer.from(JSON.stringify([account, kind])));
      const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return 'v1:' + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
    },
    open(value, account, kind) {
      if (!value) return '';
      if (!value.startsWith('v1:')) throw new Error('Kick credential requires migration.');
      const bytes = Buffer.from(value.slice(3), 'base64url');
      const cipher = crypto.createDecipheriv('aes-256-gcm', secret, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(JSON.stringify([account, kind])));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    },
  };
}
