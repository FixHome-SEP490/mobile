import { costItemRowToPayloadItem, createCostItemRow, validateCostItemRows } from './CostItemEditor';

it('a labor row needs description, quantity and price', () => {
  const row = createCostItemRow();
  expect(Object.keys(validateCostItemRows([row])[row.key])).toEqual(['description', 'quantity', 'unitPrice']);
  expect(validateCostItemRows([{ ...row, description: 'Công', quantity: '1', unitPrice: '10000' }])).toEqual({});
});

it('payload shaping passes raw strings through for the controller validator and only ever sends labor', () => {
  const shaped = costItemRowToPayloadItem({ ...createCostItemRow(), description: 'Công', quantity: 'abc', unitPrice: '10.5', laborWarrantyDays: '180' });
  expect(shaped).toEqual({ type: 'labor', description: 'Công', quantity: 'abc', unitPrice: '10.5', warrantyDays: '180' });
});
