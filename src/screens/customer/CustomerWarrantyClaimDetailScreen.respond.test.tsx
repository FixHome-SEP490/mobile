import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const CLAIM_ID = 'claim-111';
const ORDER_ID = 'order-222';
const mockGetWarrantyClaim = jest.fn();
const mockGetOrderWarranties = jest.fn();
const mockGetWarrantyClaimTracking = jest.fn();
const mockRespondWarrantyClaim = jest.fn();
const mockCancelWarrantyClaim = jest.fn();
const mockReschedule = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: { claimId: CLAIM_ID } }),
}));

jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});

jest.mock('lucide-react-native', () => {
  const Icon = () => null;
  return {
    CalendarClock: Icon,
    LifeBuoy: Icon,
    Camera: Icon,
    Check: Icon,
    CheckCircle2: Icon,
    ChevronDown: Icon,
    ChevronRight: Icon,
    Package: Icon,
    ChevronUp: Icon,
    Clock: Icon,
    ExternalLink: Icon,
    RefreshCw: Icon,
    ShieldCheck: Icon,
    User: Icon,
    AlertCircle: Icon,
    Info: Icon,
    Wrench: Icon,
    X: Icon,
    XCircle: Icon,
    ZoomIn: Icon,
  };
});

jest.mock('../../components/BackButton', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('../../components/PillText', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return {
    __esModule: true,
    default: ({ children, style }: { children: React.ReactNode; style?: unknown }) =>
      ReactModule.createElement(Native.Text, { style }, children),
  };
});

const mockSheet: { props: Record<string, any> | null } = { props: null };
jest.mock('../../components/WarrantySlotSheet', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => { mockSheet.props = props; return null; },
}));

jest.mock('../../components/customer/CustomerSkeleton', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return {
    __esModule: true,
    default: ({ variant, rows }: { variant: string; rows?: number }) =>
      ReactModule.createElement(Native.View, { testID: `skeleton-${variant}-${rows ?? 3}` }),
  };
});

jest.mock('../guest/PublicOrderTrackingMap', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('../../hooks/useLiveRefresh', () => ({
  useLiveRefresh: jest.fn(),
}));

jest.mock('../../api/orders.api', () => ({
  ordersApi: {
    getWarrantyClaim: (...args: unknown[]) => mockGetWarrantyClaim(...args),
    getOrderWarranties: (...args: unknown[]) => mockGetOrderWarranties(...args),
    getWarrantyClaimTracking: (...args: unknown[]) => mockGetWarrantyClaimTracking(...args),
    rescheduleWarrantyClaim: (...args: unknown[]) => mockReschedule(...args),
    cancelWarrantyClaim: (...args: unknown[]) => mockCancelWarrantyClaim(...args),
    respondWarrantyClaim: (...args: unknown[]) => mockRespondWarrantyClaim(...args),
  },
}));
function renderScreen(name: 'step' | 'detail' = 'step') {
  const mod = jest.requireActual('./CustomerWarrantyClaimDetailScreen') as Record<string, React.ComponentType> & { default: React.ComponentType };
  return React.createElement(name === 'step' ? mod.default : mod.CustomerWarrantyDetailScreen);
}
// Asking first is the Alert's job; here the person always presses "Gửi"/"Hủy yêu cầu".
jest.mock('../../utils/confirm-action', () => ({ confirmAction: ({ onConfirm }: { onConfirm: () => void }) => onConfirm() }));

// Night 27/12 (2): a respond or cancel whose answer is lost reads the claim back instead of asking blindly for a resend.
const awaiting = (over: Record<string, unknown> = {}) => ({
  id: CLAIM_ID, serviceOrderId: ORDER_ID, warrantyCoverageId: 'cov-1', status: 'awaiting_customer', description: 'Điều hòa vẫn chảy nước sau khi sửa.',
  evidenceRefs: null, submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: 'completion', resolutionNotes: null,
  submittedAt: '2026-11-30T01:00:00.000Z', resolvedAt: null, order: { id: ORDER_ID, code: 'FH-1234', status: 'COMPLETED', addressSummary: 'Q1, HCM' },
  technician: { id: 'tech-1', fullName: 'Nguyễn Văn A' }, inspection: null, proof: null, ...over,
});
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const texts = (t: ReactTestRenderer) => t.root.findAllByType(Text).map((n) => (Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? '')));
async function mountStep(): Promise<ReactTestRenderer> {
  let t!: ReactTestRenderer;
  await act(async () => { t = create(renderScreen('step')); });
  await flush();
  return t;
}
const agree = (t: ReactTestRenderer) => t.root.findByProps({ testID: 'warranty-respond-agree' });

describe('warranty claim respond / cancel read-back', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetOrderWarranties.mockResolvedValue([]);
    mockGetWarrantyClaimTracking.mockResolvedValue({ technicianLocation: null, destination: null });
  });

  it('happy: agreeing updates the claim and shows no error', async () => {
    mockGetWarrantyClaim.mockResolvedValue(awaiting());
    mockRespondWarrantyClaim.mockResolvedValue(awaiting({ customerResponse: 'agreed', status: 'resolved' }));
    const t = await mountStep();
    await act(async () => { agree(t).props.onPress(); });
    await flush();
    expect(mockRespondWarrantyClaim).toHaveBeenCalledTimes(1);
    expect(t.root.findAllByProps({ testID: 'warranty-respond' })).toHaveLength(0);
    act(() => t.unmount());
  });

  it('two fast taps send one response', async () => {
    mockGetWarrantyClaim.mockResolvedValue(awaiting());
    mockRespondWarrantyClaim.mockReturnValue(new Promise(() => undefined));
    const t = await mountStep();
    const button = agree(t);
    await act(async () => { button.props.onPress(); button.props.onPress(); });
    expect(mockRespondWarrantyClaim).toHaveBeenCalledTimes(1);
    act(() => t.unmount());
  });

  it('lost answer but the response landed: the read-back shows it, no "try again" error', async () => {
    mockGetWarrantyClaim.mockResolvedValueOnce(awaiting()).mockResolvedValue(awaiting({ customerResponse: 'agreed', status: 'resolved' }));
    mockRespondWarrantyClaim.mockRejectedValue(new Error('Network Error'));
    const t = await mountStep();
    await act(async () => { agree(t).props.onPress(); });
    await flush();
    expect(mockGetWarrantyClaim).toHaveBeenCalledTimes(2);
    expect(texts(t).some((s) => s.includes('Chưa gửi được') || s.includes('chưa được gửi'))).toBe(false);
    expect(t.root.findAllByProps({ testID: 'warranty-respond' })).toHaveLength(0);
    act(() => t.unmount());
  });

  it('lost answer and still unanswered on the server: says not sent, the button works again', async () => {
    mockGetWarrantyClaim.mockResolvedValue(awaiting());
    mockRespondWarrantyClaim.mockRejectedValueOnce({ response: { status: 503 } });
    const t = await mountStep();
    await act(async () => { agree(t).props.onPress(); });
    await flush();
    expect(texts(t)).toContain('Phản hồi chưa được gửi. Bạn có thể gửi lại.');
    expect(agree(t).props.disabled).toBeFalsy();
    act(() => t.unmount());
  });

  it('no answer and the read-back fails too: an unclear notice without codes, retry allowed', async () => {
    mockGetWarrantyClaim.mockResolvedValueOnce(awaiting()).mockRejectedValue(new Error('Network Error'));
    mockRespondWarrantyClaim.mockRejectedValueOnce(new Error('timeout'));
    const t = await mountStep();
    await act(async () => { agree(t).props.onPress(); });
    await flush();
    expect(texts(t)).toContain('Chưa xác định được kết quả. Kiểm tra kết nối rồi thử lại.');
    expect(agree(t).props.disabled).toBeFalsy();
    act(() => t.unmount());
  });

  it('a clear refusal shows the server reason', async () => {
    mockGetWarrantyClaim.mockResolvedValue(awaiting());
    mockRespondWarrantyClaim.mockRejectedValueOnce({ response: { status: 409, data: { message: 'Yêu cầu đã thay đổi, hãy tải lại.' } } });
    const t = await mountStep();
    await act(async () => { agree(t).props.onPress(); });
    await flush();
    expect(texts(t)).toContain('Yêu cầu đã thay đổi, hãy tải lại.');
    act(() => t.unmount());
  });

  it('cancel with a lost answer that did land: read-back shows it, no error', async () => {
    const submitted = awaiting({ status: 'submitted', awaitingPrompt: null });
    mockGetWarrantyClaim.mockResolvedValueOnce(submitted).mockResolvedValue({ ...submitted, status: 'rejected' });
    mockCancelWarrantyClaim.mockRejectedValue(new Error('Network Error'));
    const t = await mountStep();
    await act(async () => { t.root.findByProps({ testID: 'warranty-cancel-claim' }).props.onPress(); });
    await flush();
    expect(mockCancelWarrantyClaim).toHaveBeenCalledTimes(1);
    expect(texts(t).some((s) => s.includes('chưa được hủy') || s.includes('Chưa hủy'))).toBe(false);
    act(() => t.unmount());
  });

  it('cancel with no answer and nothing changed: says not cancelled', async () => {
    const submitted = awaiting({ status: 'submitted', awaitingPrompt: null });
    mockGetWarrantyClaim.mockResolvedValue(submitted);
    mockCancelWarrantyClaim.mockRejectedValue({ response: { status: 502 } });
    const t = await mountStep();
    await act(async () => { t.root.findByProps({ testID: 'warranty-cancel-claim' }).props.onPress(); });
    await flush();
    expect(texts(t)).toContain('Yêu cầu chưa được hủy. Bạn có thể thử lại.');
    act(() => t.unmount());
  });

  describe('reschedule', () => {
    const slot = { date: '2027-01-05', slot: 'morning' as const };
    const accepted = awaiting({ status: 'accepted', awaitingPrompt: null, preferredDate: '2027-01-04', preferredSlot: 'afternoon', canReschedule: true });
    it('a lost answer whose new session landed closes the sheet without an error', async () => {
      mockGetWarrantyClaim.mockResolvedValueOnce(accepted).mockResolvedValue({ ...accepted, preferredDate: slot.date, preferredSlot: slot.slot });
      mockReschedule.mockRejectedValue(new Error('Network Error'));
      const t = await mountStep();
      await act(async () => { mockSheet.props!.onPick(slot); });
      await flush();
      expect(mockSheet.props!.error).toBe('');
      expect(mockSheet.props!.visible).toBe(false);
      act(() => t.unmount());
    });
    it('a lost answer with the old session still there says it was not changed', async () => {
      mockGetWarrantyClaim.mockResolvedValue(accepted);
      mockReschedule.mockRejectedValue({ response: { status: 504 } });
      const t = await mountStep();
      await act(async () => { mockSheet.props!.onPick(slot); });
      await flush();
      expect(mockSheet.props!.error).toBe('Lịch hẹn chưa được đổi. Bạn có thể thử lại.');
      expect(mockSheet.props!.busy).toBe(false);
      act(() => t.unmount());
    });
    it('a refused session shows the server reason; a double pick sends once', async () => {
      mockGetWarrantyClaim.mockResolvedValue(accepted);
      let refuse!: () => void;
      mockReschedule.mockImplementationOnce(() => new Promise((_r, rej) => { refuse = () => rej({ response: { status: 409, data: { message: 'Buổi này đã kín lịch.' } } }); }));
      const t = await mountStep();
      await act(async () => { mockSheet.props!.onPick(slot); mockSheet.props!.onPick(slot); });
      expect(mockReschedule).toHaveBeenCalledTimes(1);
      await act(async () => { refuse(); });
      await flush();
      expect(mockSheet.props!.error).toBe('Buổi này đã kín lịch.');
      act(() => t.unmount());
    });
  });
});
