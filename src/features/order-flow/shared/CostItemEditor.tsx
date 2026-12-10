/**
 * M4 shared quotation row draft (labor only: FixHome quotes no parts). Presentation-only:
 * the frozen controller validator (`validateQuotationPayload`) owns every DTO rule, so this
 * module never invents schemas and never coerces invalid numeric strings to 0.
 * The same row shape is reused by M5 additional-cost drafting.
 */
export interface CostItemRow {
  key: string;
  description: string;
  quantity: string;
  unitPrice: string;
  laborWarrantyDays: string;
}

export interface CostItemFieldErrors {
  description?: string;
  quantity?: string;
  unitPrice?: string;
  laborWarrantyDays?: string;
}

let rowSequence = 0;

export function createCostItemRow(): CostItemRow {
  rowSequence += 1;
  return {
    key: `item-${Date.now().toString(36)}-${rowSequence}`,
    description: '',
    quantity: '',
    unitPrice: '',
    laborWarrantyDays: '',
  };
}

const DIGITS = /^\d+$/;
/** Line total for display only; null while quantity/price are not valid integers (never 0). */
export function costItemRowSubtotal(row: Pick<CostItemRow, 'quantity' | 'unitPrice'>): number | null {
  const q = row.quantity.trim();
  const p = row.unitPrice.trim();
  if (!DIGITS.test(q) || !DIGITS.test(p)) return null;
  const total = Number(q) * Number(p);
  return Number.isSafeInteger(total) ? total : null;
}

/** Required-field hints shown after a failed submit; the controller validator stays authoritative. */
export function validateCostItemRows(rows: CostItemRow[]): Record<string, CostItemFieldErrors> {
  const out: Record<string, CostItemFieldErrors> = {};
  for (const row of rows) {
    const e: CostItemFieldErrors = {};
    if (!row.description.trim()) e.description = 'Nhập mô tả hạng mục.';
    if (!DIGITS.test(row.quantity.trim()) || Number(row.quantity) < 1) e.quantity = 'Nhập số lượng từ 1 trở lên.';
    if (!DIGITS.test(row.unitPrice.trim())) e.unitPrice = 'Nhập đơn giá bằng số nguyên (đ).';
    if (Object.keys(e).length) out[row.key] = e;
  }
  return out;
}

/**
 * Shape one row into raw validator input. Raw strings pass through untouched;
 * the controller validator rejects invalid numerics (never 0) and owns bounds.
 */
export function costItemRowToPayloadItem(row: CostItemRow): Record<string, unknown> {
  return {
    type: 'labor',
    description: row.description,
    quantity: row.quantity,
    unitPrice: row.unitPrice,
    ...(row.laborWarrantyDays.trim() ? { warrantyDays: row.laborWarrantyDays } : {}),
  };
}
