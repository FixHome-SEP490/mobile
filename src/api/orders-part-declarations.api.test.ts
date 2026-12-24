import apiClient from './client';
import { ordersApi } from './orders.api';
import { extractApiErrorMessage } from '../utils/input-validation';

jest.mock('./client', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));

const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;
const patch = apiClient.patch as jest.Mock;

const appends: [string, unknown][] = [];
class FakeFormData {
  append = jest.fn((name: string, value: unknown) => {
    appends.push([name, value]);
  });
}

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const DECL_ID = '22222222-2222-4222-8222-222222222222';

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  patch.mockReset();
  appends.length = 0;
  (globalThis as unknown as { FormData: unknown }).FormData = FakeFormData;
});

describe('ordersApi part declarations', () => {
  it('getPartDeclarations calls GET /service-orders/:id/part-declarations and unwraps data', async () => {
    const view = { id: DECL_ID, name: 'Tụ điện' };
    get.mockResolvedValue({ data: { data: [view] } });
    await expect(ordersApi.getPartDeclarations(ORDER_ID)).resolves.toEqual([view]);
    expect(get).toHaveBeenCalledWith(`/service-orders/${ORDER_ID}/part-declarations`);
  });

  it('patchPartDeclaration calls PATCH with body and unwraps data', async () => {
    const body = { serial: 'SN-01', oldPartDisposition: 'customer_kept' as const };
    patch.mockResolvedValue({ data: { data: { id: DECL_ID, ...body } } });
    await expect(ordersApi.patchPartDeclaration(ORDER_ID, DECL_ID, body)).resolves.toMatchObject({ id: DECL_ID, serial: 'SN-01' });
    expect(patch).toHaveBeenCalledWith(`/service-orders/${ORDER_ID}/part-declarations/${DECL_ID}`, body);
  });

  it('requestHandoverUpdate posts the complaint note', async () => {
    post.mockResolvedValue({ data: {} });
    await ordersApi.requestHandoverUpdate(ORDER_ID, 'Thiếu tụ khởi động');
    expect(post).toHaveBeenLastCalledWith(`/service-orders/${ORDER_ID}/handover/request-update`, { note: 'Thiếu tụ khởi động' });
  });

  it('installPartDeclaration, markPartNotUsed, reopenPartDeclaration, and reportCustomerPartsPaid hit exact paths and bodies', async () => {
    post.mockResolvedValue({ data: { data: { id: DECL_ID } } });

    await ordersApi.installPartDeclaration(ORDER_ID, DECL_ID);
    expect(post).toHaveBeenLastCalledWith(`/service-orders/${ORDER_ID}/part-declarations/${DECL_ID}/install`, {});

    await ordersApi.markPartNotUsed(ORDER_ID, DECL_ID, 'Không cần thay');
    expect(post).toHaveBeenLastCalledWith(`/service-orders/${ORDER_ID}/part-declarations/${DECL_ID}/not-used`, { reason: 'Không cần thay' });

    await ordersApi.reopenPartDeclaration(ORDER_ID, DECL_ID);
    expect(post).toHaveBeenLastCalledWith(`/service-orders/${ORDER_ID}/part-declarations/${DECL_ID}/reopen`, {});

    post.mockResolvedValue({ data: { data: { customerReportedPaidVnd: 800000 } } });
    await expect(ordersApi.reportCustomerPartsPaid(ORDER_ID, 800000)).resolves.toEqual({ customerReportedPaidVnd: 800000 });
    expect(post).toHaveBeenLastCalledWith(`/service-orders/${ORDER_ID}/part-declarations/customer-paid`, { amountVnd: 800000 });
  });

  it('uploadPartPhoto sends multipart type, partDeclarationId, and file, and returns { id }', async () => {
    const image = { uri: 'file:///cache/part.jpg', name: 'part.jpg', type: 'image/jpeg' };
    post.mockResolvedValue({ data: { data: { id: 'ev-part-1' } } });
    await expect(ordersApi.uploadPartPhoto(ORDER_ID, DECL_ID, 'part_new', image)).resolves.toEqual({ id: 'ev-part-1' });
    const [url, body, config] = post.mock.calls[0];
    expect(url).toBe(`/service-orders/${ORDER_ID}/evidence`);
    expect(body).toBeInstanceOf(FakeFormData);
    expect(appends).toContainEqual(['type', 'part_new']);
    expect(appends).toContainEqual(['partDeclarationId', DECL_ID]);
    expect(appends).toContainEqual(['file', image]);
    expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' }, timeout: 60000 });
  });
});

describe('part record error code mapping', () => {
  it('maps LABOR_BELOW_SERVICE_MINIMUM, PART_RECORD_INCOMPLETE, and PART_DECLARATION_LOCKED', () => {
    expect(
      extractApiErrorMessage({ response: { status: 422, data: { error: { code: 'LABOR_BELOW_SERVICE_MINIMUM', details: { minimumVnd: 150000 } } } } }, 'fallback'),
    ).toBe('Tiền công tối thiểu cho dịch vụ này là 150.000\u00a0₫');
    expect(
      extractApiErrorMessage({ response: { status: 409, data: { error: { code: 'PART_RECORD_INCOMPLETE' } } } }, 'fallback'),
    ).toBe('Còn linh kiện chưa hoàn tất hồ sơ');
    expect(
      extractApiErrorMessage({ response: { status: 409, data: { error: { code: 'PART_DECLARATION_LOCKED' } } } }, 'fallback'),
    ).toBe('Hồ sơ linh kiện đã khóa');
  });
});
