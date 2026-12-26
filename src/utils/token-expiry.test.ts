import { tokenExpiresSoon, tokenExpiry } from './token-expiry';

const b64url = (value: string) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let bits = 0; let acc = 0; let out = '';
  for (const char of value) {
    acc = (acc << 8) | char.charCodeAt(0); bits += 8;
    while (bits >= 6) { bits -= 6; out += chars[(acc >> bits) & 63]; }
  }
  if (bits > 0) out += chars[(acc << (6 - bits)) & 63];
  return out;
};
const jwt = (payload: object) => `${b64url('{"alg":"HS256"}')}.${b64url(JSON.stringify(payload))}.sig`;

test('reads exp from a JWT', () => {
  expect(tokenExpiry(jwt({ sub: 'u', exp: 1_900_000_000 }))).toBe(1_900_000_000);
});

test('expired or about to expire within the skew counts as soon', () => {
  const now = 1_800_000_000_000;
  expect(tokenExpiresSoon(jwt({ exp: now / 1000 - 1 }), now)).toBe(true);
  expect(tokenExpiresSoon(jwt({ exp: now / 1000 + 10 }), now)).toBe(true);
  expect(tokenExpiresSoon(jwt({ exp: now / 1000 + 600 }), now)).toBe(false);
});

test.each([null, undefined, '', 'not-a-jwt', 'a.***.c', `x.${b64url('not json')}.y`, jwt({ sub: 'no exp' })])('unreadable token %p is not treated as expired', (token) => {
  expect(tokenExpiresSoon(token)).toBe(false);
});
