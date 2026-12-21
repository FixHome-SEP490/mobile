import React from 'react';
import { act, create } from 'react-test-renderer';
import { AppState } from 'react-native';
import { SUPPORT_CASE_LIVE_DEBOUNCE_MS, useSupportCaseLive } from './useSupportCaseLive';
import type { ChatSocketHandlers } from '../../../services/chat-socket.service';

const mockHandlers: ChatSocketHandlers[] = [];
const mockUnsubscribe = jest.fn();
jest.mock('../../../services/chat-socket.service', () => ({
  chatSocketService: {
    connect: jest.fn(async () => undefined),
    subscribe: jest.fn((h: ChatSocketHandlers) => { mockHandlers.push(h); return mockUnsubscribe; }),
  },
}));
let appListener: ((s: string) => void) | null = null;

function Probe({ caseId, reload }: { caseId: string | null; reload: () => void }) { useSupportCaseLive(caseId, reload); return null; }

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockHandlers.length = 0;
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => { appListener = fn; return { remove: jest.fn() }; }) as never);
});
afterEach(() => jest.useRealTimers());

const last = () => mockHandlers[mockHandlers.length - 1];

it('reads this case once per burst, ignores other cases', () => {
  const reload = jest.fn();
  act(() => { create(<Probe caseId="case-1" reload={reload} />); });
  act(() => {
    last().onSupportCaseUpdated?.({ caseId: 'case-2', version: 1 });
    last().onSupportCaseUpdated?.({ caseId: 'case-1', version: 1 });
    last().onSupportCaseUpdated?.({ caseId: 'case-1', version: 2 });
  });
  expect(reload).not.toHaveBeenCalled();
  act(() => { jest.advanceTimersByTime(SUPPORT_CASE_LIVE_DEBOUNCE_MS); });
  expect(reload).toHaveBeenCalledTimes(1);
});

it('reads again on reconnect and when the app comes back to the foreground', () => {
  const reload = jest.fn();
  act(() => { create(<Probe caseId="case-1" reload={reload} />); });
  act(() => { last().onReconnected?.(); jest.advanceTimersByTime(SUPPORT_CASE_LIVE_DEBOUNCE_MS); });
  act(() => { appListener?.('background'); appListener?.('active'); jest.advanceTimersByTime(SUPPORT_CASE_LIVE_DEBOUNCE_MS); });
  expect(reload).toHaveBeenCalledTimes(2);
});

it('drops a pending read when the case changes or the screen leaves', () => {
  const reload = jest.fn();
  let r!: ReturnType<typeof create>;
  act(() => { r = create(<Probe caseId="case-1" reload={reload} />); });
  act(() => { last().onSupportCaseUpdated?.({ caseId: 'case-1', version: 1 }); });
  act(() => { r.update(<Probe caseId="case-9" reload={reload} />); });
  expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  act(() => { jest.advanceTimersByTime(SUPPORT_CASE_LIVE_DEBOUNCE_MS); });
  expect(reload).not.toHaveBeenCalled();
  act(() => { r.unmount(); });
  expect(mockUnsubscribe).toHaveBeenCalledTimes(2);
});

it('does nothing without a case id', () => {
  act(() => { create(<Probe caseId={null} reload={jest.fn()} />); });
  expect(mockHandlers).toHaveLength(0);
});
