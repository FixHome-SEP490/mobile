import React from 'react';
import { Alert, Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import TechnicianServiceAreasScreen from './TechnicianServiceAreasScreen';

const mockProvinces = jest.fn();
const mockAreas = jest.fn();
const mockUpdate = jest.fn();

jest.mock('@react-navigation/native', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  return { useFocusEffect: (cb: () => void | (() => void)) => ReactModule.useEffect(cb, [cb]) };
});
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const Passthrough = ({ children, ...props }: { children?: React.ReactNode }) => ReactModule.createElement(View, props, children);
  return { SafeAreaView: Passthrough, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../components/BackButton', () => () => null);
jest.mock('../../components/customer/CustomerSkeleton', () => () => null);
jest.mock('./TechnicianLocationEditor', () => () => null);
jest.mock('../../api/geo.api', () => ({ geoApi: { getProvinces: (...a: unknown[]) => mockProvinces(...a) } }));
jest.mock('../../api/technician-profile.api', () => ({
  technicianProfileApi: {
    getMyServiceAreas: (...a: unknown[]) => mockAreas(...a),
    updateMyServiceAreas: (...a: unknown[]) => mockUpdate(...a),
  },
}));

const provinces = [{ code: 79, name: 'Hồ Chí Minh', districts: [{ code: 760, name: 'Quận 1' }, { code: 761, name: 'Quận 12' }] }];
const byId = (tree: ReactTestRenderer, testID: string) => tree.root.findAllByProps({ testID })[0];
const texts = (tree: ReactTestRenderer) => tree.root.findAllByType(Text).map((t) => [t.props.children].flat().join(''));
const chip = (tree: ReactTestRenderer, name: string) =>
  tree.root.findAll((n) => n.props.accessibilityRole === 'checkbox' && typeof n.props.onPress === 'function' && n.findAllByType(Text).some((t) => [t.props.children].flat().join('') === name))[0];

async function render() {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<TechnicianServiceAreasScreen />); });
  return tree;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockProvinces.mockResolvedValue(provinces);
  mockAreas.mockResolvedValue([{ provinceCode: '79', districtCode: '760' }]);
  mockUpdate.mockResolvedValue(undefined);
});

describe('night 27/12: service areas', () => {
  it('a failed load offers "Thử lại", which loads the areas and opens saving again', async () => {
    mockProvinces.mockRejectedValueOnce(new Error('Network Error'));
    const tree = await render();
    expect(texts(tree)).toContain('Chưa tải được khu vực.');
    expect(texts(tree).join(' ')).not.toContain('Kéo xuống');
    await act(async () => { byId(tree, 'areas-retry').props.onPress(); });
    expect(mockProvinces).toHaveBeenCalledTimes(2);
    expect(tree.root.findAllByProps({ testID: 'areas-retry' })).toHaveLength(0);
    expect(texts(tree)).toContain('Quận 12');
    act(() => tree.unmount());
  });

  it('a double tap on save sends once; a refusal shows the server reason and keeps the choice', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    let release!: () => void;
    mockUpdate.mockImplementationOnce(() => new Promise<void>((r) => { release = r; }));
    const tree = await render();
    await act(async () => { chip(tree, 'Quận 12').props.onPress(); });
    const save = byId(tree, 'areas-save');
    await act(async () => { save.props.onPress(); save.props.onPress(); });
    await act(async () => { release(); });
    expect(mockUpdate).toHaveBeenCalledTimes(1);

    mockUpdate.mockRejectedValueOnce({ response: { status: 400, data: { error: { code: 'BAD_REQUEST', message: 'Khu vực không thuộc tỉnh đã chọn' } } } });
    await act(async () => { chip(tree, 'Quận 1').props.onPress(); });
    await act(async () => { await byId(tree, 'areas-save').props.onPress(); });
    expect(alert).toHaveBeenLastCalledWith('Chưa lưu được', 'Khu vực không thuộc tỉnh đã chọn');
    expect(texts(tree)).toContain('Đã chọn 1 khu vực.');
    alert.mockRestore();
    act(() => tree.unmount());
  });
});
