// src/utils/search-text.ts
//
// Search that ignores Vietnamese accents and case: "nguyen" finds "Nguyễn", "hoa" finds "Hoà" and
// "Hòa" alike (the old and new tone-mark placements fold to the same letters), "đ" matches "d".

/** Lower case, no tone or vowel marks, đ as d, spaces collapsed. */
export function foldSearchText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when the query is empty or any of the values contains it, accents and case ignored. */
export function matchesSearch(query: string, ...values: (string | null | undefined)[]): boolean {
  const q = foldSearchText(query);
  if (!q) return true;
  return values.some((value) => foldSearchText(value).includes(q));
}
