// Luồng đăng nhập Google phía mobile: mở trình duyệt, đọc kết quả quay về.
//
// Không mở trình duyệt thật, không gọi mạng — expo-web-browser và expo-linking
// đều được thay bằng bản giả.

import * as WebBrowser from 'expo-web-browser'
import * as Linking from 'expo-linking'
import {
  GOOGLE_SIGN_IN_FAILED,
  GoogleSignInCancelled,
  buildAppRedirectUrl,
  googleSignInErrorMessage,
  startGoogleSignIn,
} from './google-auth.service'

// Nhà máy mock không tham chiếu biến bên ngoài, nhờ vậy jest hoist chúng lên
// trên các dòng import mà không rơi vào vùng chết của `const`.
jest.mock('expo-web-browser', () => ({
  maybeCompleteAuthSession: jest.fn(),
  openAuthSessionAsync: jest.fn(),
}))

jest.mock('expo-linking', () => ({
  createURL: jest.fn(),
  parse: jest.fn(),
}))

jest.mock('../constants', () => ({
  APP_CONFIG: { API_BASE_URL: 'http://10.0.2.2:3000/api/v1' },
}))

const mockOpenAuthSession = WebBrowser.openAuthSessionAsync as jest.Mock
const mockCreateURL = Linking.createURL as jest.Mock
const mockParse = Linking.parse as jest.Mock

const REDIRECT = 'exp://192.168.1.8:8081/--/auth/google'

describe('startGoogleSignIn', () => {
  beforeEach(() => {
    mockOpenAuthSession.mockReset()
    mockCreateURL.mockReset().mockReturnValue(REDIRECT)
    mockParse.mockReset()
  })

  it('địa chỉ quay về sinh lúc chạy, không khai báo cứng', () => {
    expect(buildAppRedirectUrl()).toBe(REDIRECT)
    expect(mockCreateURL).toHaveBeenCalledWith('auth/google')
  })

  it('mở đúng endpoint của backend kèm địa chỉ quay về đã mã hoá', async () => {
    mockOpenAuthSession.mockResolvedValue({
      type: 'success',
      url: `${REDIRECT}?code=ma-ban-giao`,
    })
    mockParse.mockReturnValue({ queryParams: { code: 'ma-ban-giao' } })

    const code = await startGoogleSignIn()

    expect(code).toBe('ma-ban-giao')
    const [startUrl, redirectUrl] = mockOpenAuthSession.mock.calls[0]
    // Google không bao giờ nhìn thấy địa chỉ exp://; nó chỉ đi tới backend.
    expect(startUrl).toBe(
      'http://10.0.2.2:3000/api/v1/auth/google/start?redirect=' +
        encodeURIComponent(REDIRECT),
    )
    expect(redirectUrl).toBe(REDIRECT)
  })

  it('người dùng đóng trình duyệt thì báo là huỷ, không phải lỗi', async () => {
    mockOpenAuthSession.mockResolvedValue({ type: 'dismiss' })

    await expect(startGoogleSignIn()).rejects.toBeInstanceOf(
      GoogleSignInCancelled,
    )
  })

  it('bấm huỷ ngay trên màn hình Google cũng tính là huỷ', async () => {
    mockOpenAuthSession.mockResolvedValue({
      type: 'success',
      url: `${REDIRECT}?error=access_denied`,
    })
    mockParse.mockReturnValue({ queryParams: { error: 'access_denied' } })

    await expect(startGoogleSignIn()).rejects.toThrow(/huỷ/)
  })

  it('đổi lý do nghiệp vụ tiếng Anh mà backend gửi về sang tiếng Việt (lỗi 404)', async () => {
    mockOpenAuthSession.mockResolvedValue({
      type: 'success',
      url: `${REDIRECT}?error=Account+is+locked+or+suspended`,
    })
    mockParse.mockReturnValue({
      queryParams: { error: 'Account is locked or suspended' },
    })

    await expect(startGoogleSignIn()).rejects.toThrow(
      'Tài khoản đang bị khoá hoặc tạm ngưng. Vui lòng liên hệ FixHome để được hỗ trợ.',
    )
  })

  it('quay về mà thiếu mã thì báo lỗi rõ ràng', async () => {
    mockOpenAuthSession.mockResolvedValue({ type: 'success', url: REDIRECT })
    mockParse.mockReturnValue({ queryParams: {} })

    await expect(startGoogleSignIn()).rejects.toThrow(
      /Không nhận được mã đăng nhập/,
    )
  })
})

describe('googleSignInErrorMessage (lỗi 404)', () => {
  it('bấm huỷ trên màn hình Google là huỷ, không phải lỗi', async () => {
    mockOpenAuthSession.mockResolvedValue({ type: 'success', url: `${REDIRECT}?error=access_denied` })
    mockParse.mockReturnValue({ queryParams: { error: 'access_denied' } })
    await expect(startGoogleSignIn()).rejects.toBeInstanceOf(GoogleSignInCancelled)
  })

  it.each(['google_sign_in_failed', 'invalid_grant', 'Google token exchange failed', 'Request failed with status code 500'])(
    'mã hay câu tiếng Anh "%s" thành câu chung tiếng Việt',
    async (reason) => {
      mockOpenAuthSession.mockResolvedValue({ type: 'success', url: `${REDIRECT}?error=x` })
      mockParse.mockReturnValue({ queryParams: { error: reason } })
      await expect(startGoogleSignIn()).rejects.toThrow(GOOGLE_SIGN_IN_FAILED)
    },
  )

  it('giữ nguyên lý do tiếng Việt của máy chủ', () => {
    expect(googleSignInErrorMessage(new Error('Tài khoản này đã bị khoá.'))).toBe('Tài khoản này đã bị khoá.')
  })

  it('lỗi gián đoạn của Google có câu riêng', () => {
    expect(googleSignInErrorMessage(new Error('temporarily_unavailable'))).toMatch(/Google đang tạm thời gián đoạn/)
  })

  it('lỗi khi đổi mã với máy chủ không lộ mã hay tiếng Anh', () => {
    expect(googleSignInErrorMessage({ isAxiosError: true, request: {} })).toMatch(/Không có kết nối mạng/)
    expect(googleSignInErrorMessage({ isAxiosError: true, response: { status: 401, data: { error: { message: 'Invalid handoff code' } } } })).toBe('Phiên đăng nhập Google đã hết hạn. Vui lòng thử lại.')
    expect(googleSignInErrorMessage({ isAxiosError: true, response: { status: 500, data: {} } })).toBe(GOOGLE_SIGN_IN_FAILED)
    expect(googleSignInErrorMessage({ isAxiosError: true, response: { status: 403, data: { error: { message: 'Forbidden resource' } } } })).toBe(GOOGLE_SIGN_IN_FAILED)
    expect(googleSignInErrorMessage('lạ')).toBe(GOOGLE_SIGN_IN_FAILED)
  })
})
