import { appEntryRoute, appNavigatorKey } from './app-entry';
test('first install enters role choice, returning guest enters Home, sessions enter their role', () => {
  expect(appEntryRoute(false, null, false, 0)).toBe('CustomerRoleChoice');
  expect(appEntryRoute(false, null, true, 0)).toBe('CustomerGuestHome');
  expect(appEntryRoute(false, null, false, 2)).toBe('CustomerGuestHome');
  expect(appEntryRoute(true, 'customer', false, 1)).toBe('CustomerMain');
  expect(appEntryRoute(true, 'technician', false, 1)).toBe('TechnicianOnboarding');
  expect(appEntryRoute(true, 'technician', true, 2)).toBe('TechnicianOnboarding');
  expect(appEntryRoute(true, 'technician', false, 1, true)).toBe('TechnicianMain');
});

test('the root stack key ignores the session generation, so sign-out does not rebuild the tree mid-way (27/12)', () => {
  expect(appNavigatorKey(true, 'customer', 'u1', false)).toBe('customer:u1:false');
  expect(appNavigatorKey(true, 'technician', 't1', true)).toBe('technician:t1:true');
  expect(appNavigatorKey(true, 'technician', 't1', false)).not.toBe(appNavigatorKey(true, 'technician', 't1', true));
  expect(appNavigatorKey(true, 'customer', 'u1', false)).not.toBe(appNavigatorKey(true, 'customer', 'u2', false));
  expect(appNavigatorKey(false, null, null, false)).toBe('guest');
  // A Service Manager/Admin session never gets a signed-in tree.
  expect(appNavigatorKey(true, 'service_manager', 'sm', false)).toBe('guest');
  expect(appNavigatorKey(true, 'admin', 'ad', false)).toBe('guest');
});
