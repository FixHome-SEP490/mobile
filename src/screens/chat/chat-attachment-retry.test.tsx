// 27/12: a chat photo that fails to load retries once by itself, then offers "Chạm để thử lại".
import React from 'react';
import { Image, TouchableOpacity } from 'react-native';
import { act, create } from 'react-test-renderer';
import ChatAttachmentView from './ChatAttachmentView';
import { messagingApi } from '../../api/messaging.api';

jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../api/media.api', () => ({ apiUrl: (p: string) => p }));
jest.mock('../../api/messaging.api', () => ({ messagingApi: { getAttachmentPhotoSource: jest.fn(), getAttachmentVideoLink: jest.fn() } }));

const source = messagingApi.getAttachmentPhotoSource as jest.Mock;
const flush = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const photo = { kind: 'image' as const, mimeType: 'image/jpeg', size: 10 };

beforeEach(() => {
  source.mockReset();
  source.mockImplementation(async (_id: string, attempt = 0) => ({ uri: `/messages/m1/attachment?attempt=${attempt}`, headers: { Authorization: `Bearer t${attempt}` } }));
});

it('retries once with a fresh source, then lets the person retry by tapping', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<ChatAttachmentView messageId="m1" attachment={photo as never} textColor="#000" />); });
  await flush();
  expect(source).toHaveBeenLastCalledWith('m1', 0);
  await act(async () => { r.root.findAllByType(Image)[0].props.onError(); });
  await flush();
  expect(source).toHaveBeenLastCalledWith('m1', 1);
  await act(async () => { r.root.findAllByType(Image)[0].props.onError(); });
  await flush();
  const retry = r.root.findAllByType(TouchableOpacity).find((t) => t.props.accessibilityLabel === 'Tải lại ảnh');
  expect(retry).toBeDefined();
  await act(async () => { retry!.props.onPress(); });
  await flush();
  expect(source).toHaveBeenLastCalledWith('m1', 2);
  expect(r.root.findAllByType(Image).length).toBeGreaterThan(0);
});

it('a photo that loads shows without any retry (happy path)', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<ChatAttachmentView messageId="m1" attachment={photo as never} textColor="#000" />); });
  await flush();
  expect(source).toHaveBeenCalledTimes(1);
  expect(r.root.findAllByType(Image).length).toBeGreaterThan(0);
});
