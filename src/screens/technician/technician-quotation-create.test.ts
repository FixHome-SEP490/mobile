import { validateQuoteDraft } from './technician-quotation-create';

const draft = (overrides: Record<string, string> = {}) => ({
  description: 'Thay tụ nguồn',
  quantity: '1',
  unitPrice: '180000',
  note: '',
  ...overrides,
});

describe('validateQuoteDraft (production helper)', () => {
  it('trims and totals a valid line', () => {
    expect(validateQuoteDraft(draft({ description: '  Vệ sinh  ', quantity: '3', unitPrice: '50000' }))).toMatchObject({
      line: { description: 'Vệ sinh', quantity: 3, unitPrice: 50000, total: 150000 },
      note: null,
      errors: {},
    });
  });

  it('rejects unsafe integers and oversized text', () => {
    const { line, errors } = validateQuoteDraft(draft({ quantity: '99999999999999999999', description: 'x'.repeat(2001) }));
    expect(line).toBeNull();
    expect(errors).toMatchObject({ description: expect.any(String), quantity: expect.any(String) });
  });
});
