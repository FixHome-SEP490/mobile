import { onSessionEnd, runSessionEndTasks, sessionEnded } from './session-cleanup';
import { useAuthStore } from '../store/auth.store';
import { UserRole, type UserInfo } from '../types';

const user: UserInfo = { id: 'u1', email: 'u1@fixhome.test', fullName: 'U1', role: UserRole.CUSTOMER };
const other: UserInfo = { ...user, id: 'u2' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => useAuthStore.setState({ token: null, user: null, isAuthenticated: false, sessionGeneration: 0 }));

test('sessionEnded: sign-out and account switch end a session; sign-in and token renewal do not', () => {
  expect(sessionEnded({ isAuthenticated: true, user }, { isAuthenticated: false, user: null })).toBe(true);
  expect(sessionEnded({ isAuthenticated: true, user }, { isAuthenticated: true, user: other })).toBe(true);
  expect(sessionEnded({ isAuthenticated: false, user: null }, { isAuthenticated: true, user })).toBe(false);
  expect(sessionEnded({ isAuthenticated: true, user }, { isAuthenticated: true, user })).toBe(false);
});

test('registered tasks run on sign-out, not on sign-in, and a failing task does not stop the others', async () => {
  const task = jest.fn();
  const stopBroken = onSessionEnd(() => { throw new Error('broken'); });
  const stop = onSessionEnd(task);
  useAuthStore.getState().setAuth('t', user);
  await flush();
  expect(task).not.toHaveBeenCalled();
  useAuthStore.getState().logout();
  await flush();
  expect(task).toHaveBeenCalledTimes(1);
  stop(); stopBroken();
  await runSessionEndTasks();
  expect(task).toHaveBeenCalledTimes(1);
});
