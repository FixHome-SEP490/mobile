// Uploads each device's photos once, then sends the visit; shared by the booking screen's device tabs.
import { mediaApi } from '../../api/media.api';
import { visitGroupsApi, type Visit } from '../../api/visit-groups.api';
import type { BookingSchedule } from '../../utils/booking-session';
import { buildVisitDto, type VisitDeviceDraft, type VisitPhotoDraft } from './customer-visit-draft';
import { bookingDraftsApi } from '../../api/booking-drafts.api';
import { isInspectionFeeConsentError, type InspectionFeeConsent } from '../../api/inspection-fee.api';
import { guaranteeRefusal, type GuaranteeConsent } from '../../api/booking-guarantee.api';
import { isPendingVisitLimitError, isServiceAreaPausedError } from './customer-booking-create';

/** Said after a send the server may have saved; the retry carries the same key and the same choice. */
export const VISIT_SEND_UNCLEAR = 'Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không tạo trùng yêu cầu.';
/** Said after a send that got no answer at all; the retry carries the same key, so nothing is booked twice. */
export const VISIT_SEND_NO_ANSWER = 'Chưa xác nhận được kết quả gửi yêu cầu. Khi có mạng, bấm “Kiểm tra lại”: yêu cầu không bị gửi trùng.';

/**
 * After the create call itself failed: true when the visit may have been saved (5xx), false when the answer proves it was
 * not, null when it says nothing about it (no change). While true the guarantee choice stays as it was sent.
 */
export function visitMayExist(error: unknown): boolean | null {
  const status = Number((error as { response?: { status?: unknown } } | null)?.response?.status) || 0;
  if (status >= 500) return true;
  if ([400, 404, 422].includes(status)) return false;
  return isInspectionFeeConsentError(error) || guaranteeRefusal(error) || isServiceAreaPausedError(error) || isPendingVisitLimitError(error) ? false : null;
}

export async function sendVisit(args: {
  devices: VisitDeviceDraft[];
  addressId: string;
  schedule: BookingSchedule;
  note: string;
  idempotencyKey: string;
  aiSessionId?: string;
  inspectionFeeConsent?: InspectionFeeConsent;
  guaranteeConsent?: GuaranteeConsent;
  /** Called with the uploaded drafts so a retry reuses the ids already issued. */
  onUploaded?: (devices: VisitDeviceDraft[]) => void;
  /** Send through the saved draft (web "submit" of the draft): the draft is consumed with the visit. */
  draft?: { id: string; version: number; operationKey: string };
}): Promise<Pick<Visit, 'id' | 'leadBookingId'>> {
  const withUploads: VisitDeviceDraft[] = [];
  for (const device of args.devices) {
    const photos: VisitPhotoDraft[] = [];
    for (const photo of device.photos) {
      if (photo.uploadId) { photos.push(photo); continue; }
      const up = await mediaApi.uploadBookingPhoto({ uri: photo.uri, name: photo.name, type: photo.type });
      photos.push({ ...photo, uploadId: up.uploadId });
    }
    withUploads.push({ ...device, photos });
  }
  args.onUploaded?.(withUploads);
  const dto = buildVisitDto({ ...args, devices: withUploads });
  if (!args.draft) return visitGroupsApi.create(dto);
  const sent = await bookingDraftsApi.submit(args.draft.id, {
    expectedVersion: args.draft.version, operationKey: args.draft.operationKey, request: { kind: 'visit_group', data: dto },
  });
  if (!sent.visitGroupId) throw new Error('Chưa xác nhận được mã lượt sửa từ bản nháp.');
  return { id: sent.visitGroupId, leadBookingId: sent.bookingId ?? null };
}
