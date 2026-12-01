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
  return { SafeAreaView: Native.View };
});

jest.mock('lucide-react-native', () => {
  const Icon = () => null;
  return {
    CalendarClock: Icon,
    CheckCircle2: Icon,
    ChevronDown: Icon,
    ChevronUp: Icon,
    ExternalLink: Icon,
    RefreshCw: Icon,
    ShieldCheck: Icon,
    User: Icon,
    AlertCircle: Icon,
    Info: Icon,
    Wrench: Icon,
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

function renderScreen() {
  const { default: CustomerWarrantyClaimDetailScreen } = jest.requireActual('./CustomerWarrantyClaimDetailScreen') as {
    default: React.ComponentType;
  };
  return React.createElement(CustomerWarrantyClaimDetailScreen);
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

    try {
      const inspectionCard = tree.root.findByProps({ testID: 'claim-inspection' });
      const respondCard = tree.root.findByProps({ testID: 'warranty-respond' });
      expect(StyleSheet.flatten(inspectionCard.props.style).backgroundColor).toBe('#FFFFFF');
      expect(StyleSheet.flatten(respondCard.props.style).backgroundColor).toBe('#FFFFFF');

      // Timeline starts collapsed (steps hidden until expanded)
      const timelineCard = tree.root.findByProps({ testID: 'warranty-timeline' });
      expect(timelineCard.findAllByType(Text).some(t => String(t.props.children).includes('Đã gửi yêu cầu bảo hành'))).toBe(false);

      const accordionBtn = timelineCard.findByProps({ accessibilityRole: 'button' });
      await act(async () => { accordionBtn.props.onPress(); });
      expect(timelineCard.findAllByType(Text).some(t => String(t.props.children).includes('Đã gửi yêu cầu bảo hành'))).toBe(true);
    } finally {
      act(() => tree.unmount());
    }
  });
});
