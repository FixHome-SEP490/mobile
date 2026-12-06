import React from 'react';
import { act, create } from 'react-test-renderer';
import { usePartReturns } from './usePartReturns';

const mockUpdate = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
jest.mock('../runtime/OrderSessionProvider', () => ({ useOrderSession: () => ({ key: { serviceOrderId: 'order-1' }, refresh: mockRefresh }) }));
jest.mock('../../../api/part-requests.api', () => ({
  ...jest.requireActual('../../../api/part-requests.api'),
  partRequestsApi: { updateItemUsage: (...args: unknown[]) => mockUpdate(...args) },
  partReturnsApi: { getByOrderId: jest.fn(async () => []) },
}));

const record = (id: string) => ({ partRequestItemId: id, version: 3 }) as never;
async function mount() {
  let api!: ReturnType<typeof usePartReturns>;
  function Probe() { api = usePartReturns(true, 0); return null; }
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<Probe />); });
  return { get: () => api, renderer };
}

it('sends every changed line at once, reports how many were saved and keeps failed lines pending', async () => {
  mockUpdate.mockReset();
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  mockUpdate.mockImplementation(async (_request: string, itemId: string) => { await gate; if (itemId === 'b') throw new Error('boom'); });
  const h = await mount();
  let done!: Promise<boolean>;
  await act(async () => { done = h.get().saveUsedQtyMany([{ requestId: 'r1', record: record('a'), quantity: 1 }, { requestId: 'r1', record: record('b'), quantity: 2 }]); });
  expect(mockUpdate).toHaveBeenCalledTimes(2); // both started before either finished
  await act(async () => { release(); await done; });
  expect(await done).toBe(false);
  expect(h.get().message?.text).toContain('Đã lưu 1/2 linh kiện');
  expect(mockRefresh).toHaveBeenCalledWith('command-readback');
  await act(async () => h.renderer.unmount());
});
