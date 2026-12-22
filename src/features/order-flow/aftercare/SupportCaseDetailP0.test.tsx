import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { SupportCaseDetailScreen } from './SupportCaseScreens';

// V5 P0: the detail screen keeps the progress panel mounted for every copy of the same case (fresh or kept while a reload
// runs or after it failed), marked not current, so an action in flight keeps its phase and command.
const mockPanel = jest.fn((_: Record<string, unknown>) => null);
jest.mock('./SupportCaseProgressPanel', () => ({ __esModule: true, default: (p: Record<string, unknown>) => mockPanel(p) }));
jest.mock('./SupportChatButton', () => ({ __esModule: true, default: () => null }));
jest.mock('./useSupportCaseLive', () => ({ useSupportCaseLive: jest.fn() }));
jest.mock('../../../store/auth.store', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { role: 'customer' } }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }), useRoute: () => ({ params: { caseId: 'case-1' } }) }));
jest.mock('../shared/TaskScreenShell', () => {
  const R = jest.requireActual('react');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  return { TaskScreenShell: Pass, Section: Pass, ReadOnlyNotice: () => null, DetailRow: () => null };
});
const item = { id: 'case-1', status: 'in_review', caseType: 'other', reason: 'r', description: null, respondBy: null, resolutionReason: null, resolvedAt: null };
let mockState: any = { phase: 'idle', detail: { status: 'ready', data: item } };
const mockController = { loadDetail: jest.fn(async () => undefined), invalidatePresentation: jest.fn(), getState: () => mockState };
jest.mock('./useOrderSupport', () => ({ useOrderSupport: () => ({ controller: mockController, state: mockState, allowedTypes: ['other'] }) }));

const last = () => mockPanel.mock.calls[mockPanel.mock.calls.length - 1][0];

it('keeps the panel for a kept copy (loading, then error) with current=false; a fresh copy makes it current again', async () => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseDetailScreen />); });
  expect(last()).toMatchObject({ item, current: true });
  mockState = { phase: 'idle', detail: { status: 'loading' } };
  await act(async () => { r.update(<SupportCaseDetailScreen />); });
  expect(last()).toMatchObject({ item, current: false });
  mockState = { phase: 'idle', detail: { status: 'error' } };
  await act(async () => { r.update(<SupportCaseDetailScreen />); });
  expect(last()).toMatchObject({ item, current: false });
  // The panel's reload tells whether a fresh copy of this case arrived.
  await expect((last().reload as () => Promise<boolean>)()).resolves.toBe(false);
  const next = { ...item };
  mockState = { phase: 'idle', detail: { status: 'ready', data: next } };
  await expect((last().reload as () => Promise<boolean>)()).resolves.toBe(true);
  await act(async () => { r.update(<SupportCaseDetailScreen />); });
  expect(last()).toMatchObject({ item: next, current: true });
  act(() => r.unmount());
});
