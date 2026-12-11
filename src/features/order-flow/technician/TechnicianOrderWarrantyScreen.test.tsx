import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text } from 'react-native';
import TechnicianOrderWarrantyScreen from './TechnicianOrderWarrantyScreen';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => ({ params: { serviceOrderId: 'order-1' } }),
  useFocusEffect: (cb: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ReactModule = require('react');
    ReactModule.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: Native.View };
});

jest.mock('../../../components/BackButton', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('../../../components/customer/CustomerSkeleton', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return {
    __esModule: true,
    default: ({ variant }: { variant: string }) =>
      ReactModule.createElement(Native.View, { testID: `skeleton-${variant}` }),
  };
});

jest.mock('../../../api/technician-warranty.api', () => ({
  technicianWarrantyApi: { listMine: jest.fn() },
}));

const listMine = technicianWarrantyApi.listMine as unknown as jest.Mock;
const textsOf = (tree: ReturnType<typeof create>) =>
  tree.root.findAllByType(Text).map(t => (Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? '')));

beforeEach(() => {
  listMine.mockReset();
  mockNavigate.mockReset();
});

describe('TechnicianOrderWarrantyScreen', () => {
  it('shows skeleton while loading and retries on error', async () => {
    listMine.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ data: [] });
    let tree!: ReturnType<typeof create>;
    await act(async () => { tree = create(<TechnicianOrderWarrantyScreen />); });

    expect(textsOf(tree).some(t => t.includes('Chưa tải được thông tin bảo hành'))).toBe(true);
    const retry = tree.root.findByProps({ accessibilityLabel: 'Thử lại' });
    await act(async () => { retry.props.onPress(); });
    expect(listMine).toHaveBeenCalledTimes(2);
    await act(async () => { tree.unmount(); });
  });

  it('groups warranty lines into Công sửa and Linh kiện, splits active and history claims, and opens task on tap', async () => {
    listMine.mockResolvedValue({
      data: [
        {
          id: 'claim-open',
          serviceOrderId: 'order-1',
          status: 'accepted',
          submittedAt: '2026-12-08T02:00:00.000Z',
          submittedAfterExpiry: false,
          customerResponse: null,
          description: 'Thiết bị lỗi cũ phát sinh',
          visit: null,
          coverage: null,
          order: {
            id: 'order-1',
            code: 'FH-20261207-E9966172',
            serviceName: 'Sửa điều hòa',
            customerName: 'Khách hàng Demo 10',
            customerPhone: '0998200010',
            addressSummary: 'Đường KTX, HCM',
            warrantyLines: [
              { id: 'l-1', kind: 'labor', name: 'Việc 1', quantity: 1, warrantyDays: 30, expiresAt: '2099-01-06T00:00:00.000Z', status: 'active', eligible: true },
              { id: 'l-2', kind: 'part', name: 'Bạc đạn quạt trần', quantity: 3, warrantyDays: 90, expiresAt: '2099-03-07T00:00:00.000Z', status: 'active', eligible: true },
            ],
          },
        },
        {
          id: 'claim-done',
          serviceOrderId: 'order-1',
          status: 'resolved',
          submittedAt: '2026-12-07T02:00:00.000Z',
          submittedAfterExpiry: false,
          customerResponse: 'agreed',
          description: 'Đã xử lý xong',
          visit: null,
          coverage: null,
          order: {
            id: 'order-1',
            code: 'FH-20261207-E9966172',
            serviceName: 'Sửa điều hòa',
            customerName: 'Khách hàng Demo 10',
            customerPhone: '0998200010',
            addressSummary: 'Đường KTX, HCM',
          },
        },
      ],
    });

    let tree!: ReturnType<typeof create>;
    await act(async () => { tree = create(<TechnicianOrderWarrantyScreen />); });

    const all = textsOf(tree);
    expect(all).toContain('#FH-20261207-E9966172');
    expect(all.filter(t => t === 'Công sửa')).toHaveLength(1);
    expect(all.filter(t => t === 'Linh kiện')).toHaveLength(1);
    expect(all.some(t => t.includes('Bạc đạn quạt trần × 3'))).toBe(true);
    expect(all.some(t => t.includes('BH 90 ngày'))).toBe(true);

    const openClaim = tree.root.findByProps({ testID: 'warranty-claim-claim-open' });
    act(() => { openClaim.props.onPress(); });
    expect(mockNavigate).toHaveBeenCalledWith('TechnicianWarrantyTask', { claimId: 'claim-open' });
    await act(async () => { tree.unmount(); });
  });
});
