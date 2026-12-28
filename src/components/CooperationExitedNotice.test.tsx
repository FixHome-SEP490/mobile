import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import CooperationExitedNotice from './CooperationExitedNotice';

const mockGetMine = jest.fn();
let mockFocus: () => void = () => undefined;
jest.mock('../api/technician-cooperation.api', () => ({ technicianCooperationApi: { getMine: () => mockGetMine() } }));
jest.mock('@react-navigation/native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  return { useFocusEffect: (effect: () => void | (() => void)) => { mockFocus = effect; ReactModule.useEffect(effect, [effect]); } };
});

const onOpen = jest.fn();
async function mount(): Promise<ReactTestRenderer> {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<CooperationExitedNotice onOpen={onOpen} />); });
  return tree;
}
beforeEach(() => jest.clearAllMocks());

it('tells a technician who stopped cooperating and opens what is left to do', async () => {
  mockGetMine.mockResolvedValue({ state: 'EXITED' });
  const tree = await mount();
  expect(tree.root.findAllByType(Text)[0].props.children).toBe('Bạn đã dừng hợp tác: không nhận đơn mới, việc đã nhận vẫn làm tiếp.');
  act(() => tree.root.findAll((n) => n.props.testID === 'jobs-cooperation-open' && typeof n.props.onPress === 'function')[0].props.onPress());
  expect(onOpen).toHaveBeenCalledTimes(1);
  // A later read that fails keeps what was last known; coming back to work takes the line away.
  mockGetMine.mockRejectedValue(new Error('offline'));
  await act(async () => { mockFocus(); });
  expect(tree.toJSON()).not.toBeNull();
  mockGetMine.mockResolvedValue({ state: 'ACTIVE' });
  await act(async () => { mockFocus(); });
  expect(tree.toJSON()).toBeNull();
  act(() => tree.unmount());
});

it.each([['still working', () => Promise.resolve({ state: 'ACTIVE' })], ['a failed read', () => Promise.reject(new Error('offline'))]])('says nothing for %s', async (_name, read) => {
  mockGetMine.mockImplementation(read);
  const tree = await mount();
  expect(tree.toJSON()).toBeNull();
  act(() => tree.unmount());
});
