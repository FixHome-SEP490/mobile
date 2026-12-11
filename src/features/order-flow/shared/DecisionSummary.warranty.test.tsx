import React from 'react';
import { act, create } from 'react-test-renderer';
import { DecisionSummary } from './DecisionSummary';

const quotation = {
  id: 'q1', serviceOrderId: 'o1', status: 'SENT', version: 1, laborTotal: 100000, partsTotal: 0,
  items: [
    { id: 'i1', type: 'labor', description: 'Công sửa', quantity: 1, unitPrice: 100000, lineTotal: 100000, warrantyDays: 90 },
    { id: 'i2', type: 'labor', description: 'Công kiểm tra', quantity: 1, unitPrice: 0, lineTotal: 0 },
  ],
} as never;

it('shows the technician-declared warranty days on the quote line', () => {
  let r!: ReturnType<typeof create>;
  act(() => { r = create(<DecisionSummary quotation={quotation} />); });
  const out = JSON.stringify(r.toJSON()).replace(/","/g, '');
  expect(out).toContain('Bảo hành 90 ngày');
  expect(out.match(/Bảo hành \d+ ngày/g)).toHaveLength(1);
});

it('renders partDeclarations separately without changing labor total', () => {
  const withParts = {
    id: 'q2',
    serviceOrderId: 'o1',
    status: 'SENT',
    version: 2,
    laborTotal: 150000,
    items: [{ id: 'i1', type: 'labor', description: 'Công thay tụ', quantity: 1, unitPrice: 150000, lineTotal: 150000 }],
    partDeclarations: [
      {
        id: 'pd-1',
        serviceOrderId: 'o1',
        quotationId: 'q2',
        additionalCostRequestId: null,
        name: 'Tụ đề 35uF',
        brandModel: 'Daikin',
        quantity: 1,
        source: 'technician_bought',
        referencePriceVnd: 550000,
        note: null,
        status: 'declared',
        serial: null,
        noSerial: false,
        noOldPart: false,
        noOldPartReason: null,
        oldPartDisposition: null,
        receiptRequired: true,
        receiptAmountVnd: null,
        notUsedReason: null,
        installedAt: null,
        photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] },
        missing: [],
      },
    ],
  } as never;
  let r!: ReturnType<typeof create>;
  act(() => { r = create(<DecisionSummary quotation={withParts} />); });
  const out = JSON.stringify(r.toJSON()).replace(/","/g, '');
  expect(out).toContain('Linh kiện và vật tư');
  expect(out).toContain('Tụ đề 35uF');
  expect(out).toContain('550.000');
  expect(out).toContain('Không tính vào tổng thanh toán');
  expect(out).toContain('150.000');
});

it('opens the details of a labor line and of a part when tapped, one at a time', () => {
  const q = {
    id: 'q3', serviceOrderId: 'o1', status: 'SENT', version: 1, laborTotal: 150000, partsTotal: 0,
    items: [{ id: 'i1', type: 'labor', description: 'Công thay tụ', quantity: 1, unitPrice: 150000, lineTotal: 150000 }],
    partDeclarations: [{ id: 'pd-1', name: 'Tụ đề 35uF', brandModel: 'Daikin', quantity: 2, source: 'technician_bought', referencePriceVnd: 550000, note: 'Hàng chính hãng' }],
  } as never;
  let r!: ReturnType<typeof create>;
  act(() => { r = create(<DecisionSummary quotation={q} />); });
  const text = () => JSON.stringify(r.toJSON()).replace(/","/g, '');
  expect(text()).not.toContain('Nội dung công việc');
  const buttons = () => r.root.findAll(n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function');
  act(() => { buttons()[0].props.onPress(); });
  expect(text()).toContain('Nội dung công việc');
  act(() => { buttons()[1].props.onPress(); });
  expect(text()).not.toContain('Nội dung công việc');
  expect(text()).toContain('Giá tham khảo');
  expect(text()).toContain('Hàng chính hãng');
});
