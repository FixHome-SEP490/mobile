import { normalizeOrderResource, normalizeSessionOrder } from './order-view-models';
it('unknown evidence type fails closed and never escapes customer boundary', () => {
  expect(() => normalizeOrderResource('evidence', [{ id: 'e', serviceOrderId: 'o', type: 'face', mediaUrl: 'PRIVATE' }], 'o', 'customer')).toThrow();
});
it('wrong order rows and malformed arrays fail closed', () => {
  expect(() => normalizeOrderResource('extras', [{ id: 'e', serviceOrderId: 'other', status: 'pending_approval' }], 'o', 'customer')).toThrow();
  expect(() => normalizeOrderResource('parts', {}, 'o', 'technician')).toThrow();
  expect(() => normalizeSessionOrder({ id: 'other', status: 'accepted' }, 'o')).toThrow();
});
it('history keeps exact server transitions and timestamp while omitting private actor fields', () => {
  expect(normalizeOrderResource('history', [{ id: 'h', serviceOrderId: 'o', fromStatus: 'accepted', toStatus: 'en_route', actorRole: 'technician', actorUserId: 'PRIVATE', reason: null, createdAt: '2026-10-13T00:00:00Z' }], 'o', 'customer')).toEqual([
    { id: 'h', serviceOrderId: 'o', fromStatus: 'ACCEPTED', toStatus: 'EN_ROUTE', actorRole: 'technician', reason: null, createdAt: '2026-10-13T00:00:00Z' },
  ]);
});
it('invoice line items use items and retain valid numeric strings without recalculating money', () => {
  const invoice = normalizeOrderResource('invoice', { id: 'i', serviceOrderId: 'o', paymentStatus: 'unpaid', grandTotal: '10000.00', items: [{ id: 'l', description: 'Fixture', quantity: 1, lineTotal: '10000.00', providerId: 'PRIVATE', commissionSnapshot: 'PRIVATE' }] }, 'o', 'customer');
  expect(invoice?.items).toEqual([{ id: 'l', description: 'Fixture', quantity: 1, lineTotal: '10000.00' }]);
  expect(JSON.stringify(invoice)).not.toContain('PRIVATE');
});
it.each([{}, null, 'no-array'])('malformed items %p are an error rather than empty lines', items => {
  expect(() => normalizeOrderResource('invoice', { id: 'i', serviceOrderId: 'o', paymentStatus: 'unpaid', grandTotal: 1, items }, 'o', 'customer')).toThrow();
});
it.each([null, NaN, Infinity, '', '10abc', -1])('invalid lineTotal %p is never paid/zero proof', lineTotal => {
  expect(() => normalizeOrderResource('invoice', { id: 'i', serviceOrderId: 'o', paymentStatus: 'unpaid', grandTotal: 1, items: [{ id: 'l', description: 'Fixture', quantity: 1, lineTotal }] }, 'o', 'customer')).toThrow();
});

it('part records pass through, and a row without a name or a known status fails closed', () => {
  expect(normalizeOrderResource('parts', [{ id: 'p', serviceOrderId: 'o', name: 'Tụ điện', status: 'installed', quantity: 1, source: 'technician_bought', referencePriceVnd: 250000, photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: [] }], 'o', 'technician')).toEqual([{ id: 'p', serviceOrderId: 'o', name: 'Tụ điện', status: 'installed', quantity: 1, source: 'technician_bought', referencePriceVnd: 250000, photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: [] }]);
  expect(() => normalizeOrderResource('parts', [{ id: 'p', serviceOrderId: 'o', status: 'received', items: [] }], 'o', 'customer')).toThrow();
  expect(normalizeOrderResource('parts', [{ id: 'p', serviceOrderId: 'o', name: 'Tụ', status: 'replaced', photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: [] }], 'o', 'customer')).toHaveLength(1);
});
it('keeps the part declarations of a quotation without touching laborTotal, and defaults to none', () => {
  const base = { id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 100000, items: [{ description: 'Công', quantity: 1, unitPrice: 100000, type: 'labor' }] };
  const [withParts] = normalizeOrderResource('quotations', [{ ...base, partDeclarations: [{ id: 'd', name: 'Tụ', referencePriceVnd: 250000 }] }], 'o', 'customer');
  expect(withParts.partDeclarations).toEqual([{ id: 'd', name: 'Tụ', referencePriceVnd: 250000 }]);
  expect(withParts.laborTotal).toBe(100000);
  expect(normalizeOrderResource('quotations', [base], 'o', 'customer')[0].partDeclarations).toEqual([]);
});
it('part photos are valid evidence and keep their declaration id', () => {
  const [e] = normalizeOrderResource('evidence', [{ id: 'e', serviceOrderId: 'o', type: 'part_new', mediaUrl: 'https://x/y.jpg', partDeclarationId: 'd' }], 'o', 'customer');
  expect(e).toMatchObject({ type: 'PART_NEW', partDeclarationId: 'd' });
});
it.each(['pending', 'unknown', '', 1])('unsupported extra status %p cannot become no pending costs', status => {
  expect(() => normalizeOrderResource('extras', [{ id: 'e', serviceOrderId: 'o', status }], 'o', 'technician')).toThrow();
});
it('quotations normalization preserves authoritative fields and valid string money without grandTotal', () => {
  const result = normalizeOrderResource('quotations', [{
    id: 'q-1', serviceOrderId: 'o', technicianId: 'tech-1', status: 'sent', version: 1,
    laborTotal: '150000', partsTotal: '200000', note: 'Ghi chú', sentAt: '2026-10-13T00:00:00Z',
    items: [{
      id: 'item-1', quotationId: 'q-1', type: 'labor', description: 'Công thợ', quantity: 1, unitPrice: '150000', lineTotal: '150000', warrantyDays: 365,
    }],
  }], 'o', 'customer');
  expect(result).toHaveLength(1);
  expect(result[0].status).toBe('SENT');
  expect(result[0].laborTotal).toBe('150000');
  expect((result[0] as any).grandTotal).toBeUndefined();
  expect(result[0].items[0].description).toBe('Công thợ');
  expect(result[0].items[0].unitPrice).toBe(150000);
});

it('malformed quotation items fail closed', () => {
  expect(() => normalizeOrderResource('quotations', [{
    id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 0, partsTotal: 0,
    items: [{ description: 'Không có giá', quantity: 1, unitPrice: -1, type: 'labor' }],
  }], 'o', 'technician')).toThrow();
  expect(() => normalizeOrderResource('quotations', [{
    id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 0, partsTotal: 0,
    items: [{ description: '', quantity: 1, unitPrice: 100, type: 'labor' }],
  }], 'o', 'technician')).toThrow();
});

it('strict quotations normalization rejects missing items, empty items, and items > 100', () => {
  // Missing items
  expect(() => normalizeOrderResource('quotations', [{
    id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 0, partsTotal: 0,
  }], 'o', 'customer')).toThrow('Invalid quotation items');

  // Empty items []
  expect(() => normalizeOrderResource('quotations', [{
    id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 0, partsTotal: 0,
    items: [],
  }], 'o', 'customer')).toThrow('Invalid quotation items');

  // Items > 100
  const manyItems = Array.from({ length: 101 }, (_, i) => ({
    description: `Item ${i}`, quantity: 1, unitPrice: 1000, type: 'labor',
  }));
  expect(() => normalizeOrderResource('quotations', [{
    id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 0, partsTotal: 0,
    items: manyItems,
  }], 'o', 'customer')).toThrow('Invalid quotation items');
});

it('strict quotations normalization rejects missing technicianId, invalid version, and invalid status', () => {
  const baseValid = {
    id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 0, partsTotal: 0,
    items: [{ description: 'Công thợ', quantity: 1, unitPrice: 1000, type: 'labor' }],
  };

  // Missing technicianId
  expect(() => normalizeOrderResource('quotations', [{ ...baseValid, technicianId: '' }], 'o', 'customer')).toThrow('Invalid quotation technicianId');

  // Missing/invalid version
  expect(() => normalizeOrderResource('quotations', [{ ...baseValid, version: 0 }], 'o', 'customer')).toThrow('Invalid quotation version');
  expect(() => normalizeOrderResource('quotations', [{ ...baseValid, version: -1 }], 'o', 'customer')).toThrow('Invalid quotation version');
  expect(() => normalizeOrderResource('quotations', [{ ...baseValid, version: 1.5 }], 'o', 'customer')).toThrow('Invalid quotation version');

  // Invalid status
  expect(() => normalizeOrderResource('quotations', [{ ...baseValid, status: 'INVALID_STATUS' }], 'o', 'customer')).toThrow('Invalid quotation status');
});

it('strict quotations normalization rejects missing/fractional/unsafe totals', () => {
  const baseValid = {
    id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 100000, partsTotal: 50000,
    items: [{ description: 'Công thợ', quantity: 1, unitPrice: 1000, type: 'labor' }],
  };

  // Missing laborTotal
  expect(() => normalizeOrderResource('quotations', [{ ...baseValid, laborTotal: undefined }], 'o', 'customer')).toThrow('Invalid quotation laborTotal');
  // Fractional laborTotal
  expect(() => normalizeOrderResource('quotations', [{ ...baseValid, laborTotal: 100.5 }], 'o', 'customer')).toThrow('Invalid quotation laborTotal');
});

it('quotation items need an explicit type and only labor rows are kept', () => {
  const baseValid = { id: 'q-1', serviceOrderId: 'o', status: 'sent', technicianId: 't-1', version: 1, laborTotal: 100000 };

  expect(() => normalizeOrderResource('quotations', [{
    ...baseValid,
    items: [{ description: 'Item', quantity: 1, unitPrice: 1000 }],
  }], 'o', 'customer')).toThrow('Invalid quotation item type');

  // An old payload may still carry parts rows: they are dropped, never modelled, and never crash.
  const [quote] = normalizeOrderResource('quotations', [{
    ...baseValid,
    items: [
      { description: 'Công', quantity: 1, unitPrice: 1000, type: 'labor' },
      { description: 'Tụ', quantity: 1, unitPrice: 1000, type: 'parts_equipment', partSource: 'technician', warrantyTermDays: 30 },
    ],
  }], 'o', 'customer');
  expect(quote.items).toHaveLength(1);
  expect(quote.items[0]).toMatchObject({ type: 'labor', description: 'Công' });
  expect(quote.items[0]).not.toHaveProperty('partSource');
});

it('additional-cost money arrives as digit strings and is read as numbers', () => {
  const [cost] = normalizeOrderResource('extras', [{
    id: 'e', serviceOrderId: 'o', status: 'pending_approval', totalLaborDelta: '100000',
    items: [{ id: 'i', type: 'labor', quantity: 1, unitPrice: '450000', lineTotal: '450000' }],
  }], 'o', 'customer') as any[];
  expect(cost).toMatchObject({ totalLaborDelta: 100000 });
  expect(cost.items[0]).toMatchObject({ unitPrice: 450000, lineTotal: 450000 });
});

describe('invoice voucher lines (PO 22/11/2026: bill showed 445.000, customer paid 422.750)', () => {
  const base = { id: 'inv-1', serviceOrderId: 'o-1', paymentStatus: 'PAID', grandTotal: 445000 };
  it('keeps the server voucher discount and the amount actually paid', () => {
    expect(normalizeOrderResource('invoice', { ...base, voucherDiscount: 22250, amountDue: 422750 }, 'o-1', 'customer'))
      .toMatchObject({ grandTotal: 445000, voucherDiscount: 22250, amountDue: 422750 });
  });
  it('shows no voucher lines without a positive whole discount', () => {
    for (const extra of [{}, { voucherDiscount: 0, amountDue: 445000 }, { voucherDiscount: '22250', amountDue: 422750 }, { voucherDiscount: 10, amountDue: -1 }]) {
      const r = normalizeOrderResource('invoice', { ...base, ...extra }, 'o-1', 'customer') as unknown as Record<string, unknown>;
      expect(r.voucherDiscount).toBeUndefined();
      expect(r.amountDue).toBeUndefined();
    }
  });
});

it('a withdrawn order keeps the visit that collects its inspection fee, only when the server names one', () => {
  const row = { id: 'o', code: 'SO-1', status: 'cancelled', createdAt: '2026-10-13T00:00:00Z', historical: true };
  expect(normalizeSessionOrder({ ...row, inspectionVisitGroupId: 'visit-1' }, 'o')).toMatchObject({ inspectionVisitGroupId: 'visit-1' });
  for (const bad of [undefined, null, '', 5]) expect(normalizeSessionOrder({ ...row, inspectionVisitGroupId: bad }, 'o')).not.toHaveProperty('inspectionVisitGroupId');
});
