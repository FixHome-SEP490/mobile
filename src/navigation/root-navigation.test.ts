import { flushAuthHandoff, goToOrderList, handoffAuthenticatedRoute } from './root-navigation';
import { requestSupportAfterSignIn, takeSupportReturn } from './support-return';
const mockReset = jest.fn();
let mockRouteNames = ['Auth'];
let mockSession = { isAuthenticated: true, user: { id: 'fixture-customer', role: 'customer' }, sessionGeneration: 1 };
jest.mock('@react-navigation/native', () => ({ createNavigationContainerRef: () => ({ isReady: () => true, getRootState: () => ({ routeNames: mockRouteNames }), resetRoot: (...args: unknown[]) => mockReset(...args) }) }));
jest.mock('../store/auth.store', () => ({ useAuthStore: { getState: () => mockSession } }));
beforeEach(() => { mockReset.mockClear(); mockRouteNames = ['Auth']; mockSession = { isAuthenticated: true, user: { id: 'fixture-customer', role: 'customer' }, sessionGeneration: 1 }; flushAuthHandoff(); });
test('waits for authenticated route registration before handoff and consumes it once', () => {
  handoffAuthenticatedRoute('CustomerMain'); expect(mockReset).not.toHaveBeenCalled();
  mockRouteNames = ['CustomerMain']; flushAuthHandoff(); flushAuthHandoff();
  expect(mockReset).toHaveBeenCalledTimes(1); expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'CustomerMain' }] });
});
test('drops pending handoff if user logs out or session changes', () => {
  handoffAuthenticatedRoute('CustomerMain'); mockSession.sessionGeneration++; mockRouteNames = ['CustomerMain']; flushAuthHandoff(); expect(mockReset).not.toHaveBeenCalled();
});
test('rejects cross-role target', () => {
  mockRouteNames = ['TechnicianMain']; handoffAuthenticatedRoute('TechnicianMain'); flushAuthHandoff(); expect(mockReset).not.toHaveBeenCalled();
});
test('technician OTP retains onboarding destination on the new role stack', () => {
  mockSession.user = { id: 'fixture-tech', role: 'technician' }; handoffAuthenticatedRoute('TechnicianOnboarding');
  mockRouteNames = ['TechnicianMain', 'TechnicianOnboarding']; flushAuthHandoff(); expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'TechnicianOnboarding' }] });
});
test('opens the support form above the customer home once after a guest asked for it', () => {
  requestSupportAfterSignIn(); handoffAuthenticatedRoute('CustomerMain'); expect(mockReset).not.toHaveBeenCalled();
  mockRouteNames = ['CustomerMain', 'SupportGeneralCreate']; flushAuthHandoff();
  expect(mockReset).toHaveBeenLastCalledWith({ index: 1, routes: [{ name: 'CustomerMain' }, { name: 'SupportGeneralCreate' }] });
  handoffAuthenticatedRoute('CustomerMain');
  expect(mockReset).toHaveBeenLastCalledWith({ index: 0, routes: [{ name: 'CustomerMain' }] });
});
test('forgets the support request when a technician signs in or the session ends first', () => {
  mockRouteNames = ['CustomerMain', 'TechnicianMain', 'TechnicianOnboarding', 'SupportGeneralCreate'];
  requestSupportAfterSignIn(); mockSession.user = { id: 'fixture-tech', role: 'technician' }; handoffAuthenticatedRoute('TechnicianOnboarding');
  expect(mockReset).toHaveBeenLastCalledWith({ index: 0, routes: [{ name: 'TechnicianOnboarding' }] });
  expect(takeSupportReturn()).toBe(false);
  mockRouteNames = ['Auth']; mockSession.user = { id: 'fixture-customer', role: 'customer' };
  requestSupportAfterSignIn(); handoffAuthenticatedRoute('CustomerMain'); mockSession.sessionGeneration++; flushAuthHandoff();
  expect(takeSupportReturn()).toBe(false);
});
test('night 27/12: "Về đơn của tôi" lands on the order list tab of each role, not the home tab', () => {
  goToOrderList();
  expect(mockReset).toHaveBeenLastCalledWith({ index: 0, routes: [{ name: 'CustomerMain', params: { screen: 'Bookings' } }] });
  mockSession = { ...mockSession, user: { id: 'fixture-tech', role: 'technician' }, technicianWorkspaceApproved: true } as typeof mockSession;
  goToOrderList();
  expect(mockReset).toHaveBeenLastCalledWith({ index: 0, routes: [{ name: 'TechnicianMain', params: { screen: 'Jobs' } }] });
  mockSession = { ...mockSession, technicianWorkspaceApproved: false } as typeof mockSession;
  goToOrderList();
  expect(mockReset).toHaveBeenLastCalledWith({ index: 0, routes: [{ name: 'TechnicianOnboarding' }] });
});
