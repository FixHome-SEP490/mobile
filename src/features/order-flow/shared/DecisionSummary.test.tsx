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
