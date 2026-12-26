import {
  createPartDeclarationRow,
  partRowsToInputs,
  partRowsTotal,
  partViewToRow,
  validatePartDeclarationRows,
} from './PartDeclarationEditor';

describe('PartDeclarationEditor helpers', () => {
  it('totals only the parts the technician bought', () => {
    const a = createPartDeclarationRow({ name: 'Tụ', referencePriceVnd: '250000' });
    const b = createPartDeclarationRow({ name: 'Ốc', source: 'customer_supplied', referencePriceVnd: '99' });
    expect(partRowsTotal([a, b, createPartDeclarationRow()])).toBe(250000);
  });

  it('validates empty rows cleanly (no parts is valid)', () => {
    expect(validatePartDeclarationRows([])).toEqual({});
    expect(partRowsToInputs([])).toEqual([]);
  });

  it('rejects missing name, invalid quantity bounds (0 or 101), and invalid referencePriceVnd', () => {
    const r1 = createPartDeclarationRow({ name: '   ', quantity: '0', referencePriceVnd: '' });
    const r2 = createPartDeclarationRow({ name: 'Tụ điện', quantity: '101', referencePriceVnd: 'abc' });
    const errs = validatePartDeclarationRows([r1, r2]);
    expect(errs[r1.key]).toMatchObject({
      name: expect.stringMatching(/tên/i),
      quantity: expect.stringMatching(/1 đến 100/),
      referencePriceVnd: expect.stringMatching(/thành tiền linh kiện/i),
    });
    expect(errs[r2.key]).toMatchObject({
      quantity: expect.stringMatching(/1 đến 100/),
      referencePriceVnd: expect.stringMatching(/thành tiền linh kiện/i),
    });
  });

  it('maps valid rows (including 0 referencePriceVnd for customer_supplied) to PartDeclarationInput', () => {
    const r1 = createPartDeclarationRow({
      name: '  Tụ khởi động ',
      brandModel: ' Panasonic ',
      quantity: '2',
      source: 'technician_bought',
      referencePriceVnd: '500000',
      warrantyDays: '90',
      note: ' Loại tốt ',
    });
    const r2 = createPartDeclarationRow({
      name: 'Van khóa',
      quantity: '1',
      source: 'customer_supplied',
      referencePriceVnd: '0',
    });
    expect(validatePartDeclarationRows([r1, r2])).toEqual({});
    expect(partRowsToInputs([r1, r2])).toEqual([
      {
        name: 'Tụ khởi động',
        brandModel: 'Panasonic',
        quantity: 2,
        source: 'technician_bought',
        referencePriceVnd: 500000,
        warrantyDays: 90,
        note: 'Loại tốt',
      },
      {
        name: 'Van khóa',
        quantity: 1,
        source: 'customer_supplied',
        referencePriceVnd: 0,
      },
    ]);
  });

  it('needs the warranty days the technician promises for a bought part (0 allowed), not for a customer-supplied one', () => {
    const blank = createPartDeclarationRow({ name: 'Tụ', referencePriceVnd: '1000' });
    expect(validatePartDeclarationRows([blank])[blank.key]).toEqual({ warrantyDays: expect.stringMatching(/số ngày/i) });
    expect(validatePartDeclarationRows([{ ...blank, warrantyDays: '0' }])).toEqual({});
    expect(validatePartDeclarationRows([{ ...blank, warrantyDays: '3651' }])[blank.key]?.warrantyDays).toBeTruthy();
    expect(validatePartDeclarationRows([{ ...blank, source: 'customer_supplied' }])).toEqual({});
  });

  it('converts PartDeclarationView back into editable row for proposal revision', () => {
    const row = partViewToRow({
      name: 'Block nén',
      brandModel: 'LG',
      quantity: 1,
      source: 'technician_bought',
      referencePriceVnd: 1200000,
      note: null,
    });
    expect(row).toMatchObject({
      name: 'Block nén',
      brandModel: 'LG',
      quantity: '1',
      source: 'technician_bought',
      referencePriceVnd: '1200000',
      note: '',
    });
  });
});
