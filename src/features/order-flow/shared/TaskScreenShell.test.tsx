import React from 'react';
import { Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import { TaskScreenShell } from './TaskScreenShell';

jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 20, left: 0 }) };
});
let mockKeyboardInset = 0;
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => mockKeyboardInset }));

it('keeps the compact action footer outside the scroll region with a wrapping, accessible action', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<TaskScreenShell title="Chi tiết đơn" stage={3} primary={{ label: 'Đang chờ dữ liệu xác nhận, thao tác hiện chỉ xem', disabled: true }}>
      <Text>Thông tin dài có thể cuộn độc lập khỏi chân trang.</Text>
    </TaskScreenShell>);
  });
  const tree = renderer.toJSON() as any;
  expect(tree && !Array.isArray(tree) && tree.type).toBe('View');
  if (tree && !Array.isArray(tree)) {
    const children: any[] = tree.children ?? [];
    const scrollIndex = children.findIndex(child => child && typeof child === 'object' && child.type === 'RCTScrollView');
    const footerIndex = children.findIndex(child => child && typeof child === 'object' && child.props?.testID === 'order-flow-fixed-footer');
    expect(scrollIndex).toBeGreaterThan(-1);
    expect(footerIndex).toBeGreaterThan(scrollIndex);
    expect(children[footerIndex]?.props?.style).toEqual(expect.arrayContaining([expect.objectContaining({ paddingBottom: 20 })]));
  }
  await act(async () => renderer.unmount());
});

it('moves the compact footer above the keyboard using one layout spacer below the footer', async () => {
  mockKeyboardInset = 300;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<TaskScreenShell title="Ghi chú" primary={{ label: 'Lưu' }}><TextInputFixture /></TaskScreenShell>);
  });
  const tree = renderer.toJSON() as any;
  const children: any[] = tree?.children ?? [];
  const footerIndex = children.findIndex(child => child?.props?.testID === 'order-flow-fixed-footer');
  const spacerIndex = children.findIndex(child => child?.props?.testID === 'order-flow-keyboard-spacer');
  const spacer = children[spacerIndex];
  const footer = children[footerIndex];
  expect(footerIndex).toBeGreaterThan(-1);
  expect(spacerIndex).toBeGreaterThan(footerIndex);
  expect(spacer?.props?.style).toEqual({ height: 300 });
  expect(footer?.props?.style).toEqual(expect.arrayContaining([
    expect.objectContaining({ paddingBottom: 12 }),
  ]));
  expect(footer?.props?.style).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ transform: expect.anything() }),
  ]));
  await act(async () => renderer.unmount());
  mockKeyboardInset = 0;
});

function TextInputFixture() { return <Text>Long editable content</Text>; }

it('labels the primary action so Android rewrites its description: busy only while loading', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<TaskScreenShell title="Hỗ trợ" primary={{ label: 'Đang gửi yêu cầu…', loading: true, testID: 'p' }}><Text>x</Text></TaskScreenShell>); });
  const sending = renderer.root.findAll(node => node.props.testID === 'p' && node.props.accessibilityState)[0];
  expect(sending.props.accessibilityLabel).toBe('Đang gửi yêu cầu…');
  expect(sending.props.accessibilityState).toEqual({ disabled: false, busy: true });
  await act(async () => { renderer.update(<TaskScreenShell title="Hỗ trợ" primary={{ label: 'Gửi lại', loading: false, testID: 'p' }}><Text>x</Text></TaskScreenShell>); });
  const idle = renderer.root.findAll(node => node.props.testID === 'p' && node.props.accessibilityState)[0];
  expect(idle.props.accessibilityLabel).toBe('Gửi lại');
  expect(idle.props.accessibilityState.busy).toBe(false);
  await act(async () => renderer.unmount());
});
