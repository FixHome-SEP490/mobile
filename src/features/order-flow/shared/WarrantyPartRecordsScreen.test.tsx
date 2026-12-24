import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import WarrantyPartRecordsScreen from './WarrantyPartRecordsScreen';
import { ordersApi } from '../../../api/orders.api';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';

jest.mock('../../../api/orders.api', () => ({ ordersApi: { getWarrantyClaim: jest.fn(), getPartDeclarations: jest.fn() } }));
jest.mock('../../../api/technician-warranty.api', () => ({ technicianWarrantyApi: { findMine: jest.fn() } }));
const mockRoute: any = { params: { claimId: 'claim-1', role: 'customer' } };
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }), useRoute: () => mockRoute }));

const part = (id: string, status = 'installed') => ({
  id, serviceOrderId: 'o1', quotationId: null, additionalCostRequestId: null, name: `Tụ ${id}`, brandModel: null, quantity: 1, source: 'technician_bought',
  referencePriceVnd: 1000, note: null, status, serial: 'SN-1', noSerial: false, noOldPart: true, noOldPartReason: null, oldPartDisposition: null,
  receiptRequired: false, receiptAmountVnd: null, notUsedReason: null, installedAt: null, missing: [],
  photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] },
});
const frame = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><WarrantyPartRecordsScreen /></SafeAreaProvider>;
const texts = (r: ReturnType<typeof create>) => r.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));

it('lists the installed parts of the claim for the customer and opens one record, hiding parts that were never installed', async () => {
  (ordersApi.getWarrantyClaim as jest.Mock).mockResolvedValue({ serviceOrderId: 'o1' });
  (ordersApi.getPartDeclarations as jest.Mock).mockResolvedValue([part('a'), part('b', 'not_used')]);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(frame()); });
  expect(ordersApi.getWarrantyClaim).toHaveBeenCalledWith('claim-1');
  expect(ordersApi.getPartDeclarations).toHaveBeenCalledWith('o1');
  expect(texts(r)).toContain('1 linh kiện đã lắp');
  await act(async () => { r.root.findByProps({ testID: 'installed-part-a' }).props.onPress(); });
  expect(texts(r)).toContain('Chi tiết linh kiện');
  await act(async () => r.unmount());
});

it('reads the technician claim for the technician and says so when the order has no installed part', async () => {
  mockRoute.params = { claimId: 'claim-2', role: 'technician' };
  (technicianWarrantyApi.findMine as jest.Mock).mockResolvedValue({ serviceOrderId: 'o2' });
  (ordersApi.getPartDeclarations as jest.Mock).mockResolvedValue([]);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(frame()); });
  expect(technicianWarrantyApi.findMine).toHaveBeenCalledWith('claim-2');
  expect(texts(r)).toContain('Đơn này không có linh kiện đã lắp.');
  await act(async () => r.unmount());
});

it('keeps the parts that were swapped as history, marked replaced', async () => {
  mockRoute.params = { claimId: 'claim-3', role: 'customer' };
  (ordersApi.getWarrantyClaim as jest.Mock).mockResolvedValue({ serviceOrderId: 'o3' });
  (ordersApi.getPartDeclarations as jest.Mock).mockResolvedValue([part('new'), part('old', 'replaced')]);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(frame()); });
  expect(texts(r)).toContain('1 linh kiện đã lắp');
  expect(texts(r)).toContain('Lịch sử thay (1)');
  expect(r.root.findByProps({ testID: 'installed-part-old' }).findAllByType(Text).map(t => [t.props.children].flat().join(''))).toContain('Đã thay');
  await act(async () => r.unmount());
});
