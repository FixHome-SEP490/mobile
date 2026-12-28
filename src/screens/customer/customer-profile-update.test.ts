import { greetingName, mergeUpdatedProfile, planProfileUpdate } from './customer-profile-update';
import { UserRole, type UserInfo } from '../../types';

const current: UserInfo = {
  id: 'u1', email: 'a@fixhome.vn', fullName: 'Khách Một', phoneNumber: '0901234567',
  isPhoneVerified: true, isEmailVerified: true, role: UserRole.CUSTOMER,
};

describe('mergeUpdatedProfile (bug 406)', () => {
  it('takes the server verification flag for the new number', () => {
    const next = mergeUpdatedProfile(current, { ...current, phoneNumber: '0912345678', isPhoneVerified: false });
    expect(next).toMatchObject({ phoneNumber: '0912345678', isPhoneVerified: false });
  });

  it('treats a changed number as unverified when the answer has no flag', () => {
    const next = mergeUpdatedProfile(current, { fullName: 'Khách Một', phoneNumber: '0912345678' });
    expect(next.isPhoneVerified).toBe(false);
  });

  it('keeps the badge when the number did not change', () => {
    const next = mergeUpdatedProfile(current, { fullName: 'Khách Hai', phoneNumber: '0901234567' });
    expect(next).toMatchObject({ fullName: 'Khách Hai', isPhoneVerified: true });
  });

  it('keeps the chosen avatar', () => {
    expect(mergeUpdatedProfile(current, { fullName: 'Khách Một' }, 'https://img.test/a.jpg').avatarUrl).toBe('https://img.test/a.jpg');
  });
});

const seeded = { fullName: 'Khách Hàng NVH SV 1', phoneNumber: '0901234567' };

describe('planProfileUpdate (bugs 384, 418)', () => {
  it('a seeded name with a digit does not block changing only the phone, and the name is not sent', () => {
    expect(planProfileUpdate(seeded, { fullName: 'Khách Hàng NVH SV 1', phoneNumber: '0912345678' }))
      .toEqual({ kind: 'send', payload: { phoneNumber: '0912345678' } });
  });

  it('a changed name is still checked', () => {
    const plan = planProfileUpdate(seeded, { fullName: 'Tên 2', phoneNumber: '0901234567' });
    expect(plan.kind).toBe('error');
    expect(planProfileUpdate(seeded, { fullName: '  Nguyễn Văn An ', phoneNumber: '0901234567' }))
      .toEqual({ kind: 'send', payload: { fullName: 'Nguyễn Văn An' } });
  });

  it('nothing changed sends nothing', () => {
    expect(planProfileUpdate(seeded, { fullName: ' Khách Hàng NVH SV 1 ', phoneNumber: '0901234567 ' })).toEqual({ kind: 'unchanged' });
  });

  it('emptying a saved phone says it cannot be removed instead of keeping it silently', () => {
    const plan = planProfileUpdate(seeded, { fullName: seeded.fullName, phoneNumber: '  ' });
    expect(plan).toEqual({ kind: 'error', message: expect.stringContaining('xoá số điện thoại') });
  });

  it('an invalid new phone is refused; adding a first phone works', () => {
    expect(planProfileUpdate(seeded, { fullName: seeded.fullName, phoneNumber: '123' }).kind).toBe('error');
    expect(planProfileUpdate({ fullName: 'An', phoneNumber: '' }, { fullName: 'An', phoneNumber: '0987654321' }))
      .toEqual({ kind: 'send', payload: { phoneNumber: '0987654321' } });
  });
});

describe('greetingName (bug 384)', () => {
  it('uses the last word made of letters, never a bare number', () => {
    expect(greetingName('Khách Hàng NVH SV 1')).toBe('SV');
    expect(greetingName('Nguyễn Văn An')).toBe('An');
    expect(greetingName('123 456')).toBe('123 456');
    expect(greetingName(undefined)).toBe('');
  });
});
