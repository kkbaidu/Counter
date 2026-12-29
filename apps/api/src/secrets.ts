import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// no I, L, O or U, so a code read aloud or copied by hand is not mistaken
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Ten characters, 50 random bits, shown as XXXXX-XXXXX. */
export const newCode = () => [...randomBytes(10)].map(b => ALPHABET[b % 32]).join('').replace(/^.{5}/, '$&-');
export const plain = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, '');
export const newSecret = () => randomBytes(32).toString('base64url');
/** For random secrets only. Passwords are hashed by Better Auth. */
export const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
export const matches = (secret: string, stored: string) => timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(stored));
