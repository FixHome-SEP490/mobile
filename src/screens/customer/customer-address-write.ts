import type { AddressData, CreateAddressRequest } from '../../api/users.api';
import { useAuthStore } from '../../store/auth.store';

export interface CustomerAddressWrite {
  ownerId: string;
  payload: Partial<CreateAddressRequest>;
  baselineIds: string[];
  knownId: string | null;
  posting: boolean;
  /** The server answered the write with the saved row: its id is proof, the field echo is not needed. */
  acknowledged?: boolean;
  /** Session the write belongs to; another login never inherits the lock. */
  generation?: number;
  startedAt?: number;
}

/** A lock older than this is only kept until one read-back; it never blocks the editor for good. */
export const CUSTOMER_ADDRESS_WRITE_TTL_MS = 15 * 60 * 1000;

// A timeout is not evidence of rejection. Preserve the lock across editor remounts, for this session only.
export const customerProfileAddressWrites = new Map<string, CustomerAddressWrite>();

/** Drops locks of another account, another session or past their time limit; returns the one left for the owner. */
export function activeCustomerAddressWrite(ownerId: string, generation: number, now = Date.now()): CustomerAddressWrite | undefined {
  for (const [key, attempt] of customerProfileAddressWrites) {
    const otherSession = key !== ownerId || (attempt.generation !== undefined && attempt.generation !== generation);
    const expired = !attempt.posting && attempt.startedAt !== undefined && now - attempt.startedAt > CUSTOMER_ADDRESS_WRITE_TTL_MS;
    if (otherSession || expired) customerProfileAddressWrites.delete(key);
  }
  return customerProfileAddressWrites.get(ownerId);
}

/** Wall clock for write locks, kept out of render code. */
export function addressWriteClock(): number {
  return Date.now();
}

export function clearCustomerAddressWrites() {
  customerProfileAddressWrites.clear();
}

// Logout or switching account drops every address lock of the previous session.
// Optional call: some screen tests replace the store with a bare mock.
useAuthStore.subscribe?.((state, previous) => {
  if (!state.isAuthenticated || state.user?.id !== previous.user?.id) clearCustomerAddressWrites();
});

/** Characters the server's address validator accepts (IsAddressField): letters, digits, marks, space and , . / ( ) # ' ’ & : – -. */
const ADDRESS_FIELD_DISALLOWED = /[^\p{L}\p{N}\u0300-\u036f ,./()#'\u2019&:\u2013-]+/gu;
const PLUS_CODE = /(^|[\s,])[23456789CFGHJMPQRVWX]{2,8}\+[23456789CFGHJMPQRVWX]{0,3}(?=$|[\s,])/gi;

/**
 * C13: map text (suggestion or reverse lookup) may carry a plus code, "+", emoji or other symbols the server refuses.
 * They are dropped before the text goes into the field, so the person never meets a refusal for text they did not type.
 */
export function geocodedAddressText(text: string | null | undefined): string {
  return String(text ?? '')
    .normalize('NFC')
    .replace(PLUS_CODE, '$1')
    .replace(ADDRESS_FIELD_DISALLOWED, ' ')
    .split(',')
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(', ');
}

/** Same text normalisation the server applies before saving (NFC, no-break space, collapsed spaces, trimmed). */
export function normalizeAddressComparable(value: string): string {
  return value.normalize('NFC').replace(/[ \u00a0]+/g, ' ').replace(/^ | $/g, '');
}

export function confirmedCustomerAddressWrite(attempt: CustomerAddressWrite, rows: AddressData[]) {
  if (attempt.posting) return undefined;
  if (attempt.acknowledged && attempt.knownId) {
    return rows.find(row => row.id === attempt.knownId && row.userId === attempt.ownerId);
  }
  return rows.find(row => {
    if (row.userId !== attempt.ownerId) return false;
    if (attempt.knownId ? row.id !== attempt.knownId : attempt.baselineIds.includes(row.id)) return false;
    return Object.entries(attempt.payload).every(([key, wanted]) => {
      if (wanted === undefined) return true;
      const actual = row[key as keyof AddressData];
      if ((key === 'lat' || key === 'lng') && typeof wanted === 'number') {
        return typeof actual === 'number' && Number.isFinite(actual) && Math.round(actual * 1e7) === Math.round(wanted * 1e7);
      }
      // The server makes the first address the default even when the switch was off.
      if (key === 'isDefault' && wanted === false) return true;
      if (typeof wanted === 'string' && typeof actual === 'string') {
        return normalizeAddressComparable(actual) === normalizeAddressComparable(wanted);
      }
      return wanted === null ? actual == null : actual === wanted;
    });
  });
}
