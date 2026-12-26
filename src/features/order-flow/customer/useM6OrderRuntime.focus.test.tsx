import React from 'react';
import { AppState } from 'react-native';
import { act, create } from 'react-test-renderer';
import { useM6OrderRuntime } from './useM6OrderRuntime';

let mockFocused = true;
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('../runtime/OrderSessionProvider', () => ({ useOrderSession: () => ({ key: null, coordinator: {}, journal: {}, snapshot: null }) }));

type Runtime = ReturnType<typeof useM6OrderRuntime>['runtime'];
const seen: { runtime: Runtime | null } = { runtime: null };
function Probe({ tick, onRuntime }: { tick: number; onRuntime: (r: Runtime) => void }) {
  void tick;
  onRuntime(useM6OrderRuntime().runtime);
  return null;
}
const keep = (r: Runtime) => { seen.runtime = r; };

it('bug 377: a screen that loses focus and comes back is active again, so its list can reload', async () => {
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  mockFocused = true;
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<Probe tick={0} onRuntime={keep} />); });
  expect(seen.runtime!.isActive()).toBe(true);
  mockFocused = false;
  await act(async () => { r.update(<Probe tick={1} onRuntime={keep} />); });
  expect(seen.runtime!.isActive()).toBe(false);
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  mockFocused = true;
  await act(async () => { r.update(<Probe tick={2} onRuntime={keep} />); });
  expect(seen.runtime!.isActive()).toBe(true);
  await act(async () => r.unmount());
  expect(seen.runtime!.isActive()).toBe(false);
});
