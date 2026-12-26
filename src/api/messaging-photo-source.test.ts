// 27/12: a chat photo sent with an expired access token used to fail for good; the source renews it first.
import { refreshSession } from './client';
import { messagingApi } from './messaging.api';
import { storageService } from '../services/storage.service';

jest.mock('./client', () => ({ __esModule: true, default: {}, refreshSession: jest.fn() }));
jest.mock('./media.api', () => ({ apiUrl: (path: string) => `http://fixhome.test${path}`, toVideoLink: jest.fn() }));
jest.mock('../services/storage.service', () => ({ storageService: { getToken: jest.fn() } }));

const b64 = (o: object) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let bits = 0; let acc = 0; let out = '';
  for (const char of JSON.stringify(o)) {
    acc = (acc << 8) | char.charCodeAt(0); bits += 8;
    while (bits >= 6) { bits -= 6; out += chars[(acc >> bits) & 63]; }
  }
  if (bits > 0) out += chars[(acc << (6 - bits)) & 63];
  return out;
};
const jwt = (exp: number) => `${b64({ alg: 'HS256' })}.${b64({ exp })}.sig`;
const getToken = storageService.getToken as jest.Mock;
const refresh = refreshSession as jest.Mock;

beforeEach(() => jest.resetAllMocks());

it('uses the saved token while it is valid, without a refresh', async () => {
  const valid = jwt(Math.floor(Date.now() / 1000) + 600);
  getToken.mockResolvedValue(valid);
  await expect(messagingApi.getAttachmentPhotoSource('m1')).resolves.toEqual({ uri: 'http://fixhome.test/messages/m1/attachment', headers: { Authorization: `Bearer ${valid}` } });
  expect(refresh).not.toHaveBeenCalled();
});

it('renews an expired token before building the source', async () => {
  getToken.mockResolvedValue(jwt(Math.floor(Date.now() / 1000) - 60));
  refresh.mockResolvedValue('fresh-token');
  const source = await messagingApi.getAttachmentPhotoSource('m1');
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(source.headers).toEqual({ Authorization: 'Bearer fresh-token' });
});

it('offline renewal keeps the old token (the tile offers a retry) and a retry is a new source', async () => {
  const expired = jwt(Math.floor(Date.now() / 1000) - 60);
  getToken.mockResolvedValue(expired);
  refresh.mockRejectedValue(new Error('offline'));
  const source = await messagingApi.getAttachmentPhotoSource('m1', 2);
  expect(source).toEqual({ uri: 'http://fixhome.test/messages/m1/attachment?attempt=2', headers: { Authorization: `Bearer ${expired}` } });
});
