/**
 * Labor-line validation shared by the additional-cost proposal controller.
 * FixHome sells and quotes no parts: quotations are labor only.
 */

import { formatVnd } from '../../utils/format';

export const QUOTE_DESCRIPTION_MAX = 2000;
export const QUOTE_QUANTITY_MIN = 1;
export const QUOTE_QUANTITY_MAX = 1000;
export const QUOTE_UNIT_PRICE_MIN = 0;
export const QUOTE_UNIT_PRICE_MAX = 999999999;
export const QUOTE_NOTE_MAX = 5000;

export interface QuoteDraft {
  description: string;
  quantity: string;
  unitPrice: string;
  note: string;
}

export interface QuoteFieldErrors {
  description?: string;
  quantity?: string;
  unitPrice?: string;
  note?: string;
  warrantyTermDays?: string;
}

export interface ValidQuoteLine {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

function parseInteger(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

/** Backend mirror validation: one labor line, trimmed text, integer bounds. */
export function validateQuoteDraft(draft: QuoteDraft): {
  line: ValidQuoteLine | null;
  note: string | null;
  errors: QuoteFieldErrors;
} {
  const errors: QuoteFieldErrors = {};
  const description = draft.description.trim();
  if (!description) {
    errors.description = 'Vui lòng nhập mô tả công việc.';
  } else if (description.length > QUOTE_DESCRIPTION_MAX) {
    errors.description = `Mô tả tối đa ${QUOTE_DESCRIPTION_MAX} ký tự.`;
  }
  const quantity = parseInteger(draft.quantity);
  if (quantity === null || quantity < QUOTE_QUANTITY_MIN || quantity > QUOTE_QUANTITY_MAX) {
    errors.quantity = `Số lượng là số nguyên từ ${QUOTE_QUANTITY_MIN} đến ${QUOTE_QUANTITY_MAX}.`;
  }
  const unitPrice = parseInteger(draft.unitPrice);
  if (unitPrice === null || unitPrice < QUOTE_UNIT_PRICE_MIN || unitPrice > QUOTE_UNIT_PRICE_MAX) {
    errors.unitPrice = `Đơn giá là số nguyên từ ${formatVnd(QUOTE_UNIT_PRICE_MIN)} đến ${formatVnd(QUOTE_UNIT_PRICE_MAX)}.`;
  }
  const note = draft.note.trim();
  if (note.length > QUOTE_NOTE_MAX) {
    errors.note = `Ghi chú tối đa ${QUOTE_NOTE_MAX} ký tự.`;
  }
  if (Object.keys(errors).length > 0 || quantity === null || unitPrice === null) {
    return { line: null, note: null, errors };
  }
  return {
    line: { description, quantity, unitPrice, total: quantity * unitPrice },
    note: note.length > 0 ? note : null,
    errors,
  };
}

