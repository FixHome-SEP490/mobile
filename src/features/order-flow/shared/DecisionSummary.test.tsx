import React from 'react';
import { act, create } from 'react-test-renderer';
import { DecisionSummary } from './DecisionSummary';
import type { OrderQuotation } from '../domain/order-session.types';

function quote(): OrderQuotation {
  return {
    id: 'quote-1',
    serviceOrderId: 'order-1',
    technicianId: 'tech-1',
    status: 'SENT',
    version: 1,
    laborTotal: 150000,
    items: [{ id: 'labor-1', type: 'labor', description: 'Công thợ', quantity: 1, unitPrice: 150000 }],
  };
}

it('renders labor lines and the labor total only, with no warranty toggle or estimate', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<DecisionSummary quotation={quote()} />);
  });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toMatch(/Công thợ/);
  expect(text).toMatch(/150\.000/);
  expect(text).not.toMatch(/Ước tính|Chọn bảo hành/);
  expect(renderer.root.findAll(node => String(node.props?.testID ?? '').startsWith('warranty-toggle-'))).toHaveLength(0);
  await act(async () => renderer.unmount());
});

it('does not show a quantity or unit price for a labor line the technician quoted as one amount', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<DecisionSummary quotation={quote()} />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).not.toMatch(/Số lượng|Đơn giá|1 × /);
  expect(text).toMatch(/Công thợ/);
  expect(text).toMatch(/150\.000/);
  await act(async () => renderer.unmount());
});

it('still shows the quantity and unit price when a labor line has more than one', async () => {
  const q = quote();
  q.items = [{ id: 'labor-2', type: 'labor', description: 'Thêm điểm điện', quantity: 3, unitPrice: 50000 }];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<DecisionSummary quotation={q} />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toMatch(/3.{1,6}×/);
  await act(async () => renderer.unmount());
});

it('keeps a declared part to its name and price on the row; the facts are in the opened detail, not a run-on line', async () => {
  const q = quote();
  q.partDeclarations = [{ id: 'pd-1', name: 'Tụ', brandModel: 'Pana', quantity: 1, source: 'technician_bought', referencePriceVnd: 100000, note: 'Mua ở đại lí A', status: 'declared' } as never];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<DecisionSummary quotation={q} />); });
  const closed = JSON.stringify(renderer.toJSON());
  expect(closed).toMatch(/Tụ/);
  expect(closed).toMatch(/1 × /);
  expect(closed).toMatch(/100\.000/);
  expect(closed).not.toMatch(/SL 1|Pana · /);
  const row = renderer.root.findAll(n => n.props?.accessibilityHint === 'Xem chi tiết' && typeof n.props.onPress === 'function')[0];
  await act(async () => { row.props.onPress(); });
  const open = JSON.stringify(renderer.toJSON());
  expect(open).toMatch(/Hãng \/ model/);
  expect(open).toMatch(/Pana/);
  expect(open).toMatch(/Mua ở đại lí A/);
  await act(async () => renderer.unmount());
});

it('shows quantity without multiplying the line total when a part has quantity above 1', async () => {
  const q = quote();
  q.partDeclarations = [{ id: 'pd-2', name: 'Tụ đề', quantity: 2, source: 'technician_bought', referencePriceVnd: 550000, status: 'declared' } as never];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<DecisionSummary quotation={q} />); });
  const closed = JSON.stringify(renderer.toJSON());
  expect(closed).toMatch(/Tụ đề \(×2\)/);
  expect(closed).not.toMatch(/2 × /);
  await act(async () => renderer.unmount());
});

it('a labor line quoted as one amount is a plain row: no arrow and nothing to open', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<DecisionSummary quotation={quote()} />); });
  expect(renderer.root.findAll(n => n.props?.accessibilityHint === 'Xem chi tiết')).toHaveLength(0);
  await act(async () => renderer.unmount());
});

it('a labor line with a quantity above one can be opened to show it', async () => {
  const q = quote();
  q.items = [{ id: 'labor-2', type: 'labor', description: 'Thêm điểm điện', quantity: 3, unitPrice: 50000 }];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<DecisionSummary quotation={q} />); });
  const row = renderer.root.findAll(n => n.props?.accessibilityHint === 'Xem chi tiết' && typeof n.props.onPress === 'function')[0];
  await act(async () => { row.props.onPress(); });
  const open = JSON.stringify(renderer.toJSON());
  expect(open).toMatch(/Số lượng/);
  expect(open).toMatch(/Đơn giá/);
  await act(async () => renderer.unmount());
});
