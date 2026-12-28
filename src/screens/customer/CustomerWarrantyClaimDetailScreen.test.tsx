import React from 'react';
import { ActivityIndicator, StyleSheet, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const CLAIM_ID = 'claim-111';
const ORDER_ID = 'order-222';
const mockGetWarrantyClaim = jest.fn();
const mockGetOrderWarranties = jest.fn();
const mockGetWarrantyClaimTracking = jest.fn();
const mockRespondWarrantyClaim = jest.fn();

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

jest.mock('../../components/WarrantySlotSheet', () => ({
  __esModule: true,
  default: () => null,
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
    rescheduleWarrantyClaim: jest.fn(),
    respondWarrantyClaim: (...args: unknown[]) => mockRespondWarrantyClaim(...args),
  },
}));

type ScreenName = 'step' | 'detail';
function renderScreen(name: ScreenName = 'step') {
  const mod = jest.requireActual('./CustomerWarrantyClaimDetailScreen') as Record<string, React.ComponentType> & { default: React.ComponentType };
  const screen = { step: mod.default, detail: mod.CustomerWarrantyDetailScreen }[name];
  return React.createElement(screen);
}
/** The claim is read per screen; mount the screen and let the read settle. */
async function mount(name: ScreenName): Promise<ReactTestRenderer> {
  let t!: ReactTestRenderer;
  await act(async () => { t = create(renderScreen(name)); });
  await act(async () => {});
  return t;
}

describe('CustomerWarrantyClaimDetailScreen UI polish', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetOrderWarranties.mockResolvedValue([
      { id: 'cov-1', itemType: 'PART', itemName: 'Tụ điện', warrantyDaysSnapshot: 90, expiresAt: '2026-12-30T00:00:00.000Z', status: 'ACTIVE' },
    ]);
    mockGetWarrantyClaimTracking.mockResolvedValue({ technicianLocation: null, destination: null });
  });

  it('shows CustomerSkeleton during initial load instead of plain ActivityIndicator', async () => {
    mockGetWarrantyClaim.mockReturnValue(new Promise(() => undefined));
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(renderScreen()); });
    try {
      expect(tree.root.findByProps({ testID: 'skeleton-orderDetail-4' })).toBeTruthy();
      expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(0);
    } finally {
      act(() => tree.unmount());
    }
  });

  it('renders inspection & decision cards on neutral white surface and keeps timeline collapsed until tapped', async () => {
    mockGetWarrantyClaim.mockResolvedValue({
      id: CLAIM_ID,
      serviceOrderId: ORDER_ID,
      warrantyCoverageId: 'cov-1',
      status: 'awaiting_customer',
      description: 'Điều hòa vẫn chảy nước sau khi sửa.',
      evidenceRefs: null,
      submittedAfterExpiry: false,
      customerResponse: null,
      awaitingPrompt: 'completion',
      resolutionNotes: null,
      submittedAt: '2026-11-30T01:00:00.000Z',
      resolvedAt: null,
      order: { id: ORDER_ID, code: 'FH-1234', status: 'COMPLETED', addressSummary: 'Q1, HCM' },
      technician: { id: 'tech-1', fullName: 'Nguyễn Văn A' },
      inspection: {
        result: 'covered_workmanship',
        findings: 'Ống thoát bị nghẹt nhẹ',
        reServiceNotes: 'Đã thông ống thoát',
        evidenceRefs: [],
        reServiceEvidenceRefs: [],
      },
      proof: {
        enRouteAt: '2026-11-30T02:00:00.000Z',
        arrivedAt: '2026-11-30T02:20:00.000Z',
        distanceMeters: 15,
        faceVerified: true,
        beforePhotos: [],
        afterPhotos: [],
      },
    });

    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(renderScreen()); });
    await act(async () => {});

    const detailTree = await mount('detail');
    try {
      // The step shows the result and the question; the answer buttons are in the fixed footer.
      expect(tree.root.findByProps({ testID: 'warranty-respond-agree' })).toBeTruthy();
      expect(tree.root.findByProps({ testID: 'warranty-respond-dispute' })).toBeTruthy();
      expect(tree.root.findAllByProps({ testID: 'warranty-timeline' })).toHaveLength(0);
      const inspectionCard = tree.root.findByProps({ testID: 'claim-inspection' });
      const respondCard = tree.root.findByProps({ testID: 'warranty-respond' });
      expect(StyleSheet.flatten(inspectionCard.props.style).backgroundColor).toBe('#FFFFFF');
      expect(StyleSheet.flatten(respondCard.props.style).backgroundColor).toBe('#FFFFFF');

      // The detail screen no longer carries a timeline; the step screen owns progress.
      expect(detailTree.root.findAllByProps({ testID: 'warranty-timeline' })).toHaveLength(0);
    } finally {
      act(() => { tree.unmount(); detailTree.unmount(); });
    }
  });

  it('shows completion timestamp, after-expiry pill, and opens fullscreen viewer when tapping a photo', async () => {
    mockGetWarrantyClaim.mockResolvedValue({
      id: CLAIM_ID,
      serviceOrderId: ORDER_ID,
      warrantyCoverageId: null,
      coveredCoverageIds: ['cov-1'],
      status: 'resolved',
      description: 'Điều hòa chảy nước.',
      evidenceRefs: ['https://example.com/claim.jpg'],
      submittedAfterExpiry: true,
      customerResponse: 'agreed',
      awaitingPrompt: null,
      resolutionNotes: null,
      submittedAt: '2026-12-07T13:03:00.000Z',
      resolvedAt: '2026-12-07T14:30:00.000Z',
      order: { id: ORDER_ID, code: 'FH-9999', serviceName: 'Sửa điều hòa' },
      technician: { id: 'tech-1', fullName: 'Ngo Viet Hoang' },
      inspection: {
        result: 'covered_part',
        reasonCode: null,
        findings: 'Lỗi linh kiện đã thay',
        evidenceRefs: [],
        reServiceNotes: 'Đã thay mới linh kiện.',
        reServiceEvidenceRefs: [],
        completedAt: '2026-12-07T14:20:00.000Z',
      },
      outcomeCode: 'fixed',
      proof: null,
    });

    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(renderScreen('detail')); });
    await act(async () => {});

    try {
      const allText = tree.root.findAllByType(Text).map((t) =>
        Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? ''),
      );
      expect(allText.some((s) => s.includes('Hoàn tất lúc'))).toBe(true);
      expect(allText.some((s) => s.includes('Sau hạn bảo hành'))).toBe(true);
      expect(tree.root.findByProps({ testID: 'warranty-order-link' })).toBeTruthy();

      {
        const photoBtn = tree.root.findByProps({ accessibilityLabel: 'Phóng to ảnh đính kèm 1' });
        await act(async () => { photoBtn.props.onPress(); });
        const closeBtn = tree.root.findByProps({ testID: 'warranty-photo-viewer-close' });
        expect(closeBtn).toBeTruthy();
        await act(async () => { closeBtn.props.onPress(); });
      }
    } finally {
      act(() => tree.unmount());
    }
  });

  it('groups order warranty lines once under Công sửa and Linh kiện instead of repeating kind chips on each row', async () => {
    mockGetOrderWarranties.mockResolvedValue([
      { id: 'cov-labor', itemType: 'labor', itemDescription: 'Việc 1', warrantyDaysSnapshot: 30, expiresAt: '2027-01-06T00:00:00.000Z', status: 'ACTIVE' },
      { id: 'cov-part-1', itemType: 'parts_equipment', itemDescription: 'Bạc đạn quạt trần', warrantyDaysSnapshot: 90, expiresAt: '2027-03-07T00:00:00.000Z', status: 'ACTIVE' },
      { id: 'cov-part-2', itemType: 'parts_equipment', itemDescription: 'Bạc thau quạt đứng', warrantyDaysSnapshot: 90, expiresAt: '2027-03-07T00:00:00.000Z', status: 'ACTIVE' },
    ]);
    mockGetWarrantyClaim.mockResolvedValue({
      id: CLAIM_ID,
      serviceOrderId: ORDER_ID,
      warrantyCoverageId: null,
      coveredCoverageIds: ['cov-part-1'],
      status: 'resolved',
      description: 'Quạt vẫn kêu.',
      evidenceRefs: null,
      submittedAfterExpiry: false,
      customerResponse: 'agreed',
      awaitingPrompt: null,
      resolutionNotes: null,
      submittedAt: '2026-12-07T13:03:00.000Z',
      resolvedAt: '2026-12-07T14:30:00.000Z',
      order: { id: ORDER_ID, code: 'FH-9999', serviceName: 'Sửa quạt' },
      technician: null,
      inspection: null,
      outcomeCode: 'fixed',
      proof: null,
    });

    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(renderScreen('detail')); });
    await act(async () => {});

    try {
      const orderLinesCard = tree.root.findByProps({ testID: 'claim-order-lines' });
      const cardTexts = orderLinesCard.findAllByType(Text).map((t) =>
        Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? ''),
      );
      expect(cardTexts.filter((s) => s === 'Công sửa')).toHaveLength(1);
      expect(cardTexts.filter((s) => s === 'Linh kiện')).toHaveLength(1);
      expect(cardTexts.some((s) => s.includes('Bị lỗi'))).toBe(true);
    } finally {
      act(() => tree.unmount());
    }
  });

  it('shows partChecks inside inspection card and supports part_defect label', async () => {
    mockGetWarrantyClaim.mockResolvedValue({
      id: CLAIM_ID,
      serviceOrderId: ORDER_ID,
      warrantyCoverageId: null,
      coveredCoverageIds: [],
      status: 'rejected',
      description: 'Điều hòa báo lỗi lại.',
      evidenceRefs: null,
      submittedAfterExpiry: false,
      customerResponse: null,
      awaitingPrompt: null,
      resolutionNotes: null,
      submittedAt: '2026-12-07T13:03:00.000Z',
      resolvedAt: '2026-12-07T14:30:00.000Z',
      order: { id: ORDER_ID, code: 'FH-9999', serviceName: 'Sửa điều hòa' },
      technician: { id: 'tech-1', fullName: 'Nguyễn Văn A' },
      originalPartRecords: [{ id: 'pd-1', name: 'Tụ đề 35uF' }],
      inspection: {
        result: 'not_covered',
        reasonCode: 'part_defect',
        findings: 'Linh kiện lỗi do nhà sản xuất',
        evidenceRefs: [],
        reServiceNotes: null,
        reServiceEvidenceRefs: [],
        completedAt: null,
      },
      partChecks: [
        {
          declarationId: 'pd-1',
          sealStatus: 'intact',
          observedSerial: 'SN-123',
          serialMatches: true,
          photoRef: 'https://example.com/seal.jpg',
        },
      ],
      outcomeCode: 'rejected',
      proof: null,
    });

    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(renderScreen('step')); });
    await act(async () => {});
    // The step only gives the verdict and a way to the details.
    expect(tree.root.findAllByProps({ testID: 'claim-part-checks' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: 'claim-inspection-details-link' }).length).toBeGreaterThan(0);
    act(() => tree.unmount());
    await act(async () => { tree = create(renderScreen('detail')); });
    await act(async () => {});

    try {
      const allText = tree.root.findAllByType(Text).map((t) =>
        Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? ''),
      );
      expect(allText.some((s) => s.includes('Linh kiện lỗi do nhà sản xuất'))).toBe(true);
      const checksBlock = tree.root.findByProps({ testID: 'claim-part-checks' });
      expect(checksBlock).toBeTruthy();
      expect(allText.some((s) => s.includes('Tem còn nguyên'))).toBe(true);
      expect(allText.some((s) => s.includes('Serial khớp'))).toBe(false);
    } finally {
      act(() => tree.unmount());
    }
  });

  it('does not show the booked visit of a claim the customer cancelled, but keeps it for an open claim', async () => {
    const base = {
      id: CLAIM_ID, serviceOrderId: ORDER_ID, warrantyCoverageId: null, coveredCoverageIds: [], description: 'Điều hòa báo lỗi lại.',
      evidenceRefs: null, submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null,
      submittedAt: '2026-12-07T13:03:00.000Z', order: { id: ORDER_ID, code: 'FH-9999', serviceName: 'Sửa điều hòa' },
      technician: { id: 'tech-1', fullName: 'Nguyễn Văn A' }, preferredDate: '2026-12-28', preferredSlot: 'morning',
      inspection: null, partChecks: [], proof: null,
    };
    mockGetWarrantyClaim.mockResolvedValue({ ...base, status: 'rejected', resolutionNotes: 'Khách hàng đã hủy yêu cầu.', resolvedAt: '2026-12-07T14:30:00.000Z', outcomeCode: 'rejected' });
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(renderScreen('step')); });
    await act(async () => {});
    expect(tree.root.findAllByProps({ testID: 'warranty-schedule' })).toHaveLength(0);
    act(() => tree.unmount());

    mockGetWarrantyClaim.mockResolvedValue({ ...base, status: 'accepted', resolutionNotes: null, resolvedAt: null, outcomeCode: null });
    await act(async () => { tree = create(renderScreen('step')); });
    await act(async () => {});
    try {
      expect(tree.root.findAllByProps({ testID: 'warranty-schedule' }).length).toBeGreaterThan(0);
    } finally {
      act(() => tree.unmount());
    }
  });
});
