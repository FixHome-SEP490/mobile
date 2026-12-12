import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { TouchableOpacity, Text } from 'react-native';
import TechnicianDeclarationModal from './TechnicianDeclarationModal';

it('requires consent, blocks while loading, preserves errors and resets on reopen', async () => {
  const onConfirm = jest.fn(), onCancel = jest.fn();
  let tree!: ReactTestRenderer;
  const props = { visible: true, loading: false, onConfirm, onCancel };
  await act(async () => { tree = create(<TechnicianDeclarationModal {...props} />); });
  const controls = () => tree.root.findAllByType(TouchableOpacity);
  expect(controls()[2].props.disabled).toBe(true);
  await act(async () => controls()[2].props.onPress());
  expect(onConfirm).not.toHaveBeenCalled();
  await act(async () => controls()[0].props.onPress());
  await act(async () => controls()[2].props.onPress());
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await act(async () => tree.update(<TechnicianDeclarationModal {...props} loading />));
  expect(controls()[2].props.disabled).toBe(true);
  await act(async () => controls()[2].props.onPress());
  expect(onConfirm).toHaveBeenCalledTimes(1);
  await act(async () => tree.update(<TechnicianDeclarationModal {...props} error="Không thể lưu" />));
  expect(tree.root.findAllByType(Text).some((t) => t.props.children === 'Không thể lưu')).toBe(true);
  await act(async () => tree.update(<TechnicianDeclarationModal {...props} visible={false} />));
  await act(async () => tree.update(<TechnicianDeclarationModal {...props} />));
  expect(controls()[0].props.accessibilityState.checked).toBe(false);
  await act(async () => tree.unmount());
});
