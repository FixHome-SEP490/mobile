import {
  isEmailAddress,
  normalizePhoneNumber,
  otpCooldownSeconds,
  validateEmail,
  validatePassword,
  validatePhoneNumber,
} from './input-validation';

// Luật phải khớp IsEmail() mặc định, Phone() + Matches và IsByteLength(0, 72) ở backend.
describe('validateEmail khớp IsEmail của máy chủ (lỗi 405)', () => {
  it.each(['nguoidung@example.com', 'a.b+c@gmail.com', 'ten@sub.domain.vn', 'x@xn--p1ai.xn--p1ai'])('nhận %s', (email) => {
    expect(validateEmail(email)).toBe('');
  });

  it.each([
    'a@b.c', // đuôi tên miền chỉ 1 chữ
    'abc@gmail..com', // hai dấu chấm liền nhau ở tên miền
    'ab..c@gmail.com', // hai dấu chấm liền nhau ở phần trước @
    '.abc@gmail.com',
    'abc.@gmail.com',
    'abc@-gmail.com',
    'abc@gmail-.com',
    'abc@gmail.c0m',
    'abc@gmail',
    'abc@@gmail.com',
    'a b@gmail.com',
    `${'a'.repeat(65)}@gmail.com`,
  ])('chặn %s', (email) => {
    expect(validateEmail(email)).toBe('Email sai định dạng');
    expect(isEmailAddress(email)).toBe(false);
  });
});

describe('validatePassword theo byte (lỗi 405)', () => {
  it('chặn mật khẩu có dấu vượt 72 byte dù chưa tới 72 ký tự', () => {
    const accented = 'Aa1!' + 'ể'.repeat(23); // 27 ký tự, 4 + 69 = 73 byte
    expect(accented.length).toBeLessThan(72);
    expect(validatePassword(accented)).toBe('Mật khẩu quá dài, tối đa 72 byte');
    expect(validatePassword('Aa1!' + 'ể'.repeat(22))).toBe('');
  });
});

describe('số điện thoại +84 như máy chủ (lỗi 416)', () => {
  it('nhận +84 và đổi về đầu số 0', () => {
    expect(validatePhoneNumber('+84912345678')).toBe('');
    expect(normalizePhoneNumber(' +84912345678 ')).toBe('0912345678');
    expect(normalizePhoneNumber('0912345678')).toBe('0912345678');
  });

  it('vẫn chặn số sai sau khi đổi', () => {
    expect(validatePhoneNumber('+8412345')).not.toBe('');
    expect(validatePhoneNumber('84912345678')).not.toBe('');
    expect(validatePhoneNumber('+84112345678')).not.toBe('');
  });
});

describe('otpCooldownSeconds', () => {
  it('đọc số giây từ câu chặn 60 giây của máy chủ', () => {
    expect(otpCooldownSeconds({ response: { status: 400, data: { error: { message: 'Vui lòng đợi 42 giây trước khi yêu cầu mã OTP mới' } } } })).toBe(42);
  });

  it('lỗi khác thì trả null', () => {
    expect(otpCooldownSeconds({ response: { status: 400, data: { error: { message: 'Mã OTP không đúng' } } } })).toBeNull();
    expect(otpCooldownSeconds({ response: { status: 500, data: { error: { message: 'Vui lòng đợi 42 giây' } } } })).toBeNull();
    expect(otpCooldownSeconds(new Error('offline'))).toBeNull();
  });
});
