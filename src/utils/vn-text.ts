// Vietnamese text helpers for display and local search only (no business meaning).

const TONE_MARKS = /[\u0300\u0301\u0303\u0309\u0323]/g;

/**
 * Search key: no diacritics at all, `đ` → `d`, lower case, single spaces.
 * "Phường Đông Hoà", "Đông Hòa" and "dong hoa" all give "phuong dong hoa".
 */
export function vnSearchKey(text: string | null | undefined): string {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when `query` (any accents, any case) is found inside `text`; an empty query matches everything. */
export function vnIncludes(text: string | null | undefined, query: string | null | undefined): boolean {
  const q = vnSearchKey(query);
  return q === '' || vnSearchKey(text).includes(q);
}

/**
 * Comparison key that keeps the tone of each word but not where it is written: "Hòa" and "Hoà",
 * "Thủy" and "Thuỷ" are the same, "Hòa" and "Hóa" are not. Case and spacing do not matter.
 */
export function vnSameTextKey(text: string | null | undefined): string {
  return String(text ?? '')
    .normalize('NFD')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const tones = (word.match(TONE_MARKS) ?? []).sort().join('');
      return `${word.replace(TONE_MARKS, '')}${tones}`.normalize('NFC');
    })
    .join(' ');
}

const COUNTRY_KEYS = new Set(['viet nam', 'vietnam']);

/**
 * One display line for an address: parts are split on commas, a part already shown earlier (same words,
 * accent placement ignored) is dropped, and "Việt Nam" is left out. Bug 381/445: line1 from a map
 * suggestion already carries the ward, and the ward and district may repeat it with "Hòa"/"Hoà".
 */
export function formatAddressText(parts: readonly (string | null | undefined)[]): string {
  const shown: string[] = [];
  const keys: string[] = [];
  for (const part of parts) {
    for (const piece of String(part ?? '').split(',')) {
      const text = piece.trim();
      if (!text) continue;
      if (COUNTRY_KEYS.has(vnSearchKey(text))) continue;
      const key = vnSameTextKey(text);
      // "Đông Hoà" after "Phường Đông Hòa" adds nothing either.
      if (keys.some((k) => k === key || k.endsWith(` ${key}`))) continue;
      keys.push(key);
      shown.push(text);
    }
  }
  return shown.join(', ');
}

/** Open Location Code ("7P28+XG", "M8PX+2Q8"); map suggestions sometimes start with one. */
const PLUS_CODE = /(^|[\s,])[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{0,3}(?=$|[\s,])/gi;

/**
 * Bug 418: a suggestion like "7P28+XG, Phường Bến Thành" was refused by the server for its "+".
 * The plus code is dropped and the leftover commas and spaces are tidied.
 */
export function stripPlusCode(text: string): string {
  return text
    .replace(PLUS_CODE, '$1')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
}
