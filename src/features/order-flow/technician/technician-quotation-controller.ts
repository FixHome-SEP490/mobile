import {
  isHistoricalOrder,
  type CreateQuotationPayload,
  type CreateQuotationItem,
  type PartDeclarationInput,
} from '../../../api/orders.api';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { sameOrderSession, type OrderSessionKey, type OrderResourceKind } from '../domain/order-session.types';
import { createOrderCommandAdapter, type CommandReadbackVerdict } from '../runtime/order-controller-adapters';
import type { OrderCommandJournal, OrderCommandMarker, OrderCommandOperation } from '../runtime/order-command-journal';
import type { OrderReadCoordinator } from '../runtime/order-read-coordinator';

export const QUOTE_DESCRIPTION_MAX = 2000;
export const QUOTE_QUANTITY_MIN = 1;
export const QUOTE_QUANTITY_MAX = 1000;
export const QUOTE_UNIT_PRICE_MIN = 0;
export const QUOTE_UNIT_PRICE_MAX = 999999999;
export const QUOTE_NOTE_MAX = 5000;
export const QUOTE_MIN_ITEMS = 1;
export const QUOTE_MAX_ITEMS = 100;
export const LABOR_WARRANTY_DAYS_MIN = 0;
/** #417: the server's labour warranty ceiling (config warranty.max_days, 365 by default); it refuses more. */
export const LABOR_WARRANTY_DAYS_MAX = 365;

export const LABOR_WARRANTY_DAYS_DEFAULT = 365;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isValidUuid(id: unknown): id is string {
  return typeof id === 'string' && UUID_REGEX.test(id.trim());
}

function parseSafeInteger(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isSafeInteger(val) ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) ? num : null;
  }
  return null;
}

export const PART_DECL_MAX_ITEMS = 20;
export const PART_DECL_NAME_MAX = 200;
export const PART_DECL_BRAND_MAX = 200;
export const PART_DECL_QTY_MIN = 1;
export const PART_DECL_QTY_MAX = 100;
export const PART_DECL_PRICE_MAX = 999999999;
export const PART_DECL_NOTE_MAX = 1000;

function validatePartDeclarations(rawParts: unknown): PartDeclarationInput[] | undefined {
  if (rawParts === undefined || rawParts === null) return undefined;
  if (!Array.isArray(rawParts)) {
    throw new Error('Danh sách linh kiện phải là một mảng.');
  }
  if (rawParts.length > PART_DECL_MAX_ITEMS) {
    throw new Error(`Số lượng linh kiện tối đa ${PART_DECL_MAX_ITEMS}.`);
  }
  if (rawParts.length === 0) return undefined;

  return rawParts.map((partRaw, index) => {
    if (!partRaw || typeof partRaw !== 'object' || Array.isArray(partRaw)) {
      throw new Error(`Linh kiện thứ ${index + 1} không hợp lệ.`);
    }
    const p = partRaw as Record<string, unknown>;
    if (typeof p.name !== 'string' || !p.name.trim()) {
      throw new Error(`Linh kiện thứ ${index + 1} chưa có tên.`);
    }
    const name = p.name.trim();
    if (name.length > PART_DECL_NAME_MAX) {
      throw new Error(`Tên linh kiện thứ ${index + 1} tối đa ${PART_DECL_NAME_MAX} ký tự.`);
    }

    let brandModel: string | undefined;
    if (p.brandModel !== undefined && p.brandModel !== null) {
      if (typeof p.brandModel !== 'string') throw new Error(`Hãng/model linh kiện thứ ${index + 1} không hợp lệ.`);
      const trimmedBrand = p.brandModel.trim();
      if (trimmedBrand.length > PART_DECL_BRAND_MAX) {
        throw new Error(`Hãng/model linh kiện thứ ${index + 1} tối đa ${PART_DECL_BRAND_MAX} ký tự.`);
      }
      if (trimmedBrand) brandModel = trimmedBrand;
    }

    const quantity = parseSafeInteger(p.quantity);
    if (quantity === null || quantity < PART_DECL_QTY_MIN || quantity > PART_DECL_QTY_MAX) {
      throw new Error(`Số lượng linh kiện thứ ${index + 1} phải từ ${PART_DECL_QTY_MIN} đến ${PART_DECL_QTY_MAX}.`);
    }

    if (p.source !== 'technician_bought' && p.source !== 'customer_supplied') {
      throw new Error(`Nguồn linh kiện thứ ${index + 1} không hợp lệ.`);
    }

    const referencePriceVnd = parseSafeInteger(p.referencePriceVnd);
    if (referencePriceVnd === null || referencePriceVnd < 0 || referencePriceVnd > PART_DECL_PRICE_MAX) {
      throw new Error(`Thành tiền linh kiện thứ ${index + 1} phải từ 0 đến ${PART_DECL_PRICE_MAX}đ.`);
    }

    let warrantyDays: number | undefined;
    if (p.source === 'technician_bought') {
      const days = parseSafeInteger(p.warrantyDays);
      if (days === null || days < 0 || days > 3650) {
        throw new Error(`Hãy ghi số ngày bảo hành linh kiện thứ ${index + 1} (0 nếu không bảo hành, tối đa 3650).`);
      }
      warrantyDays = days;
    }

    let note: string | undefined;
    if (p.note !== undefined && p.note !== null) {
      if (typeof p.note !== 'string') throw new Error(`Ghi chú linh kiện thứ ${index + 1} không hợp lệ.`);
      const trimmedNote = p.note.trim();
      if (trimmedNote.length > PART_DECL_NOTE_MAX) {
        throw new Error(`Ghi chú linh kiện thứ ${index + 1} tối đa ${PART_DECL_NOTE_MAX} ký tự.`);
      }
      if (trimmedNote) note = trimmedNote;
    }

    return {
      name,
      ...(brandModel ? { brandModel } : {}),
      quantity,
      source: p.source,
      referencePriceVnd,
      ...(warrantyDays !== undefined ? { warrantyDays } : {}),
      ...(note ? { note } : {}),
    };
  });
}

/** #408: a quotation needs a labour line; the server refuses one with parts only ("At least one cost item required"). */
export const QUOTE_NEEDS_LABOR_MESSAGE = 'Báo giá cần ít nhất một hạng mục tiền công. Linh kiện chỉ khai báo kèm theo tiền công.';

/**
 * `allowPartsOnly`: only an extra request may carry parts without labour (PO 21/12/2026); a quotation never does (#408).
 */
export function validateQuotationPayload(payload: unknown, options: { allowPartsOnly?: boolean } = {}): CreateQuotationPayload {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Dữ liệu báo giá không hợp lệ.');
  }
  const raw = payload as Record<string, unknown>;
  if (!Array.isArray(raw.items)) {
    throw new Error('Danh sách hạng mục phải là một mảng.');
  }
  // An extra request may carry parts only (PO 21/12/2026); a quotation must keep a labour line (#408).
  const withParts = raw.items.length === 0 && Array.isArray(raw.partDeclarations) && raw.partDeclarations.length > 0;
  if (withParts && !options.allowPartsOnly) throw new Error(QUOTE_NEEDS_LABOR_MESSAGE);
  const partsOnly = withParts && options.allowPartsOnly === true;

  if (!partsOnly && (raw.items.length < QUOTE_MIN_ITEMS || raw.items.length > QUOTE_MAX_ITEMS)) {
    throw new Error(`Số lượng hạng mục báo giá phải từ ${QUOTE_MIN_ITEMS} đến ${QUOTE_MAX_ITEMS}.`);
  }

  let note: string | undefined;
  if (raw.note !== undefined && raw.note !== null) {
    if (typeof raw.note !== 'string') throw new Error('Ghi chú phải là chuỗi văn bản.');
    const trimmedNote = raw.note.trim();
    if (trimmedNote.length > QUOTE_NOTE_MAX) {
      throw new Error(`Ghi chú không được vượt quá ${QUOTE_NOTE_MAX} ký tự.`);
    }
    note = trimmedNote.length > 0 ? trimmedNote : undefined;
  }

  const items: CreateQuotationItem[] = raw.items.map((itemRaw, index) => {
    if (!itemRaw || typeof itemRaw !== 'object') {
      throw new Error(`Hạng mục thứ ${index + 1} không hợp lệ.`);
    }
    const item = itemRaw as Record<string, unknown>;
    if (typeof item.description !== 'string' || !item.description.trim()) {
      throw new Error(`Hạng mục thứ ${index + 1} chưa có mô tả.`);
    }
    const description = item.description.trim();
    if (description.length > QUOTE_DESCRIPTION_MAX) {
      throw new Error(`Mô tả hạng mục thứ ${index + 1} không được vượt quá ${QUOTE_DESCRIPTION_MAX} ký tự.`);
    }

    const quantity = parseSafeInteger(item.quantity);
    if (quantity === null || quantity < QUOTE_QUANTITY_MIN || quantity > QUOTE_QUANTITY_MAX) {
      throw new Error(`Số lượng hạng mục thứ ${index + 1} phải là số nguyên từ ${QUOTE_QUANTITY_MIN} đến ${QUOTE_QUANTITY_MAX}.`);
    }

    const unitPrice = parseSafeInteger(item.unitPrice);
    if (unitPrice === null || unitPrice < QUOTE_UNIT_PRICE_MIN || unitPrice > QUOTE_UNIT_PRICE_MAX) {
      throw new Error(`Đơn giá hạng mục thứ ${index + 1} phải là số nguyên từ ${QUOTE_UNIT_PRICE_MIN} đến ${QUOTE_UNIT_PRICE_MAX}đ.`);
    }

    const itemType = String(item.type ?? '').toLowerCase();
    if (itemType === 'labor') {
      let warrantyDays: number | undefined;
      if (item.warrantyDays !== undefined && item.warrantyDays !== null) {
        const wDays = parseSafeInteger(item.warrantyDays);
        if (wDays === null || wDays < LABOR_WARRANTY_DAYS_MIN || wDays > LABOR_WARRANTY_DAYS_MAX) {
          throw new Error(`Số ngày bảo hành công thợ phải từ ${LABOR_WARRANTY_DAYS_MIN} đến ${LABOR_WARRANTY_DAYS_MAX}.`);
        }
        warrantyDays = wDays;
      }
      const serviceId = typeof item.serviceId === 'string' && isValidUuid(item.serviceId) ? item.serviceId.trim() : undefined;
      const variantCode = serviceId && typeof item.variantCode === 'string' && item.variantCode ? item.variantCode : undefined;
      return {
        type: 'labor',
        description,
        quantity,
        unitPrice,
        ...(warrantyDays !== undefined ? { warrantyDays } : {}),
        ...(serviceId ? { serviceId, ...(variantCode ? { variantCode } : {}) } : {}),
      };
    }

    throw new Error(`Loại hạng mục '${itemType}' ở hạng mục ${index + 1} không hợp lệ. Báo giá chỉ gồm công thợ (labor).`);
  });

  const partDeclarations = validatePartDeclarations(raw.partDeclarations);
  return { items, ...(note ? { note } : {}), ...(partDeclarations ? { partDeclarations } : {}) };
}

export interface TechnicianQuotationTarget {
  orderId: string;
  technicianId: string;
  orderStatus: string;
  pricingMode: string;
}

export interface TechnicianQuotationState {
  phase: 'idle' | 'submitting' | 'verifying' | 'unknown' | 'denied' | 'resolved';
  operation?: OrderCommandOperation;
  message: string | null;
  deniedCode?: string | null;
  confirmDraft: {
    owner: string;
    payload: CreateQuotationPayload;
    target: TechnicianQuotationTarget;
  } | null;
  createdQuotationId?: string;
}

export interface TechnicianQuotationTransport {
  createQuotation: (orderId: string, payload: CreateQuotationPayload) => Promise<unknown>;
  getQuotation?: (id: string) => Promise<unknown>;
}

export interface TechnicianQuotationDependencies {
  coordinator: OrderReadCoordinator;
  journal: OrderCommandJournal;
  transport: TechnicianQuotationTransport;
  getKey: () => OrderSessionKey | null;
  isActive: () => boolean;
  newIntentId: () => string;
  now?: () => number;
}

/** The server answered and said no (not auth, timeout or 5xx): the command had no effect, so its own message is the answer. */
function serverRejection(error: unknown): { message: string; code: string | null } | null {
  const response = (error as { response?: { status?: number; data?: { message?: unknown; error?: { code?: unknown } } } } | null)?.response;
  if (!response || ![400, 403, 404, 409, 422].includes(Number(response.status))) return null;
  const code = typeof response.data?.error?.code === 'string' ? response.data.error.code : null;
  const mapped = extractApiErrorMessage(error, '');
  if (mapped) return { message: mapped, code };
  const message = response.data?.message;
  const text = Array.isArray(message) ? message.filter(m => typeof m === 'string').join(' ') : message;
  return {
    message: typeof text === 'string' && text.trim() ? text.trim() : 'Máy chủ không chấp nhận báo giá này. Hãy kiểm tra lại nội dung.',
    code,
  };
}
/** A send this old that left no id and no quote of yours on the order never reached the server. */
const STALE_SEND_MS = 120_000;
const unknownMessage = 'Kết quả tạo báo giá chưa xác định. Không gửi lại; hãy kiểm tra từ hệ thống hoặc liên hệ hỗ trợ.';

export function createTechnicianQuotationController(deps: TechnicianQuotationDependencies) {
  let state: TechnicianQuotationState = { phase: 'idle', message: null, confirmDraft: null };
  let busy = false;
  const listeners = new Set<() => void>();
  const publish = (next: TechnicianQuotationState) => {
    state = next;
    listeners.forEach(fn => fn());
  };

  const sameKey = (key: OrderSessionKey) =>
    deps.isActive() &&
    sameOrderSession(deps.getKey(), key) &&
    sameOrderSession(deps.coordinator.getSnapshot()?.key ?? null, key);

  const currentOrder = (key: OrderSessionKey) => {
    const s = deps.coordinator.getSnapshot();
    return sameKey(key) &&
      key.role === 'technician' &&
      s?.access === 'current' &&
      s.order.status === 'ready' &&
      !isHistoricalOrder(s.order.data) &&
      s.order.data.id === key.serviceOrderId &&
      s.order.data.technician?.id === key.userId
      ? s.order.data
      : null;
  };

  const currentQuotations = (key: OrderSessionKey) => {
    const s = deps.coordinator.getSnapshot();
    return currentOrder(key) && s?.resources.quotations.status === 'ready'
      ? s.resources.quotations.data.filter(q => q.serviceOrderId === key.serviceOrderId)
      : null;
  };

  function allowed(key: OrderSessionKey): boolean {
    const order = currentOrder(key);
    if (!order || order.completionRequestedAt) return false;
    if (order.status !== 'EN_ROUTE') return false;
    if (order.arrivalVerified !== true) return false;
    if (String(order.pricingMode ?? '').toUpperCase() !== 'INSPECTION_REQUIRED') return false;
    const s = deps.coordinator.getSnapshot();
    if (s?.resources.quotations.status !== 'ready') return false;
    const quotes = currentQuotations(key);
    if (!quotes || quotes.some(q => String(q.status).toUpperCase() === 'APPROVED')) return false;
    return true;
  }

  async function refresh(key: OrderSessionKey, resources: OrderResourceKind[] = ['quotations']) {
    await deps.coordinator.refreshOrderSession(key, 'command-readback');
    if (!currentOrder(key)) return;
    await Promise.all(
      resources
        .filter(kind => deps.coordinator.getSnapshot()?.resources[kind].status === 'unloaded')
        .map(kind => deps.coordinator.loadResource(key, kind)),
    );
  }

  async function checkVerdict(key: OrderSessionKey, marker: OrderCommandMarker): Promise<CommandReadbackVerdict> {
    if (!marker.resultEntityId) {
      // Timeout lost ID cannot correlate by time, content, or max version. The only proof of "never created" is
      // a long-past send while the order has no quote of this technician at all.
      const own = currentQuotations(key);
      if (own && !own.some(q => q.technicianId === key.userId) && Date.now() - marker.dispatchedAt > STALE_SEND_MS) return 'failed-known';
      return 'unresolved';
    }
    const order = currentOrder(key);
    if (!order || order.technician?.id !== key.userId) return 'unresolved';

    let targetQuote: { id: string; serviceOrderId: string; technicianId?: string; version?: number; status: string } | null = null;
    if (deps.transport.getQuotation) {
      try {
        const raw = await deps.transport.getQuotation(marker.resultEntityId);
        if (raw && typeof raw === 'object') {
          const r = ('data' in raw && (raw as { data: any }).data) ? (raw as { data: any }).data : raw;
          if (
            r &&
            typeof r === 'object' &&
            r.id === marker.resultEntityId &&
            r.serviceOrderId === key.serviceOrderId &&
            r.technicianId === key.userId
          ) {
            targetQuote = {
              id: r.id,
              serviceOrderId: r.serviceOrderId,
              technicianId: r.technicianId,
              version: r.version,
              status: String(r.status ?? '').toUpperCase(),
            };
          }
        }
      } catch {
        return 'unresolved';
      }
    }

    if (!targetQuote) {
      const quotes = currentQuotations(key);
      if (!quotes) return 'unresolved';
      const match = quotes.find(
        q => q.id === marker.resultEntityId && q.serviceOrderId === key.serviceOrderId && q.technicianId === key.userId,
      );
      if (match) {
        targetQuote = match;
      }
    }

    if (!targetQuote) return 'unresolved';

    if (typeof targetQuote.version !== 'number' || !Number.isSafeInteger(targetQuote.version) || targetQuote.version < 1) {
      return 'unresolved';
    }

    const validStatuses = ['SENT', 'DRAFT', 'APPROVED', 'SUPERSEDED'];
    const st = String(targetQuote.status).toUpperCase();
    if (!validStatuses.includes(st)) {
      return 'unresolved';
    }

    // SUPERSEDED with the exact durable resultEntityId still proves the known
    // creation was recorded (a newer version superseded it). Resolve the
    // creation marker; screens display the actual current/history scope and
    // never claim the superseded quote is active.

    return 'resolved';
  }

  return {
    getState: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },

    confirm(payload: unknown): boolean {
      const key = deps.getKey();
      if (!key || busy || !sameKey(key)) return false;
      const order = currentOrder(key);
      if (!order || !allowed(key)) {
        publish({
          ...state,
          phase: 'denied',
          message: 'Đơn hiện tại chưa đủ điều kiện tạo báo giá.',
          confirmDraft: null,
        });
        return false;
      }
      try {
        const validated = validateQuotationPayload(payload);
        const owner = `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}`;
        const target: TechnicianQuotationTarget = {
          orderId: order.id,
          technicianId: key.userId,
          orderStatus: order.status,
          pricingMode: String(order.pricingMode ?? ''),
        };
        publish({
          ...state,
          phase: 'idle',
          message: null,
          confirmDraft: { owner, payload: validated, target },
        });
        return true;
      } catch (err: unknown) {
        publish({
          ...state,
          phase: 'denied',
          message: err instanceof Error ? err.message : 'Dữ liệu báo giá không hợp lệ.',
          confirmDraft: null,
        });
        return false;
      }
    },

    cancelConfirm(): void {
      if (busy) return;
      publish({ ...state, confirmDraft: null, message: null });
    },

    async submit(): Promise<void> {
      const key = deps.getKey();
      if (busy || !key || !sameKey(key)) return;
      const draft = state.confirmDraft;
      if (!draft) return;
      const owner = `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}`;
      if (draft.owner !== owner) {
        publish({ ...state, phase: 'denied', message: 'Phiên làm việc đã thay đổi. Vui lòng thử lại.', confirmDraft: null });
        return;
      }

      busy = true;
      publish({ ...state, phase: 'verifying', operation: 'quote-create', message: null });

      try {
        await deps.journal.restore();
        if (!sameKey(key)) {
          busy = false;
          return;
        }
        if (deps.journal.hasUnresolved(key)) {
          publish({ ...state, phase: 'unknown', operation: 'quote-create', message: unknownMessage });
          busy = false;
          return;
        }
      } catch {
        if (sameKey(key)) publish({ ...state, phase: 'unknown', operation: 'quote-create', message: unknownMessage });
        busy = false;
        return;
      }

      try {
        await refresh(key, ['quotations']);
      } catch {
        // Preflight refresh failure: proven unsent, allows retry
        if (sameKey(key)) {
          publish({
            ...state,
            phase: 'denied',
            operation: 'quote-create',
            message: 'Không thể kết nối đến máy chủ để tải thông tin báo giá. Vui lòng thử lại.',
          });
        }
        busy = false;
        return;
      }

      const order = currentOrder(key);
      // Verify target has not changed since confirmation
      if (
        !order ||
        order.id !== draft.target.orderId ||
        order.status !== draft.target.orderStatus ||
        order.technician?.id !== draft.target.technicianId ||
        String(order.pricingMode ?? '') !== draft.target.pricingMode
      ) {
        publish({
          ...state,
          phase: 'denied',
          operation: 'quote-create',
          message: 'Thông tin đơn hàng đã thay đổi so với khi xác nhận. Vui lòng kiểm tra lại.',
          confirmDraft: null,
        });
        busy = false;
        return;
      }

      if (!allowed(key)) {
        publish({ ...state, phase: 'denied', operation: 'quote-create', message: 'Điều kiện hiện tại không cho phép gửi báo giá.', confirmDraft: null });
        busy = false;
        return;
      }

      const intentId = deps.newIntentId();
      const adapter = createOrderCommandAdapter(deps.journal, {
        isCurrent: k => !!currentOrder(k),
        refresh: k => refresh(k, ['quotations']),
      });

      publish({ ...state, phase: 'submitting', operation: 'quote-create', message: null });
      let sent = false;
      let rejection: { message: string; code: string | null } | null = null;
      let createdId: string | undefined;

      try {
        await adapter.dispatch(
          key,
          { intentId, entityId: key.serviceOrderId, operation: 'quote-create' },
          async () => {
            // Revalidate captured session/order/holder/approval absence immediately before transport POST
            if (!sameKey(key)) return;
            const liveOrder = currentOrder(key);
            if (
              !liveOrder ||
              liveOrder.id !== draft.target.orderId ||
              liveOrder.status !== 'EN_ROUTE' ||
              liveOrder.technician?.id !== key.userId ||
              liveOrder.arrivalVerified !== true ||
              String(liveOrder.pricingMode ?? '').toUpperCase() !== 'INSPECTION_REQUIRED'
            ) {
              return;
            }
            const s = deps.coordinator.getSnapshot();
            if (s?.resources.quotations.status !== 'ready') return;
            const liveQuotes = currentQuotations(key);
            if (!liveQuotes || liveQuotes.some(q => String(q.status).toUpperCase() === 'APPROVED')) {
              return;
            }

            sent = true;
            let res: unknown;
            try {
              res = await deps.transport.createQuotation(key.serviceOrderId, draft.payload);
            } catch (error) {
              rejection = serverRejection(error);
              throw error;
            }
            if (res && typeof res === 'object' && 'id' in res && typeof (res as { id: unknown }).id === 'string') {
              createdId = (res as { id: string }).id;
              await deps.journal.recordEntity(key.userId, intentId, createdId);
            }
            return res;
          },
          async () => {
            if (!sent) return 'failed-known';
            if (!sameKey(key)) return 'unresolved';
            const marker = deps.journal.list(key.userId).find(m => m.intentId === intentId);
            if (!marker) return 'unresolved';
            return checkVerdict(key, marker);
          },
        );

        if (!sameKey(key)) return;
        const deniedRejection = rejection as { message: string; code: string | null } | null;
        if (deniedRejection) {
          // Whatever the read-back said afterwards (it may have failed on a stale token), a server "no" is final.
          await deps.journal.mark(key.userId, intentId, 'failed-known');
          if (sameKey(key)) {
            publish({
              phase: 'denied',
              operation: 'quote-create',
              message: deniedRejection.message,
              deniedCode: deniedRejection.code,
              confirmDraft: null,
            });
          }
          return;
        }
        const marker = deps.journal.list(key.userId).find(m => m.intentId === intentId);
        const resolved = marker?.status === 'resolved';
        publish({
          phase: resolved ? 'resolved' : marker?.status === 'failed-known' ? 'denied' : 'unknown',
          operation: 'quote-create',
          message: marker?.status === 'unknown' ? unknownMessage : marker?.status === 'failed-known' ? 'Yêu cầu không thể thực hiện do dữ liệu đã thay đổi.' : null,
          confirmDraft: resolved ? null : state.confirmDraft,
          createdQuotationId: createdId,
        });
      } catch {
        if (sameKey(key)) publish({ ...state, phase: 'unknown', operation: 'quote-create', message: unknownMessage });
      } finally {
        busy = false;
      }
    },

    async verify(): Promise<void> {
      const key = deps.getKey();
      if (!key || busy || !sameKey(key)) return;
      busy = true;
      publish({ ...state, phase: 'verifying', message: null });
      try {
        await deps.journal.restore();
        if (!sameKey(key)) return;
        const markers = deps.journal
          .list(key.userId)
          .filter(
            m =>
              m.serviceOrderId === key.serviceOrderId &&
              m.operation === 'quote-create' &&
              ['submitting', 'verifying', 'unknown'].includes(m.status),
          );
        const adapter = createOrderCommandAdapter(deps.journal, {
          isCurrent: sameKey,
          refresh: k => refresh(k, ['quotations']),
        });
        for (const marker of markers) {
          await adapter.verify(key, marker.intentId, () => checkVerdict(key, marker));
        }
        if (sameKey(key)) {
          const hasUnres = deps.journal.hasUnresolved(key);
          const after = deps.journal.list(key.userId).filter(m => markers.some(x => x.intentId === m.intentId));
          const neverSent = after.length > 0 && after.every(m => m.status === 'failed-known');
          publish({
            ...state,
            phase: hasUnres ? 'unknown' : neverSent ? 'denied' : markers.length ? 'resolved' : 'idle',
            message: hasUnres ? unknownMessage : neverSent ? 'Lần gửi báo giá trước không đến được hệ thống nên chưa có báo giá nào. Bạn có thể lập và gửi lại.' : null,
            confirmDraft: null,
          });
        }
      } catch {
        if (sameKey(key)) publish({ ...state, phase: 'unknown', message: unknownMessage });
      } finally {
        busy = false;
      }
    },
  };
}

export type TechnicianQuotationController = ReturnType<typeof createTechnicianQuotationController>;
