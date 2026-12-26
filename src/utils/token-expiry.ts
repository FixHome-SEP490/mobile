// src/utils/token-expiry.ts
//
// Reads the `exp` claim of the access token (no verification: the server stays the authority). Used where a
// request cannot ride the axios refresh path, such as <Image> headers for a chat photo.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function decodeBase64Url(input: string): string | null {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const char of input.replace(/=+$/, '')) {
    const index = ALPHABET.indexOf(char === '+' ? '-' : char === '/' ? '_' : char);
    if (index < 0) return null;
    value = (value << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((value >> bits) & 0xff);
    }
  }
  return out;
}

/** Seconds-since-epoch `exp` of a JWT, or null when it cannot be read. */
export function tokenExpiry(token: string | null | undefined): number | null {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  const json = decodeBase64Url(payload);
  if (!json) return null;
  try {
    const exp = (JSON.parse(json) as { exp?: unknown }).exp;
    return typeof exp === 'number' && Number.isFinite(exp) ? exp : null;
  } catch {
    return null;
  }
}

/** True when the token has expired or will within `skewMs`; an unreadable token counts as not expired. */
export function tokenExpiresSoon(token: string | null | undefined, now = Date.now(), skewMs = 30_000): boolean {
  const exp = tokenExpiry(token);
  return exp !== null && exp * 1000 - skewMs <= now;
}
