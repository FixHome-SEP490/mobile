import type { UserInfo } from '../../types';
import { validateFullName, validatePhoneNumber } from '../../utils/input-validation';

/**
 * The signed-in user after a profile save. The server answers with the whole profile; its
 * verification flags win, and when the number changed but the answer carries no flag the number is
 * treated as unverified (the server resets it), so the old number's badge never shows on the new one.
 */
export function mergeUpdatedProfile(current: UserInfo, updated: Partial<UserInfo>, avatarUrl?: string): UserInfo {
  const phoneChanged = (updated.phoneNumber ?? current.phoneNumber) !== current.phoneNumber;
  return {
    ...current,
    fullName: updated.fullName || current.fullName,
    phoneNumber: updated.phoneNumber ?? current.phoneNumber,
    avatarUrl: avatarUrl ?? updated.avatarUrl ?? current.avatarUrl,
    isEmailVerified: updated.isEmailVerified ?? current.isEmailVerified,
    isPhoneVerified: typeof updated.isPhoneVerified === 'boolean'
      ? updated.isPhoneVerified
      : phoneChanged ? false : current.isPhoneVerified,
  };
}


export type ProfileUpdatePlan =
  | { kind: 'error'; message: string }
  | { kind: 'unchanged' }
  | { kind: 'send'; payload: { fullName?: string; phoneNumber?: string } };

/**
 * What the profile sheet sends. Bug 384: a name kept from an older account (with a digit, say) is not checked
 * again when only the phone changes; only fields that changed are sent. Bug 418: the server cannot clear a
 * phone number, so emptying the field says so instead of silently keeping the old one.
 */
export function planProfileUpdate(
  current: { fullName: string; phoneNumber: string },
  edited: { fullName: string; phoneNumber: string },
): ProfileUpdatePlan {
  const name = edited.fullName.trim();
  const phone = edited.phoneNumber.trim();
  const nameChanged = name !== current.fullName.trim();
  const phoneChanged = phone !== current.phoneNumber.trim();
  if (nameChanged) {
    const issue = validateFullName(name);
    if (issue) return { kind: 'error', message: issue };
  }
  if (phoneChanged) {
    if (!phone) return { kind: 'error', message: 'Chưa thể xoá số điện thoại đã lưu. Bạn có thể nhập số mới để thay.' };
    const issue = validatePhoneNumber(phone);
    if (issue) return { kind: 'error', message: issue };
  }
  if (!nameChanged && !phoneChanged) return { kind: 'unchanged' };
  return {
    kind: 'send',
    payload: { ...(nameChanged ? { fullName: name } : {}), ...(phoneChanged ? { phoneNumber: phone } : {}) },
  };
}

/** Greeting name: the last word made of letters only ("Khách Hàng NVH SV 1" → "SV"), else the whole name. */
export function greetingName(fullName: string | null | undefined): string {
  const words = String(fullName ?? '').trim().split(/\s+/).filter(Boolean);
  for (let i = words.length - 1; i >= 0; i -= 1) {
    if (/^\p{L}[\p{L}'.-]*$/u.test(words[i])) return words[i];
  }
  return words.join(' ');
}
