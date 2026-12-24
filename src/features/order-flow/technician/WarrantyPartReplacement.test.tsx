import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text } from 'react-native';
import { WarrantyPartReplacementList, replacementMissing } from './WarrantyPartReplacement';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';

jest.mock('../../../api/technician-warranty.api', () => ({
  technicianWarrantyApi: {
    startPartReplacement: jest.fn(),
    uploadPartReplacementPhoto: jest.fn(),
    deletePartReplacementPhoto: jest.fn(),
    installPartReplacement: jest.fn(),
    savePartReplacement: jest.fn().mockResolvedValue({}),
    discardPartReplacement: jest.fn(),
  },
}));
jest.mock('./camera-capture', () => ({ captureCameraPhoto: jest.fn().mockResolvedValue({ ok: true, asset: { source: 'camera', uri: 'file:///cam.jpg', name: 'cam.jpg', type: 'image/jpeg', sizeBytes: 1 } }) }));
jest.mock('./evidence-image', () => ({ normalizeShot: jest.fn(async (a: unknown) => a) }));

const CLAIM = '11111111-1111-4111-8111-111111111111';
const photos = (n: { o?: number; n?: number; i?: number } = {}) => ({
  partOld: Array.from({ length: n.o ?? 0 }, (_, k) => ({ id: `o${k}`, mediaUrl: `https://x/o${k}.jpg` })),
  partNew: Array.from({ length: n.n ?? 0 }, (_, k) => ({ id: `n${k}`, mediaUrl: `https://x/n${k}.jpg` })),
  partInstalled: Array.from({ length: n.i ?? 0 }, (_, k) => ({ id: `i${k}`, mediaUrl: `https://x/i${k}.jpg` })),
  partReceipt: [],
});
const decl = (over: Record<string, unknown> = {}) => ({
  id: 'new', serviceOrderId: 'o1', name: 'Tụ', brandModel: null, quantity: 1, status: 'approved', serial: null, noSerial: false,
  noOldPart: false, noOldPartReason: null, oldPartDisposition: null, photos: photos(), missing: [], ...over,
});
const OLD: any = { id: 'old', name: 'Tụ', brandModel: null, serial: 'SN-OLD', noSerial: false, status: 'installed', photos: photos() };
const texts = (r: ReturnType<typeof create>) => r.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));

describe('replacementMissing', () => {
  const f = { noOldPart: false, noOldPartReason: '', disposition: null, serial: '', noSerial: false };
  it('lists everything the server would ask for', () => {
    expect(replacementMissing(decl() as any, f)).toEqual(['ảnh linh kiện cũ đã tháo', 'ai giữ linh kiện cũ', 'ảnh linh kiện mới', 'số serial', 'ảnh đã lắp kèm tem']);
  });
  it('also needs the receipt photo and amount once the claim was handed to another technician', () => {
    const ok = { ...f, serial: 'SN', disposition: 'customer_kept' as const };
    expect(replacementMissing(decl({ photos: photos({ o: 1, n: 1, i: 1 }) }) as any, ok, true, '')).toEqual(['ảnh hóa đơn mua linh kiện', 'số tiền trên hóa đơn']);
  });
  it('needs a reason, not a photo, when there is no old part', () => {
    expect(replacementMissing(decl({ photos: photos({ n: 1, i: 1 }) }) as any, { ...f, noOldPart: true, noSerial: true })).toEqual(['lý do không có linh kiện cũ']);
  });
  it('is done once photos, holder and serial are in', () => {
    expect(replacementMissing(decl({ photos: photos({ o: 1, n: 1, i: 1 }) }) as any, { ...f, disposition: 'customer_kept', serial: 'SN-1' })).toEqual([]);
  });
});

it('records the new part: a photo is only a draft until accepted, and the record finishes only when complete', async () => {
  const api = technicianWarrantyApi as any;
  api.startPartReplacement.mockResolvedValue(decl());
  api.uploadPartReplacementPhoto.mockResolvedValue(decl({ photos: photos({ o: 1, n: 1, i: 1 }) }));
  api.installPartReplacement.mockResolvedValue(decl({ status: 'installed' }));
  const onChanged = jest.fn();
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<WarrantyPartReplacementList claimId={CLAIM} parts={[OLD]} locked={false} onChanged={onChanged} />); });

  await act(async () => { r.root.findByProps({ testID: 'warranty-replace-old' }).props.onPress(); });
  await act(async () => { r.root.findByProps({ testID: 'replace-begin' }).props.onPress(); });
  expect(api.startPartReplacement).toHaveBeenCalledWith(CLAIM, expect.objectContaining({ replacesId: 'old', name: 'Tụ' }));

  // A photo is sent as soon as it is taken; only a failed upload stays as a draft with "Gửi lại ảnh" to retry.
  api.uploadPartReplacementPhoto.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await r.root.findByProps({ testID: 'replace-capture-part_old' }).props.onPress(); });
  expect(api.uploadPartReplacementPhoto).toHaveBeenCalledTimes(1);
  expect(texts(r)).toContain('Gửi lại ảnh');
  expect(texts(r)).not.toContain('Chụp lại');
  expect(texts(r)).not.toContain('Hủy ảnh');
  await act(async () => { await r.root.findByProps({ testID: 'replace-send-part_old' }).props.onPress(); });
  expect(api.uploadPartReplacementPhoto).toHaveBeenCalledTimes(2);
  expect(api.uploadPartReplacementPhoto).toHaveBeenLastCalledWith(CLAIM, 'new', 'part_old', expect.objectContaining({ uri: 'file:///cam.jpg' }));

  // Holder and serial still missing: the finish button is off and says why.
  expect(r.root.findByProps({ testID: 'replace-finish' }).props.disabled).toBe(true);
  expect(texts(r).some(t => t.includes('Còn thiếu') && t.includes('số serial') && t.includes('ai giữ linh kiện cũ'))).toBe(true);
  expect(api.installPartReplacement).not.toHaveBeenCalled();

  await act(async () => { r.root.findAll(n => n.props.accessibilityRole === 'radio')[0].props.onPress(); });
  // The holder is saved at once, the serial when the field is left (typed text also saves a moment after the last key).
  expect(api.savePartReplacement).toHaveBeenCalledWith(CLAIM, 'new', { oldPartDisposition: 'customer_kept', noOldPart: false });
  await act(async () => { r.root.findByProps({ accessibilityLabel: 'Số serial linh kiện mới' }).props.onChangeText('SN-NEW'); });
  await act(async () => { r.root.findByProps({ accessibilityLabel: 'Số serial linh kiện mới' }).props.onBlur(); });
  expect(api.savePartReplacement).toHaveBeenLastCalledWith(CLAIM, 'new', { noSerial: false, serial: 'SN-NEW' });
  expect(r.root.findByProps({ testID: 'replace-finish' }).props.disabled).toBe(false);
  await act(async () => { await r.root.findByProps({ testID: 'replace-finish' }).props.onPress(); });
  expect(api.installPartReplacement).toHaveBeenCalledWith(CLAIM, 'new', expect.objectContaining({ serial: 'SN-NEW', noSerial: false, noOldPart: false }));
  expect(onChanged).toHaveBeenCalled();
  await act(async () => r.unmount());
});

it('drops an unfinished record and keeps the list untouched', async () => {
  const api = technicianWarrantyApi as any;
  api.startPartReplacement.mockResolvedValue(decl());
  const onChanged = jest.fn();
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<WarrantyPartReplacementList claimId={CLAIM} parts={[OLD]} locked={false} onChanged={onChanged} />); });
  await act(async () => { r.root.findByProps({ testID: 'warranty-replace-old' }).props.onPress(); });
  await act(async () => { r.root.findByProps({ testID: 'replace-begin' }).props.onPress(); });
  await act(async () => { await r.root.findByProps({ testID: 'replace-discard' }).props.onPress(); });
  expect(api.discardPartReplacement).toHaveBeenCalledWith(CLAIM, 'new');
  expect(onChanged).not.toHaveBeenCalled();
  expect(r.root.findAllByProps({ testID: 'replace-begin' })).toHaveLength(0);
  await act(async () => r.unmount());
});
