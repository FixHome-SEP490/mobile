import React from 'react';
import { Linking } from 'react-native';
import { act, create } from 'react-test-renderer';
import WarehouseAllocationCard from './WarehouseAllocationCard';

describe('WarehouseAllocationCard', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('renders warehouse address, distance, status, and opens Google Maps directions', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    let tree: any;
    act(() => {
      tree = create(
        <WarehouseAllocationCard
          requestId="pr-1"
          allocation={{
            partRequestId: 'pr-1',
            mode: 'warehouse',
            status: 'ready',
            warehouseId: 'wh-1',
            warehouseName: 'Kho Cầu Giấy',
            warehouseAddress: '123 Cầu Giấy, Hà Nội',
            estimatedStraightLineKm: 2.3,
            distanceReference: 'booking_snapshot',
          }}
        />,
      );
    });

    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('Kho Cầu Giấy');
    expect(json).toContain('123 Cầu Giấy, Hà Nội');
    expect(json).toContain('~2.3 km');
    expect(json).toContain('Linh kiện đã sẵn sàng tại kho');

    const btn = tree.root.findByProps({ testID: 'tech-warehouse-directions-pr-1' });
    await act(async () => {
      await btn.props.onPress();
    });
    expect(openSpy).toHaveBeenCalledWith(
      'https://www.google.com/maps/search/?api=1&query=123%20C%E1%BA%A7u%20Gi%E1%BA%A5y%2C%20H%C3%A0%20N%E1%BB%99i',
    );
  });

  it('displays route straight-line breakdown and lets technician call warehouse SM', async () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    let tree: any;
    act(() => {
      tree = create(
        <WarehouseAllocationCard
          requestId="pr-2"
          allocation={{
            partRequestId: 'pr-2',
            mode: 'warehouse',
            status: 'handed_over',
            warehouseName: 'Kho B',
            warehouseAddress: '10 Nguyễn Trãi',
            warehouseResponsibleName: 'Lê Quản Lý',
            warehouseResponsiblePhone: '0909123456',
            originToWarehouseKm: 5.0,
            warehouseToCustomerKm: 4.0,
            totalEstimatedKm: 9.0,
            selectionMode: 'tech_gps_plus_customer',
          }}
        />,
      );
    });

    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('Lê Quản Lý');
    expect(json).toContain('0909123456');
    expect(json).toContain('Thợ→Kho ~5.0 km · Kho→Khách ~4.0 km · Tổng ~9.0 km (đường chim bay).');

    const callBtn = tree.root.findByProps({ testID: 'tech-warehouse-call-pr-2' });
    await act(async () => {
      await callBtn.props.onPress();
    });
    expect(openSpy).toHaveBeenCalledWith('tel:0909123456');
  });
});
