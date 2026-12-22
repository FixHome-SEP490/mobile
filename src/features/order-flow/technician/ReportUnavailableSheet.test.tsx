import React from 'react';
import { act, create } from 'react-test-renderer';
import ReportUnavailableSheet from './ReportUnavailableSheet';

const press = (r: ReturnType<typeof create>, testID: string) => act(() => { r.root.findByProps({ testID }).props.onPress(); });
const mount = (onSend = jest.fn()) => {
  let r!: ReturnType<typeof create>;
  act(() => { r = create(<ReportUnavailableSheet visible busy={false} error="" onClose={jest.fn()} onSend={onSend} />); });
  return { r, onSend };
};

jest.mock('../aftercare/WarrantyPhotos', () => ({
  WarrantyPhotos: ({ onChange }: { onChange: (urls: string[]) => void }) => {
    const { Pressable } = jest.requireActual('react-native');
    return <Pressable testID="mock-add-photo" onPress={() => onChange(['https://img.test/a.jpg'])} />;
  },
}));

it('cannot be sent without a note of at least 10 characters and a photo', () => {
  const { r } = mount();
  expect(r.root.findByProps({ testID: 'unavailable-send' }).props.disabled).toBe(true);
  act(() => { r.root.findByProps({ testID: 'unavailable-note' }).props.onChangeText('Sốt cao, có giấy khám'); });
  expect(r.root.findByProps({ testID: 'unavailable-send' }).props.disabled).toBe(true);
  press(r, 'mock-add-photo');
  expect(r.root.findByProps({ testID: 'unavailable-send' }).props.disabled).toBe(false);
});

it('sends the chosen reason with the note and the photos', () => {
  const { r, onSend } = mount();
  press(r, 'unavailable-reason-sick');
  act(() => { r.root.findByProps({ testID: 'unavailable-note' }).props.onChangeText('Sốt cao, có giấy khám'); });
  press(r, 'mock-add-photo');
  press(r, 'unavailable-send');
  expect(onSend).toHaveBeenCalledWith('sick', 'Sốt cao, có giấy khám', ['https://img.test/a.jpg']);
});
