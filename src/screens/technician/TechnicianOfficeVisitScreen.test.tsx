import React from 'react';
import { Alert, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import TechnicianOfficeVisitScreen from './TechnicianOfficeVisitScreen';

const mockGetMine = jest.fn();
const mockBook = jest.fn();

jest.mock('@react-navigation/native', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const navigation = { goBack: jest.fn(), navigate: jest.fn(), canGoBack: () => true };
  return { useNavigation: () => navigation, useFocusEffect: (cb: () => void | (() => void)) => ReactModule.useEffect(cb, [cb]) };
});
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  return { SafeAreaView: ({ children }: { children?: React.ReactNode }) => ReactModule.createElement(View, null, children) };
});
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('../../components/BackButton', () => () => null);
jest.mock('../../components/customer/CustomerSkeleton', () => () => null);
jest.mock('../../components/CalendarDateField', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return (props: { onChange: (v: string) => void }) => ReactModule.createElement(View, { testID: 'visit-date', onChange: props.onChange } as never);
});
jest.mock('../../api/technician-office-visit.api', () => ({
  technicianOfficeVisitApi: { getMine: (...a: unknown[]) => mockGetMine(...a), book: (...a: unknown[]) => mockBook(...a) },
}));

const SLOT = '2027-01-05T02:00:00.000Z'; // 09:00 05/01/2027 VN
const visit = (over: Record<string, unknown> = {}) => ({
  blocked: false, missedVisits: 0, maxMissedVisits: 3, supportPhone: null, current: null,
  offices: [{ id: 'o1', name: 'Trụ sở Quận 1', address: '1 Lê Lợi', recommended: true, distanceKm: 2, slots: [{ startsAt: SLOT, remaining: 2 }] }],
  ...over,
});
const texts = (tree: ReactTestRenderer) => tree.root.findAllByType(Text).map((t) => [t.props.children].flat().join('')).join('\n');
const byId = (tree: ReactTestRenderer, testID: string) => tree.root.findAllByProps({ testID })[0];

const radio = (tree: ReactTestRenderer, label: string) =>
  tree.root.findAll((n) => n.props.accessibilityRole === 'radio' && typeof n.props.onPress === 'function' && n.findAllByType(Text).some((t) => [t.props.children].flat().join('') === label))[0];

async function render() {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<TechnicianOfficeVisitScreen />); });
  return tree;
}

beforeEach(() => { jest.clearAllMocks(); mockGetMine.mockResolvedValue(visit()); mockBook.mockResolvedValue(undefined); });

describe('night 27/12: office visit booking', () => {
  it('a failed first load offers "Thử lại", which loads the offices', async () => {
    mockGetMine.mockRejectedValueOnce(new Error('Network Error'));
    const tree = await render();
    expect(texts(tree)).toContain('Không tải được lịch hẹn.');
    await act(async () => { byId(tree, 'office-visit-retry').props.onPress(); });
    expect(mockGetMine).toHaveBeenCalledTimes(2);
    expect(texts(tree)).toContain('Trụ sở Quận 1');
    act(() => tree.unmount());
  });

  it('a double tap books once and says the visit is booked even when the reload after it fails', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    let release!: () => void;
    mockBook.mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
    const tree = await render();
    await act(async () => { byId(tree, 'visit-date').props.onChange('05/01/2027'); });
    await act(async () => { radio(tree, '09:00').props.onPress(); });
    mockGetMine.mockRejectedValueOnce(new Error('Network Error'));
    const confirm = tree.root.findAll((n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function' && n.findAllByType(Text).some((t) => t.props.children === 'Xác nhận lịch hẹn'))[0];
    await act(async () => { confirm.props.onPress(); confirm.props.onPress(); });
    await act(async () => { release(); });
    expect(mockBook).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledWith('Đã đặt lịch', expect.stringContaining('09:00 ngày 05/01/2027'));
    expect(byId(tree, 'office-visit-stale')).toBeDefined();
    alert.mockRestore();
    act(() => tree.unmount());
  });

  it('a refused booking shows the reason and lets another slot be booked', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockBook.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'CONFLICT', message: 'Giờ này vừa hết chỗ.' } } } });
    const tree = await render();
    await act(async () => { byId(tree, 'visit-date').props.onChange('05/01/2027'); });
    await act(async () => { radio(tree, '09:00').props.onPress(); });
    const confirm = () => tree.root.findAll((n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function' && n.findAllByType(Text).some((t) => t.props.children === 'Xác nhận lịch hẹn'))[0];
    await act(async () => { await confirm().props.onPress(); });
    expect(alert).toHaveBeenCalledWith('Không đặt được lịch', 'Giờ này vừa hết chỗ.');
    await act(async () => { await confirm().props.onPress(); });
    expect(mockBook).toHaveBeenCalledTimes(2);
    alert.mockRestore();
    act(() => tree.unmount());
  });
});
