// The voucher request of each payment, kept until the server says how it ended. A timeout says nothing about the hold:
// the voucher may be held on the server, so every payment method waits until the same request is settled. The record
// holds ids only (never a price) and is written to the phone, so leaving the screen or closing the app keeps it.
import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fundedCheckoutApi, VoucherHoldEndedError, type VoucherCheckoutPreview } from '../../../api/funded-checkout.api';
import { onSessionEnd } from '../../../services/session-cleanup';
import { useAuthStore } from '../../../store/auth.store';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isClearRejection } from '../technician/command-errors';
import { newUuidV4, toApplied, type AppliedVoucher } from './voucher-checkout';

/** reserving: a hold was asked for; held: the server confirmed it; releasing: giving it back was asked for. */
type Phase = 'reserving' | 'held' | 'releasing';
export interface VoucherAttempt {
  scopeId: string;
  claimId: string;
  phase: Phase;
  /** The idempotency key of the hold request; the same request is always repeated with the same key. */
  attemptId?: string;
  reservationId?: string;
  at: number;
}
/** held: the server has this hold. none: the server has none. unknown: not settled, payments stay locked. */
export type HoldOutcome =
  | { kind: 'held'; voucher: AppliedVoucher; message?: string }
  | { kind: 'none'; message?: string }
  | { kind: 'unknown' };

export const VOUCHER_UNCLEAR = 'Chưa rõ kết quả giữ voucher. Bạn chưa thể thanh toán cho đến khi kiểm tra xong. Hãy bấm "Kiểm tra lại voucher" trong màn Thanh toán.';
const HOLD_FAILED = 'Chưa giữ được voucher. Bạn có thể thử lại.';
const RELEASE_REFUSED = 'Chưa bỏ được voucher. Voucher vẫn đang được giữ.';
const STORE_KEY = 'fixhome.voucher-attempts.v1';
/** A hold lives 15 minutes on the server: past that, no hold on the server means the old request can leave nothing behind. */
const HOLD_LIFETIME_MS = 15 * 60 * 1000;
const RECORD_TTL_MS = 24 * 60 * 60 * 1000;

let attempts: Record<string, VoucherAttempt> = {};
const sending = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** What is known of the records on this phone. Until they are read, an empty list proves nothing and payments stay locked. */
let records: 'pending' | 'ready' | 'error' = 'pending';
/** The file was read but is not ours to understand: nothing in it can be lost by writing over it. */
let damaged = false;
/** Payments the server answered for ("no hold") while the phone's records could not be read. */
const verified = new Set<string>();
/** Goes up when a session ends; an answer asked for before that is dropped. */
let session = 0;
let restoring: Promise<void> | null = null;
let writes: Promise<unknown> = Promise.resolve();

const emit = () => { version++; listeners.forEach((listener) => listener()); };
const keyOf = (scopeId: string) => `${useAuthStore.getState().user?.id ?? ''}/${scopeId}`;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function readStored(raw: string | null): Record<string, VoucherAttempt> {
  const parsed: unknown = raw ? JSON.parse(raw) : {};
  if (!isRecord(parsed)) throw new Error('voucher records unreadable');
  return Object.fromEntries(Object.entries(parsed).filter(([, v]) => isRecord(v) && isText(v.scopeId) && isText(v.claimId)
    && ['reserving', 'held', 'releasing'].includes(String(v.phase)) && typeof v.at === 'number' && Date.now() - v.at < RECORD_TTL_MS
    && (v.phase === 'reserving' ? isText(v.attemptId) : isText(v.reservationId)))) as Record<string, VoucherAttempt>;
}

function persist(): Promise<unknown> {
  // A failed write keeps the record in memory; the server still refuses a second payment while a voucher is held.
  writes = writes.then(async () => {
    // Records not read yet must not be written over; they are merged with the new ones first.
    if (records !== 'ready') await restoreVoucherAttempts();
    if (records === 'ready' || damaged) await AsyncStorage.setItem(STORE_KEY, JSON.stringify(attempts));
  }).catch(() => undefined);
  return writes;
}

export function restoreVoucherAttempts(): Promise<void> {
  if (records === 'ready') return Promise.resolve();
  if (restoring) return restoring;
  const asked = session;
  restoring = (async () => {
    let raw: string | null = null, stored: Record<string, VoucherAttempt> | null = null;
    try { raw = await AsyncStorage.getItem(STORE_KEY); stored = readStored(raw); } catch { /* unread is not empty: see below */ }
    if (asked !== session) return;
    const unsaved = Object.keys(attempts).length > 0;
    records = stored ? 'ready' : 'error'; damaged = !stored && raw !== null; restoring = null;
    if (stored) attempts = { ...stored, ...attempts };
    emit();
    if (stored && unsaved) void persist();
  })();
  return restoring;
}

function put(key: string, next: VoucherAttempt | null): Promise<unknown> {
  attempts = { ...attempts };
  if (next) attempts[key] = next; else delete attempts[key];
  emit();
  return persist();
}

/** Forgets everything in memory; `storage` also clears the phone. A read still under way for the old session changes nothing. */
export function resetVoucherAttempts(storage = true): Promise<unknown> {
  session++; attempts = {}; sending.clear(); verified.clear(); restoring = null; damaged = false;
  records = storage ? 'ready' : 'pending'; emit();
  return storage ? persist() : Promise.resolve();
}
onSessionEnd(() => resetVoucherAttempts());

export const voucherAttemptOf = (scopeId: string): VoucherAttempt | null => attempts[keyOf(scopeId)] ?? null;

/** Nothing says yet whether this payment has an open voucher request: neither the phone's records nor the server. */
const unread = (key: string) => records !== 'ready' && !attempts[key] && !verified.has(key);

/**
 * True while no payment may start, also before the records are read. A hold on screen always came from the server, so it settles a hold request;
 * a release that is not settled locks even then.
 */
export function voucherLocked(scopeId: string, applied: AppliedVoucher | null): boolean {
  const attempt = voucherAttemptOf(scopeId);
  if (unread(keyOf(scopeId))) return true;
  return !!attempt && (attempt.phase === 'releasing' || !applied || (attempt.phase === 'reserving' && sending.has(keyOf(scopeId))));
}

export function useVoucherAttempt(scopeId: string, applied: AppliedVoucher | null) {
  useSyncExternalStore(subscribe, readVersion, readVersion);
  useEffect(() => { void restoreVoucherAttempts(); }, []);
  const key = keyOf(scopeId), waiting = unread(key);
  return {
    attempt: voucherAttemptOf(scopeId), sending: sending.has(key) || (waiting && records === 'pending'), locked: voucherLocked(scopeId, applied),
    /** The records could not be read: the voucher section must be offered so the customer can check again. */
    unreadable: waiting && records === 'error',
  };
}
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
const readVersion = () => version;

const heldRecord = (voucher: AppliedVoucher, attemptId?: string): VoucherAttempt => ({
  scopeId: voucher.scopeId, claimId: voucher.claimId, phase: 'held', reservationId: voucher.reservationId, at: Date.now(), ...(attemptId ? { attemptId } : {}),
});
/** Keeps a hold on record once its time is over on this phone, so payments wait for the server's word. */
export function rememberHold(voucher: AppliedVoucher): void {
  if (!voucherAttemptOf(voucher.scopeId)) void put(keyOf(voucher.scopeId), heldRecord(voucher));
}
/** The payment went through: the voucher was spent with it. */
export function forgetVoucherAttempt(scopeId: string): void {
  if (voucherAttemptOf(scopeId)) void put(keyOf(scopeId), null);
}

/**
 * Asks the server what it holds for this payment. `replay` first repeats an unanswered hold request with the same key:
 * the server answers with the same hold (or how it ended) and never holds twice.
 */
export async function checkVoucherHold(scopeId: string, options: { replay?: boolean; preview?: VoucherCheckoutPreview } = {}): Promise<HoldOutcome> {
  const key = keyOf(scopeId), asked = session;
  // The phone's own record comes first: it holds the key of the request to repeat.
  if (records !== 'ready') await restoreVoucherAttempts();
  if (asked !== session || keyOf(scopeId) !== key || sending.has(key)) return { kind: 'unknown' };
  const started = attempts[key], marked = !!started || unread(key);
  // A plain look-up locks nothing: a request started meanwhile is newer than its answer.
  if (marked) { sending.add(key); emit(); }
  const current = () => asked === session && keyOf(scopeId) === key && attempts[key] === started;
  const accept = (voucher: AppliedVoucher, attemptId?: string): HoldOutcome => { void put(key, heldRecord(voucher, attemptId)); return { kind: 'held', voucher }; };
  try {
    let settled = started?.phase !== 'reserving', message: string | undefined;
    if (options.replay && started?.phase === 'reserving') {
      try {
        const reservation = await fundedCheckoutApi.reserve(started.claimId, scopeId, started.attemptId!);
        settled = true;
        const voucher = options.preview ? toApplied(reservation, options.preview) : null;
        if (!current()) return { kind: 'unknown' };
        if (voucher) return accept(voucher, reservation.attemptId);
      } catch (error) {
        if (error instanceof VoucherHoldEndedError) { settled = true; message = error.message; }
        else if (isClearRejection(error)) { settled = true; message = extractApiErrorMessage(error, HOLD_FAILED); }
      }
    }
    const found = await fundedCheckoutApi.getHold(scopeId);
    if (!current()) return { kind: 'unknown' };
    if (found) {
      const voucher = toApplied(found.reservation, found.preview);
      return voucher ? accept(voucher, found.reservation.attemptId) : { kind: 'unknown' };
    }
    if (!settled && started && Date.now() - started.at < HOLD_LIFETIME_MS) return { kind: 'unknown' };
    if (records !== 'ready') verified.add(key);
    if (started) void put(key, null);
    return { kind: 'none', ...(message ? { message } : {}) };
  } catch {
    return { kind: 'unknown' };
  } finally {
    if (marked && asked === session) { sending.delete(key); emit(); }
  }
}

/** Holds a voucher for this payment. The request is on record before it is sent. */
export async function reserveVoucher(scopeId: string, claimId: string, preview: VoucherCheckoutPreview): Promise<HoldOutcome> {
  if (voucherAttemptOf(scopeId) || unread(keyOf(scopeId))) return { kind: 'unknown' };
  await put(keyOf(scopeId), { scopeId, claimId, phase: 'reserving', attemptId: newUuidV4(), at: Date.now() });
  const outcome = await checkVoucherHold(scopeId, { replay: true, preview });
  return outcome.kind === 'none' && !outcome.message ? { kind: 'none', message: HOLD_FAILED } : outcome;
}

/** Gives a held voucher back; without a clear answer the hold is read again, never assumed gone. */
export async function releaseVoucher(voucher: AppliedVoucher): Promise<HoldOutcome> {
  const { scopeId } = voucher, key = keyOf(scopeId);
  if (sending.has(key)) return { kind: 'unknown' };
  const record: VoucherAttempt = { ...heldRecord(voucher), phase: 'releasing' };
  sending.add(key);
  let released = false, refusal: string | undefined;
  try {
    await put(key, record);
    await fundedCheckoutApi.release(voucher.reservationId);
    released = true;
  } catch (error) {
    if (isClearRejection(error)) refusal = extractApiErrorMessage(error, RELEASE_REFUSED);
  } finally {
    sending.delete(key); emit();
  }
  if (attempts[key] !== record) return { kind: 'unknown' };
  if (released) { void put(key, null); return { kind: 'none' }; }
  const outcome = await checkVoucherHold(scopeId);
  return outcome.kind === 'held' ? { ...outcome, message: refusal ?? RELEASE_REFUSED } : outcome;
}
