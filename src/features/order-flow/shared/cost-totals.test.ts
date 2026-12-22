import { extraGrandTotal, quotationGrandTotal } from './cost-totals';

it('adds the declared parts to what the customer pays, reading digit strings and tolerating a missing parts figure', () => {
  expect(quotationGrandTotal({ laborTotal: '150000', partsTotal: '400000' })).toBe(550000);
  expect(quotationGrandTotal({ laborTotal: 150000 })).toBe(150000);
  expect(quotationGrandTotal({ laborTotal: 'abc', partsTotal: 1 })).toBeNull();
  expect(extraGrandTotal({ totalLaborDelta: 50000, totalPartsDelta: '450000' })).toBe(500000);
  expect(extraGrandTotal({ totalLaborDelta: 0, totalPartsDelta: 200000 })).toBe(200000);
  expect(extraGrandTotal(null)).toBeNull();
});
