import { clearSupportReturn, dropStaleSupportReturn, requestSupportAfterSignIn, takeSupportReturn } from './support-return';

const GUEST = { authenticated: false, role: null };
beforeEach(() => clearSupportReturn());

test('is kept on the sign-in screens and taken exactly once', () => {
  requestSupportAfterSignIn();
  dropStaleSupportReturn(GUEST, 'Auth');
  dropStaleSupportReturn({ authenticated: true, role: 'customer' }, 'CustomerMain');
  expect(takeSupportReturn()).toBe(true);
  expect(takeSupportReturn()).toBe(false);
});

test.each([
  ['a guest going back from sign-in', GUEST, 'CustomerGuestHome'],
  ['a technician signing in', { authenticated: true, role: 'technician' }, 'TechnicianMain'],
])('is dropped by %s', (_case, session, route) => {
  requestSupportAfterSignIn();
  dropStaleSupportReturn(session, route);
  expect(takeSupportReturn()).toBe(false);
});

test('waits while the navigator has no state yet', () => {
  requestSupportAfterSignIn();
  dropStaleSupportReturn(GUEST, undefined);
  expect(takeSupportReturn()).toBe(true);
});
