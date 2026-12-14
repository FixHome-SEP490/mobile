import { costItemRowFromOption, costItemRowToPayloadItem, createCostItemRow, isBlankCostItemRow, validateCostItemRows } from './CostItemEditor';
import { validateQuotationPayload } from '../technician/technician-quotation-controller';

it('a labor row needs description, quantity and price', () => {
  const row = createCostItemRow();
  expect(Object.keys(validateCostItemRows([row])[row.key])).toEqual(['description', 'quantity', 'unitPrice']);
  expect(validateCostItemRows([{ ...row, description: 'Công', quantity: '1', unitPrice: '10000' }])).toEqual({});
});

it('payload shaping passes raw strings through for the controller validator and only ever sends labor', () => {
  const shaped = costItemRowToPayloadItem({ ...createCostItemRow(), description: 'Công', quantity: 'abc', unitPrice: '10.5', laborWarrantyDays: '180' });
  expect(shaped).toEqual({ type: 'labor', description: 'Công', quantity: 'abc', unitPrice: '10.5', warrantyDays: '180' });
});

it('a catalog row carries the catalog name, price and serviceId, and survives the payload validator', () => {
  const serviceId = '3f2c6c1e-1d5a-4e0b-9a3c-1b2d3e4f5a6b';
  const row = costItemRowFromOption({ serviceId, serviceName: 'Vệ sinh điều hòa', variantCode: 'AC-02-01', scopeVi: 'Treo tường', laborPriceVnd: 199000, warrantyDays: 30 });
  expect(validateCostItemRows([row])).toEqual({});
  expect(isBlankCostItemRow(row)).toBe(false);
  expect(isBlankCostItemRow(createCostItemRow())).toBe(true);
  const { items } = validateQuotationPayload({ items: [costItemRowToPayloadItem(row)] });
  expect(items[0]).toMatchObject({ serviceId, variantCode: 'AC-02-01', unitPrice: 199000, quantity: 1, warrantyDays: 30 });
});

it('a typed row sends no serviceId even if a stray value is present', () => {
  const { items } = validateQuotationPayload({ items: [{ type: 'labor', description: 'Công', quantity: 1, unitPrice: 1000, serviceId: 'not-a-uuid' }] });
  expect(items[0]).not.toHaveProperty('serviceId');
});
