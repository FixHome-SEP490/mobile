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
  /** A line picked from the FixHome catalog (additional cost). Price and name are read-only; Backend prices it. */
  serviceId?: string;
  variantCode?: string | null;
  scopeVi?: string | null;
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
/** Server bounds (CreateCostItemDto quantity ≤ 1000; config warranty.max_days, 365 by default). */
export const COST_ROW_QUANTITY_MAX = 1000;
export const COST_ROW_WARRANTY_DAYS_MAX = 365;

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
    // #417: the same ceilings as the server (quantity 1000, labour warranty 365 days), shown on the field instead of after sending.
    else if (Number(row.quantity) > COST_ROW_QUANTITY_MAX) e.quantity = `Số lượng tối đa ${COST_ROW_QUANTITY_MAX}.`;
    if (!DIGITS.test(row.unitPrice.trim())) e.unitPrice = 'Nhập đơn giá bằng số nguyên (đ).';
    const days = row.laborWarrantyDays.trim();
    if (days && (!DIGITS.test(days) || Number(days) > COST_ROW_WARRANTY_DAYS_MAX)) e.laborWarrantyDays = `Bảo hành tiền công tối đa ${COST_ROW_WARRANTY_DAYS_MAX} ngày.`;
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
    ...(row.serviceId ? { serviceId: row.serviceId, ...(row.variantCode ? { variantCode: row.variantCode } : {}) } : {}),
  };
}

/** A row nothing was typed into yet: replaced when the technician picks from the catalog instead. */
export const isBlankCostItemRow = (row: CostItemRow): boolean => !row.serviceId && !row.description.trim() && !row.unitPrice.trim();

/** A catalog line: the row for an ExtraLaborOption, quantity 1 unless changed. */
export function costItemRowFromOption(option: { serviceId: string; serviceName: string; variantCode: string | null; scopeVi: string | null; laborPriceVnd: number; warrantyDays: number }): CostItemRow {
  return {
    ...createCostItemRow(),
    description: option.scopeVi ? `${option.serviceName} - ${option.scopeVi}` : option.serviceName,
    quantity: '1',
    unitPrice: String(option.laborPriceVnd),
    laborWarrantyDays: String(option.warrantyDays),
    serviceId: option.serviceId,
    variantCode: option.variantCode,
    scopeVi: option.scopeVi,
  };
}
