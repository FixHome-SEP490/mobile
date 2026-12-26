import { isMobileRole, isNonMobileAccountError, NonMobileAccountError, NON_MOBILE_ACCOUNT_MESSAGE } from './mobile-role';

test('only customer and technician use the mobile app, whatever the casing', () => {
  expect(isMobileRole('customer')).toBe(true);
  expect(isMobileRole('TECHNICIAN')).toBe(true);
  expect(isMobileRole('service_manager')).toBe(false);
  expect(isMobileRole('admin')).toBe(false);
  expect(isMobileRole(undefined)).toBe(false);
  expect(isMobileRole('')).toBe(false);
});

test('the refusal error carries the Vietnamese reason only', () => {
  const error = new NonMobileAccountError();
  expect(error.message).toBe(NON_MOBILE_ACCOUNT_MESSAGE);
  expect(isNonMobileAccountError(error)).toBe(true);
  expect(isNonMobileAccountError(new Error('x'))).toBe(false);
  expect(isNonMobileAccountError(null)).toBe(false);
});
