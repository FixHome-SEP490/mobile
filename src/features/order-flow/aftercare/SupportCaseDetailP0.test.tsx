import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { SupportCaseDetailScreen } from './SupportCaseScreens';

// V5 P0: the detail screen keeps the progress panel mounted for every copy of the same case (fresh or kept while a reload
// runs or after it failed), marked not current, so an action in flight keeps its phase and command.
const mockPanel = jest.fn((_: Record<string, unknown>) => null);
jest.mock('./SupportCaseProgressPanel', () => ({ __esModule: true, default: (p: Record<string, unknown>) => mockPanel(p) }));
jest.mock('./SupportChatButton', () => ({ __esModule: true, default: () => null }));
const mockDraftCard = jest.fn((_: Record<string, unknown>) => null);
jest.mock('../../support/AssistedDraftCard', () => ({ __esModule: true, default: (p: Record<string, unknown>) => mockDraftCard(p) }));
jest.mock('./useSupportCaseLive', () => ({ useSupportCaseLive: jest.fn() }));
jest.mock('../../../store/auth.store', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { role: 'customer' } }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }), useRoute: () => ({ params: { caseId: 'case-1' } }) }));
jest.mock('../shared/TaskScreenShell', () => {
  const R = jest.requireActual('react');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  const { Text } = jest.requireActual('react-native');
  return { TaskScreenShell: Pass, Section: Pass, ReadOnlyNotice: ({ children }: { children?: React.ReactNode }) => R.createElement(Text, { testID: 'notice' }, children), DetailRow: () => null };
});
jest.mock('./support-controller', () => ({ SUPPORT_ACCESS_DENIED_MESSAGE: 'Bạn không còn quyền xem nội dung hỗ trợ này.' }));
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

it('V6 MOB-01: an official denial drops the kept copy, the panel and the chat entry, and does not read again on its own', async () => {
  mockPanel.mockClear();
  mockState = { phase: 'idle', message: null, detail: { status: 'ready', data: item } };
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseDetailScreen />); });
  expect(mockPanel).toHaveBeenCalled();
  mockController.loadDetail.mockClear();
  mockPanel.mockClear();
  // What the controller publishes after a 403/404 (purge).
  mockState = { phase: 'denied', message: 'Bạn không còn quyền xem nội dung hỗ trợ này.', detail: { status: 'unloaded' } };
  await act(async () => { r.update(<SupportCaseDetailScreen />); });
  expect(mockPanel).not.toHaveBeenCalled();
  expect(r.root.findAllByProps({ testID: 'support-detail-denied-list' }).length).toBeGreaterThan(0);
  expect(mockController.loadDetail).not.toHaveBeenCalled();
  act(() => r.unmount());
});

it('an order case shows the draft card, read again with each fresh copy of the case', async () => {
  mockDraftCard.mockClear();
  mockState = { phase: 'idle', detail: { status: 'ready', data: item } };
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseDetailScreen />); });
  const tick = () => mockDraftCard.mock.calls[mockDraftCard.mock.calls.length - 1][0];
  expect(tick()).toMatchObject({ caseId: 'case-1' });
  const first = Number(tick().refreshKey);
  mockState = { phase: 'idle', detail: { status: 'ready', data: { ...item } } };
  await act(async () => { r.update(<SupportCaseDetailScreen />); });
  expect(Number(tick().refreshKey)).toBe(first + 1);
  act(() => r.unmount());
});
