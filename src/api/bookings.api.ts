// src/api/bookings.api.ts
import apiClient from './client';
import { formatAddressText } from '../utils/vn-text';
import type { InspectionFeeConsent } from './inspection-fee.api';
import { readTechnicianGuarantee, type GuaranteeConsent, type TechnicianGuarantee } from './booking-guarantee.api';
import { CANDIDATES_TIMEOUT_MS } from '../constants/config';
import type { BookingDeviceAttributes } from './catalog-pricing.api';
import type { BookingSchedule } from '../utils/booking-session';

export const USER_UUID_REGEX =/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Why the technician list came back empty (`?diagnostics=1`, same four values as web). */
export type CandidateEmptyReason = 'BOOKING_LOCATION_MISSING' | 'OUTSIDE_COVERAGE' | 'TIME_UNAVAILABLE' | 'UNAVAILABLE';
const CANDIDATE_EMPTY_REASONS: readonly string[] = ['BOOKING_LOCATION_MISSING', 'OUTSIDE_COVERAGE', 'TIME_UNAVAILABLE', 'UNAVAILABLE'];

/** Keeps the reason only for an empty list and a value we know; anything else is the generic empty state. */
/** The customer's own address from the candidates meta, for the "technicians near you" map; null when absent or malformed. */
export function readCandidateCustomerLocation(body: unknown): { lat: number; lng: number } | null {
  const point = (body as { meta?: { customerLocation?: { lat?: unknown; lng?: unknown } } } | null)?.meta?.customerLocation;
  return typeof point?.lat === 'number' && Number.isFinite(point.lat) && typeof point.lng === 'number' && Number.isFinite(point.lng)
    ? { lat: point.lat, lng: point.lng } : null;
}

export function readCandidateEmptyReason(body: unknown, count: number): CandidateEmptyReason | null {
  if (count > 0 || !body || typeof body !== 'object') return null;
  const reason = (body as { meta?: { emptyReason?: unknown } }).meta?.emptyReason;
  return typeof reason === 'string' && CANDIDATE_EMPTY_REASONS.includes(reason) ? (reason as CandidateEmptyReason) : null;
}

function unwrap<T>(payload: { data: T } | T): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

/** Public facts of an invited technician; never a phone, an email or an address. */
export interface InvitedTechnician {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  ratingAverage: number | null;
  ratingCount: number;
  trades: string[];
}
export function readInvitedTechnician(value: unknown): InvitedTechnician | null {
  if (!value || typeof value !== 'object') return null;
  const t = value as Record<string, unknown>;
  const fullName = typeof t.fullName === 'string' ? t.fullName.trim() : '';
  if (!fullName) return null;
  return {
    id: typeof t.id === 'string' ? t.id : '', fullName,
    avatarUrl: typeof t.avatarUrl === 'string' && t.avatarUrl ? t.avatarUrl : null,
    ratingAverage: typeof t.ratingAverage === 'number' && Number.isFinite(t.ratingAverage) ? t.ratingAverage : null,
    ratingCount: typeof t.ratingCount === 'number' && Number.isInteger(t.ratingCount) && t.ratingCount > 0 ? t.ratingCount : 0,
    trades: Array.isArray(t.trades) ? t.trades.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [],
  };
}

export interface CustomerBookingInvitation {
  id: string;
  bookingId: string;
  /** User id of the invited technician (matches TechnicianCandidate.userId). */
  technicianId?: string;
  /** Who was invited, from the server; absent on an older one. */
  technician?: InvitedTechnician | null;
  priorityOrder: number;
  status: 'PENDING' | 'STANDBY' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED' | 'CANCELLED';
  invitedAt: string;
  expiresAt: string | null;
}

export interface BookingItem {
  id: string;
  customerId: string;
  /** Fee terms frozen when the customer agreed at booking; null when no fee applies. Read with readInspectionFeeTerms. */
  inspectionFeeTerms?: unknown;
  /** Customer: the optional guarantee of this booking. Read with readGuarantee. */
  guarantee?: unknown;
  /** Only bookings made from an AI chat have one; the technician who took the job reads it. */
  aiSummary?: AiBookingSummary | null;
  serviceOrderId?: string | null;
  /** Set when this booking is one device of a multi-device visit. */
  visitGroupId?: string | null;
  /** A visit can be moved once; the server counts it on each device. */
  rescheduleCount?: number;
  invitations?: CustomerBookingInvitation[] | null;
  serviceId: string;
  serviceName?: string;
  addressId: string;
  addressSummary?: string;
  description: string;
  preferredAt: string;
  urgency: 'LOW' | 'NORMAL' | 'HIGH' | 'EMERGENCY';
  status: 'PENDING' | 'MATCHING' | 'CONFIRMED' | 'CANCELLED' | 'SUBMITTED' | 'CLOSED' | 'MATCHED';
  preferredStartAt?: string;
  preferredEndAt?: string;
  /** scheduled = one session (sáng/chiều), urgent = tới ngay. */
  bookingMode?: 'scheduled' | 'urgent';
  slot?: BookingSlot | null;
  customerNote?: string | null;
  createdAt: string;
  mediaUrls?: string[];
  diagnosis?: {
    possibleIssues: string[];
    possibleCauses: string[];
    suggestedPriceMin: number;
    suggestedPriceMax: number;
    confidence: number;
  };
}

/** Exact server counts for the Activity tabs and their filters (`GET /bookings/my/activity-counts`). */
export interface ActivityCounts {
  repair: { all: number; in_progress: number; completed: number; cancelled: number };
  request: { all: number; no_technician: number; sent: number; cancelled: number };
}

export interface BookingsPage {
  data: BookingItem[];
  total: number;
}

function toPositiveInt(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export interface CreateBookingDto {
  serviceId: string;
  /** Required by the server while the inspection fee is on and the device is quoted on site. */
  inspectionFeeConsent?: InspectionFeeConsent;
  /** Only when the customer chose the optional guarantee. */
  guaranteeConsent?: GuaranteeConsent;
  addressId: string;
  /** Optional when the price is firm (fixed price or a confirmed catalog tier), as on the server. */
  description?: string;
  preferredStartAt: string;
  preferredEndAt: string;
  /** Session booking (web parity): the server takes the window from `date` + `slot`, or starts now when urgent. */
  mode?: 'scheduled' | 'urgent';
  date?: string;
  slot?: BookingSlot;
  customerNote?: string;
  quantity?: number;
  urgency: 'LOW' | 'NORMAL' | 'HIGH' | 'EMERGENCY';
  mediaUrls?: string[];
  photoUploadIds?: string[];
  aiDiagnosisId?: string;
  /** Session id from the assistant; the technician receives a summary of it. */
  aiSessionId?: string;
  /** P012: customer-reported device facts; the server validates them and derives the pricing snapshot itself. */
  deviceAttributes?: BookingDeviceAttributes;
  /** P012: approved variant code, sent only after the preview confirmed it with FIXED_PRICE. */
  selectedVariantCode?: string;
}

export interface TechnicianCandidate {
  id: string;
  technicianId?: string;
  userId: string;
  fullName: string;
  avatarUrl?: string;
  /** null while the technician has no reviews; never shown as a score. */
  averageRating: number | null;
  ratingCount: number;
  initialRating?: number | null;
  yearsExperience: number;
  reliabilityScore: number;
  distanceKm?: number;
  /** About 1 km (two decimals), for the map of technicians near the customer; never the exact place. */
  approxLocation?: { lat: number; lng: number } | null;
  /** Seconds from where the technician is based to the customer (MapTiler or an estimate; the five nearest only). */
  etaSeconds?: number | null;
  isAvailable: boolean;
  listedLaborPrice?: number | null;
  typicalWarrantyDays?: number;
  bio?: string | null;
  completedOrdersCount?: number;
  completionRate?: number;
}

export interface DiagnosisResult {
  id?: string;
  possibleProblems?: string[];
  possibleCauses?: string[];
  urgency?: string;
  estimatedCostMin?: number;
  estimatedCostMax?: number;
  suggestedServiceId?: string | null;
  suggestedServiceName?: string | null;
  confidence: number;
  isFallback?: boolean;
  disclaimer?: string;
  recommendedActions?: string[];
}

export interface TechnicianBookingPreview {
  id: string;
  province: string | null;
  district: string | null;
  serviceName: string | null;
  quantity: number;
  urgency: string;
  preferredStartAt: string | null;
  preferredEndAt: string | null;
  bookingMode?: 'scheduled' | 'urgent';
  slot?: BookingSlot | null;
  /** PO 18/10/2026: what the technician needs to decide before accepting; never the address or phone. */
  description?: string | null;
  aiSummary?: AiBookingSummary | null;
  media?: BookingMedia[];
  /** `fixed_price` (listed price) or `inspection_required` (quote after checking). */
  pricingMode?: string | null;
  fixedUnitPrice?: number | null;
  /** A coarse band, never an exact distance: {0,1}, {1,3} ... {40,null}. */
  distanceBand?: { minKm: number; maxKm: number | null } | null;
}

export interface AiBookingSummary {
  deviceName?: string | null;
  customerText?: string | null;
  suspectedFaults?: string[];
  suggestedActions?: string[];
  conclusion?: string | null;
  priceMin?: number | null;
  priceMax?: number | null;
  recommendedServiceName?: string | null;
  /** What the customer already tried, ruled out or suspects. */
  notes?: string[];
}

export interface BookingMedia {
  id: string;
  url: string | null;
  isPrivate: boolean;
  mimeType: string;
}

const finiteOrNull = (v: unknown): number | null => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);

function previewBand(v: unknown): TechnicianBookingPreview['distanceBand'] {
  if (!v || typeof v !== 'object') return null;
  const { minKm, maxKm } = v as { minKm?: unknown; maxKm?: unknown };
  const min = finiteOrNull(minKm);
  const max = maxKm === null ? null : finiteOrNull(maxKm);
  return min == null || min < 0 || (max != null && max <= min) || (maxKm !== null && max == null) ? null : { minKm: min, maxKm: max };
}

/** Keeps only media with the shape the viewer relies on; a private item never carries a url. */
function previewMedia(v: unknown): BookingMedia[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((m) => {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id.trim() || typeof m.mimeType !== 'string'
      || typeof m.isPrivate !== 'boolean' || (m.url !== null && typeof m.url !== 'string')) return [];
    return [{ id: m.id, url: m.isPrivate ? null : m.url, isPrivate: m.isPrivate, mimeType: m.mimeType }];
  });
}

const normalizePreview = (booking: TechnicianBookingPreview): TechnicianBookingPreview => ({

  id: booking.id,

  province: booking.province,

  district: booking.district,

  serviceName: booking.serviceName,

  quantity: booking.quantity,

  urgency: booking.urgency,

  preferredStartAt: booking.preferredStartAt,

  preferredEndAt: booking.preferredEndAt,

  bookingMode: booking.bookingMode,

  slot: booking.slot,

  description: typeof booking.description === 'string' && booking.description.trim() ? booking.description : null,

  aiSummary: booking.aiSummary && typeof booking.aiSummary === 'object' ? booking.aiSummary : null,

  media: previewMedia(booking.media),

  pricingMode: typeof booking.pricingMode === 'string' ? booking.pricingMode : null,

  fixedUnitPrice: finiteOrNull(booking.fixedUnitPrice),

  distanceBand: previewBand(booking.distanceBand),

});



export interface InvitationItem extends TechnicianGuarantee {
  id: string;
  bookingId: string;
  booking?: TechnicianBookingPreview;
  /** Every device of a multi-device visit (more than one); accepting takes them all. */
  visitDevices?: { sequence: number; deviceLabel: string | null; booking: TechnicianBookingPreview }[];
  priorityOrder: number;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';
  invitedAt: string;
  expiresAt: string | null;
  /** Technician only: the server flags this customer as high risk (only `true` is kept). */
  customerHighRisk?: true;
  /** The technician may call or message the customer before accepting; no phone number is in the list. */
  contactAvailable?: true;
}

type RawBooking = BookingItem & {
  service?: { name: string };
  serviceNameSnapshot?: string;
  addressTextSnapshot?: string;
  media?: { url: string }[];
};

/** Backend urgency is low | medium | high | critical; the app labels LOW | NORMAL | HIGH | EMERGENCY. */
export const toBookingUrgency = (value: string | undefined): BookingItem['urgency'] => {
  const upper = value?.toUpperCase();
  if (upper === 'CRITICAL') return 'EMERGENCY';
  if (upper === 'MEDIUM') return 'NORMAL';
  return upper as BookingItem['urgency'];
};

export const normalizeBooking = (booking: RawBooking): BookingItem => ({
  ...booking,
  serviceName: booking.serviceNameSnapshot || booking.service?.name,
  addressSummary: booking.addressTextSnapshot ? formatAddressText([booking.addressTextSnapshot]) : booking.addressTextSnapshot,
  preferredAt: booking.preferredStartAt || booking.preferredAt,
  status: booking.status?.toUpperCase() as BookingItem['status'],
  urgency: toBookingUrgency(booking.urgency),
  invitations: booking.invitations?.map((invitation) => ({
    ...invitation,
    status: invitation.status?.toUpperCase() as CustomerBookingInvitation['status'],
    ...(invitation.technician !== undefined ? { technician: readInvitedTechnician(invitation.technician) } : {}),
  })) ?? booking.invitations,
  mediaUrls: booking.mediaUrls?.length
    ? booking.mediaUrls
    : booking.media?.map((m) => m.url) || [],
});

export type BookingSlot = 'morning' | 'afternoon' | 'evening';

export interface SessionOption {
  date: string;
  slot: BookingSlot;
  label: string;
  available: boolean;
  reason: string | null;
}

export interface RepairFailureRebookDto {
  idempotencyKey: string;
  addressId: string;
  date: string;
  slot: BookingSlot;
  customerNote?: string;
  /** A failed repair names its source by `sourceIncidentId`, an interruption by `sourceCaseId`. */
  items: { sourceBookingId: string; sourceIncidentId?: string; sourceCaseId?: string; selectedVariantCode?: string; description?: string }[];
}

export const bookingsApi = {
  /** Next 14 days of sessions; with `previous` it tells whether the former technician is free in each. */
  async availableSessions(bookingId: string, previous = false): Promise<{ technicianId: string | null; sessions: SessionOption[] }> {
    const res = await apiClient.get(`/bookings/${bookingId}/available-slots`, {
      params: { days: 14, ...(previous ? { previous: 1 } : {}) },
    });
    const data = unwrap<{ technicianId?: string | null; sessions?: SessionOption[] }>(res.data);
    return { technicianId: data?.technicianId ?? null, sessions: data?.sessions ?? [] };
  },

  /** New booking with the same service and address; the former technician is invited when free. */
  async rebook(
    bookingId: string,
    dto: { date: string; slot: BookingSlot; customerNote?: string },
  ): Promise<{ booking: BookingItem; previousTechnicianInvited: boolean }> {
    const res = await apiClient.post(`/bookings/${bookingId}/rebook`, { mode: 'scheduled', ...dto });
    const { previousTechnicianInvited, ...booking } = unwrap<RawBooking & { previousTechnicianInvited?: boolean }>(res.data);
    return { booking: normalizeBooking(booking), previousTechnicianInvited: previousTechnicianInvited === true };
  },

  /** The failed devices of a visit, read back as a draft for a fresh booking (customer only). */
  async getRepairFailureDraft(anchorBookingId: string): Promise<unknown> {
    const res = await apiClient.get(`/bookings/${encodeURIComponent(anchorBookingId)}/repair-failure-draft`);
    return unwrap<unknown>(res.data);
  },

  /** The interrupted devices a manager closed, read back as a draft for a fresh booking (customer only). */
  async getInterruptionDraft(anchorBookingId: string, sourceBookingIds?: string[]): Promise<unknown> {
    // Without a list the server offers every stopped device of the visit; with one it must contain the anchor.
    const res = await apiClient.get(`/bookings/${encodeURIComponent(anchorBookingId)}/interruption-draft`,
      sourceBookingIds ? { params: { sourceBookingIds: sourceBookingIds.join(',') } } : undefined);
    return unwrap<unknown>(res.data);
  },

  /** A fresh booking or visit from interrupted devices; the previous technician is left out of the new matching. */
  async confirmInterruptionRebook(anchorBookingId: string, dto: RepairFailureRebookDto): Promise<unknown> {
    const res = await apiClient.post(`/bookings/${encodeURIComponent(anchorBookingId)}/interruption-rebook`, dto);
    return unwrap<unknown>(res.data);
  },

  /** One fresh booking (one device) or visit (two or three) from verified failed repairs; the key makes a retry safe. */
  async confirmRepairFailureRebook(anchorBookingId: string, dto: RepairFailureRebookDto): Promise<unknown> {
    const res = await apiClient.post(`/bookings/${encodeURIComponent(anchorBookingId)}/repair-failure-rebook`, dto);
    return unwrap<unknown>(res.data);
  },

  async createBooking(dto: CreateBookingDto): Promise<BookingItem> {
    const urgencyMap: Record<string, string> = {
      LOW: 'low',
      NORMAL: 'medium',
      HIGH: 'high',
      EMERGENCY: 'critical',
    };
    const body = { ...dto, urgency: urgencyMap[dto.urgency] || dto.urgency };
    const res = await apiClient.post('/bookings', body);
    return normalizeBooking(unwrap<RawBooking>(res.data));
  },

  async getMyBookings(): Promise<BookingItem[]> {
    const res = await apiClient.get('/bookings/my');
    return unwrap<RawBooking[]>(res.data).map(normalizeBooking);
  },

  /** `excludeVisitGroups` must match the lists the counts sit on, or a tab counts devices its list does not show. */
  async getActivityCounts(options: { excludeVisitGroups?: boolean } = {}): Promise<ActivityCounts> {
    const res = options.excludeVisitGroups
      ? await apiClient.get('/bookings/my/activity-counts', { params: { excludeVisitGroups: 'true' } })
      : await apiClient.get('/bookings/my/activity-counts');
    const data = unwrap<{ repair?: Record<string, unknown>; request?: Record<string, unknown> }>(res.data);
    const n = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
    const repair = { in_progress: n(data?.repair?.in_progress), completed: n(data?.repair?.completed), cancelled: n(data?.repair?.cancelled) };
    const request = { no_technician: n(data?.request?.no_technician), sent: n(data?.request?.sent), cancelled: n(data?.request?.cancelled) };
    return {
      repair: { all: repair.in_progress + repair.completed + repair.cancelled, ...repair },
      request: { all: request.no_technician + request.sent + request.cancelled, ...request },
    };
  },

  /**
   * `excludeVisitGroups` leaves out devices of a multi-device visit; those are listed by `visitGroupsApi`.
   * `search` matches the service or the description on the server, accents ignored (at most 100 characters).
   * `withoutOrder` keeps only requests that never became a repair order.
   */
  async getMyBookingsPage(
    page = 1, pageSize = 20, options: { excludeVisitGroups?: boolean; search?: string; withoutOrder?: boolean } = {},
  ): Promise<BookingsPage> {
    const safePage = toPositiveInt(page, 1);
    const safePageSize = Math.min(toPositiveInt(pageSize, 20), 100);
    const res = await apiClient.get('/bookings/my', {
      params: {
        page: safePage, pageSize: safePageSize,
        ...(options.excludeVisitGroups ? { excludeVisitGroups: 'true' } : {}),
        ...(options.search ? { search: options.search } : {}),
        ...(options.withoutOrder ? { withoutOrder: 'true' } : {}),
      },
    });
    const body: unknown = res.data;
    const envelope = !Array.isArray(body) && body !== null && typeof body === 'object'
      ? body as { data?: unknown; meta?: { total?: unknown } }
      : undefined;
    const rows = Array.isArray(body)
      ? body as RawBooking[]
      : Array.isArray(envelope?.data) ? envelope.data as RawBooking[] : null;
    if (rows === null) throw new Error('Invalid bookings page response');
    const total = typeof envelope?.meta?.total === 'number' && envelope.meta.total >= 0
      ? envelope.meta.total : rows.length;
    return { data: rows.map(normalizeBooking), total };
  },

  async getBooking(id: string): Promise<BookingItem> {
    const res = await apiClient.get(`/bookings/${id}`);
    return normalizeBooking(unwrap<RawBooking>(res.data));
  },

  async diagnoseAI(dto: {
    description: string;
    serviceId?: string;
    imageUrl?: string;
    images?: string[];
    categoryHint?: string;
  }): Promise<DiagnosisResult> {
    const res = await apiClient.post('/ai/diagnoses', dto);
    return unwrap<DiagnosisResult>(res.data);
  },

  async getCandidates(
    bookingId: string,
    onEmptyReason?: (reason: CandidateEmptyReason | null) => void,
    onCustomerLocation?: (location: { lat: number; lng: number } | null) => void,
  ): Promise<TechnicianCandidate[]> {
    const res = await apiClient.get(
      `/bookings/${bookingId}/technician-candidates`,
      { timeout: CANDIDATES_TIMEOUT_MS, params: { diagnostics: 1 } },
    );
    const candidates = unwrap<TechnicianCandidate[]>(res.data);
    onEmptyReason?.(readCandidateEmptyReason(res.data, candidates.length));
    onCustomerLocation?.(readCandidateCustomerLocation(res.data));
    return candidates.map((candidate) => {
      // Backend exposes both IDs. Only the User ID is valid in a shortlist.
      if (!candidate.userId || !USER_UUID_REGEX.test(candidate.userId)) {
        throw new Error('Candidate is missing a valid technician User ID');
      }
      return { ...candidate, id: candidate.userId };
    });
  },

  async sendShortlist(
    bookingId: string,
    technicianUserIds: readonly [string] | readonly [string, string],
  ): Promise<void> {
    if (!Array.isArray(technicianUserIds)
      || technicianUserIds.length < 1
      || technicianUserIds.length > 2
      || new Set(technicianUserIds).size !== technicianUserIds.length
      || !technicianUserIds.every((id) => typeof id === 'string' && USER_UUID_REGEX.test(id))) {
      throw new Error('Select 1 or 2 different technicians in priority order');
    }
    // Preserve priority order: the Backend decides invitation activation and acceptance.
    await apiClient.post(`/bookings/${bookingId}/shortlist`, { technicianIds: [...technicianUserIds] });
  },
  async getMyInvitations(): Promise<InvitationItem[]> {
    const res = await apiClient.get('/invitations/my');
    const invitations = unwrap<InvitationItem[]>(res.data);
    return invitations.map((inv) => {
      // A visit of several devices lists every device; they are taken together on Accept.
      const visitDevices = (Array.isArray(inv.visitDevices) ? inv.visitDevices : [])
        .filter((d) => d && d.booking && typeof d.sequence === 'number')
        .map((d) => ({ sequence: d.sequence, deviceLabel: d.deviceLabel ?? null, booking: normalizePreview(d.booking) }));
      return {
      id: inv.id,
      bookingId: inv.bookingId,
      priorityOrder: inv.priorityOrder,
      status: inv.status?.toUpperCase() as InvitationItem['status'],
      invitedAt: inv.invitedAt,
      expiresAt: inv.expiresAt ?? null,
      // Allowlist: a live invitation never exposes a full Booking or private customer media.
      booking: inv.booking ? normalizePreview(inv.booking) : undefined,
      ...(visitDevices.length > 1 ? { visitDevices } : {}),
      // The flag may sit on the invitation or on its booking preview; only an explicit true is kept.
      ...((inv as { customerHighRisk?: unknown }).customerHighRisk === true
        || (inv.booking as { customerHighRisk?: unknown } | undefined)?.customerHighRisk === true ? { customerHighRisk: true as const } : {}),
      ...readTechnicianGuarantee(inv, inv.booking),
      ...((inv as { contactAvailable?: unknown }).contactAvailable === true ? { contactAvailable: true as const } : {}),
      };
    });
  },
  /** The customer's phone for one call before accepting. Only on an explicit tap; the caller must not store it. Null = the customer has no number. */
  async getInvitationContact(id: string): Promise<{ customerName: string | null; phone: string | null }> {
    const data = unwrap<{ customerName?: unknown; phone?: unknown } | undefined>((await apiClient.post(`/invitations/${id}/contact`)).data);
    if (!data || typeof data !== 'object' || !('phone' in data)) throw new Error('Chưa đọc được thông tin liên hệ.');
    return { customerName: typeof data.customerName === 'string' ? data.customerName : null, phone: typeof data.phone === 'string' && data.phone.trim() ? data.phone.trim() : null };
  },
  /** The chat with the customer before accepting. It creates no order and accepts nothing. */
  async openInvitationConversation(id: string): Promise<string> {
    const data = unwrap<{ conversationId?: unknown } | undefined>((await apiClient.post(`/invitations/${id}/conversation`)).data);
    if (typeof data?.conversationId !== 'string' || !data.conversationId) throw new Error('Chưa mở được cuộc trò chuyện.');
    return data.conversationId;
  },
  async respondInvitation(
    id: string,
    action: 'ACCEPT' | 'DECLINE',
  ): Promise<{ serviceOrder?: { id: string } }> {
    const res = await apiClient.post(`/invitations/${id}/respond`, { action });
    return unwrap(res.data);
  },

  /** Gives the pending invitations of a matching booking more time (same rule as the web). */
  async extendMatching(bookingId: string): Promise<{ expiresAt: string; extendedInvitationCount: number }> {
    const res = await apiClient.post(`/bookings/${bookingId}/matching/extend`);
    const data = unwrap<{ bookingId?: string; expiresAt?: string; extendedInvitationCount?: number }>(res.data);
    if (!data || data.bookingId !== bookingId || typeof data.expiresAt !== 'string' || !Number.isFinite(Date.parse(data.expiresAt))
      || typeof data.extendedInvitationCount !== 'number' || data.extendedInvitationCount < 1) {
      throw new Error('Invalid matching extension response');
    }
    return { expiresAt: data.expiresAt, extendedInvitationCount: data.extendedInvitationCount };
  },

  async cancelBooking(id: string, reason: string): Promise<BookingItem> {
    const res = await apiClient.post(`/bookings/${id}/cancel`, { reason });
    return normalizeBooking(unwrap<RawBooking>(res.data));
  },

  /** Moves a booking to another session; the server turns it into the arrival window, as on the web. It refuses "tới ngay". */
  async reschedule(id: string, schedule: Extract<BookingSchedule, { mode: 'scheduled' }>): Promise<BookingItem> {
    const res = await apiClient.patch(`/bookings/${id}/schedule`, schedule);
    return normalizeBooking(unwrap<RawBooking>(res.data));
  },

  /**
   * Changes only the description. The booking's own window goes back unchanged (never `date` + `slot`: the server turns
   * those into a new window once an evening session has begun, which would cancel the invitations and use up the one move).
   */
  async updateDescription(booking: Pick<BookingItem, 'id' | 'preferredStartAt' | 'preferredEndAt'>, description: string): Promise<BookingItem> {
    const res = await apiClient.patch(`/bookings/${booking.id}/schedule`, {
      preferredStartAt: booking.preferredStartAt, preferredEndAt: booking.preferredEndAt, description,
    });
    return normalizeBooking(unwrap<RawBooking>(res.data));
  },

  async attachMedia(
    bookingId: string,
    url: string,
    mimeType?: string,
  ): Promise<void> {
    await apiClient.post(`/bookings/${bookingId}/media`, { url, mimeType });
  },
};
