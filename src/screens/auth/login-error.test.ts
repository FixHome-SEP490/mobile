import { isPendingVerificationError, loginErrorMessage } from './login-error';
test('network failure differs from rejected credentials without exposing details', () => {
  expect(loginErrorMessage({ isAxiosError: true, code: 'ERR_NETWORK', message: 'private URL' })).toContain('Không thể kết nối');
  expect(loginErrorMessage({ isAxiosError: true, response: { status: 401, data: { error: { message: 'Email hoặc mật khẩu không đúng.' } } } })).toBe('Email hoặc mật khẩu không đúng.');
});

test('recognises an account that still needs its registration OTP (bug 403)', () => {
  expect(isPendingVerificationError({ response: { status: 403, data: { error: { message: 'Tài khoản chưa được kích hoạt. Vui lòng xác thực mã OTP gửi về email để hoàn tất đăng ký.' } } } })).toBe(true);
  expect(isPendingVerificationError({ response: { status: 403, data: { error: { message: 'Tài khoản đang bị khoá.' } } } })).toBe(false);
  expect(isPendingVerificationError({ response: { status: 401, data: { error: { message: 'chưa được kích hoạt' } } } })).toBe(false);
});
