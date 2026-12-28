import { randomBytes } from 'node:crypto';

// Crockford base32 (tanpa I, L, O, U) — 12+ karakter acak, mudah dibaca manusia.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateVerificationCode(length = 16): string {
  const bytes = randomBytes(length);
  let code = '';
  for (let index = 0; index < length; index += 1) {
    const byte = bytes[index] ?? 0;
    code += ALPHABET[byte % ALPHABET.length];
  }
  return code;
}
