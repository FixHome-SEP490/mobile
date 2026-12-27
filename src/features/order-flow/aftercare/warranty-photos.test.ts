// Night 27/12 (2): a failed warranty photo upload never shows the raw English/internal error.
import { pickAndUploadWarrantyPhoto, warrantyUploadProblem } from './warranty-photos';
import { mediaApi } from '../../../api/media.api';
import { pickChatAttachment } from '../../../screens/chat/chat-attachment';

jest.mock('../../../api/media.api', () => ({ mediaApi: { uploadPublicImage: jest.fn() } }));
jest.mock('../../../services/image-for-ai', () => ({ jpegForUpload: jest.fn(async () => 'file:///shrunk.jpg') }));
jest.mock('../../../screens/chat/chat-attachment', () => ({ pickChatAttachment: jest.fn(), attachmentProblem: jest.fn(() => null) }));

const upload = mediaApi.uploadPublicImage as jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  (pickChatAttachment as jest.Mock).mockResolvedValue({ picked: { kind: 'image', uri: 'file:///a.png', name: 'a.png', type: 'image/png', sizeBytes: 1000 }, problem: null });
});

it('happy: returns the uploaded URL', async () => {
  upload.mockResolvedValue({ url: 'https://cdn.test/a.jpg' });
  await expect(pickAndUploadWarrantyPhoto('library')).resolves.toBe('https://cdn.test/a.jpg');
});

it.each([
  [Object.assign(new Error('Network Error'), { isAxiosError: true, request: {} }), 'Không tải được ảnh. Kiểm tra kết nối rồi thử lại.'],
  [Object.assign(new Error('timeout of 60000ms exceeded'), { code: 'ECONNABORTED' }), 'Không tải được ảnh. Kiểm tra kết nối rồi thử lại.'],
  [new Error('Backend trả về ảnh đại diện không hợp lệ.'), 'Không tải được ảnh. Kiểm tra kết nối rồi thử lại.'],
  [{ response: { status: 413 } }, 'Ảnh quá lớn, vui lòng chọn ảnh nhỏ hơn.'],
  [{ response: { status: 400 } }, 'Ảnh này không đọc được, vui lòng chọn ảnh khác.'],
])('a failed upload gives a Vietnamese reason (%#)', async (error, text) => {
  upload.mockRejectedValue(error);
  await expect(pickAndUploadWarrantyPhoto('camera-photo')).rejects.toThrow(text);
  expect(warrantyUploadProblem(error)).toBe(text);
});
