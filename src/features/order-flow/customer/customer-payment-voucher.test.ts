import { createOrderPaymentController } from './customer-payment-controller';
import { m6Fixture, walletSummary } from './m6-fixtures.test-utils';
import type { AppliedVoucher } from './voucher-checkout';
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));

const SCOPE = { kind: 'SOLO', serviceOrderId: 'order', invoiceId: 'invoice' };
const voucher = (patch: Partial<AppliedVoucher> = {}): AppliedVoucher => ({
  reservationId: 'hold-1', claimId: 'claim-1', scopeId: 'order', expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  originalGrossVnd: 120000, discountVnd: 50000, customerDueVnd: 70000, ...patch,
});

function setup() {
  const locked = { now: false };
  const f = m6Fixture();
  const paid = () => { f.server.invoice!.paymentStatus = 'paid'; };
  const funded = {
    wallet: jest.fn(async (_scope: unknown, _hold: string) => { paid(); return { amount: 70000, balance: 0 }; }),
    vnpay: jest.fn(async (_scope: unknown, _hold: string) => 'https://payments.example.test/funded'),
    zero: jest.fn(async (_scope: unknown, _hold: string) => { paid(); }),
    confirmCash: jest.fn(async (_scope: unknown, _hold: string, _input: unknown) => { f.server.cash!.status = 'confirmed'; paid(); }),
    getHold: jest.fn(async (_scopeId: string): Promise<{ reservation: any; preview: any } | null> => null),
  };
  const transport = {
    payWallet: jest.fn(async () => { paid(); return { paid: true }; }),
    createVnpayUrl: jest.fn(async () => 'https://payments.example.test/start'),
    confirmCash: jest.fn(async (_id: string, _body: unknown) => undefined),
    confirmNoCharge: jest.fn(async (_id: string) => undefined),
    readWallet: jest.fn(async () => f.server.wallet),
    openUrl: jest.fn(async (_url: string) => undefined),
    funded,
  };
  return { ...f, transport, funded, controller: createOrderPaymentController({ ...f.runtime, transport, voucherLocked: () => locked.now }), locked };
}
const declared = (f: ReturnType<typeof setup>, amount: number) => {
  f.server.cash = { technicianNotes: null, id: 'cash', serviceOrderId: 'order', status: 'pending_confirmation', declaredAmount: amount, declaredByTechnicianId: 'tech', declaredAt: '2026-10-27T00:00:00Z', confirmedAmount: null };
};

it('pays the wallet through the funded route at the held due, not the invoice total', async () => {
  const f = setup(); f.server.wallet = walletSummary('70000');
  f.controller.setVoucher(voucher());
  await f.controller.requestPayment('wallet'); await f.controller.submitConfirmation();
  expect(f.funded.wallet).toHaveBeenCalledWith(SCOPE, 'hold-1');
  expect(f.transport.payWallet).not.toHaveBeenCalled();
  expect(f.controller.getState()).toMatchObject({ phase: 'resolved', voucher: null });
});

it('checks the wallet against the due: enough for the due is enough, not enough for the due is refused', async () => {
  const enough = setup(); enough.server.wallet = walletSummary('70000'); enough.controller.setVoucher(voucher());
  await enough.controller.requestPayment('wallet'); expect(enough.controller.getState().phase).toBe('confirming');
  const short = setup(); short.server.wallet = walletSummary('69999'); short.controller.setVoucher(voucher());
  await short.controller.requestPayment('wallet'); await short.controller.submitConfirmation();
  expect(short.funded.wallet).not.toHaveBeenCalled(); expect(short.controller.getState().phase).toBe('denied');
});

it('opens VNPay through the funded route', async () => {
  const f = setup(); f.controller.setVoucher(voucher());
  await f.controller.requestPayment('vnpay'); await f.controller.submitConfirmation();
  expect(f.funded.vnpay).toHaveBeenCalledWith(SCOPE, 'hold-1');
  expect(f.transport.createVnpayUrl).not.toHaveBeenCalled();
});

it('closes a fully funded invoice in one funded call, and refuses the wallet while the due is zero', async () => {
  const f = setup(); f.server.wallet = walletSummary('500000'); f.controller.setVoucher(voucher({ discountVnd: 120000, customerDueVnd: 0 }));
  await f.controller.requestPayment('wallet'); await f.controller.submitConfirmation();
  expect(f.funded.wallet).not.toHaveBeenCalled();
  await f.controller.requestPayment('voucher_zero'); await f.controller.submitConfirmation();
  expect(f.funded.zero).toHaveBeenCalledWith(SCOPE, 'hold-1');
  expect(f.controller.getState().phase).toBe('resolved');
});

it('does not close with zero unless the held due is zero', async () => {
  const f = setup(); f.controller.setVoucher(voucher());
  await f.controller.requestPayment('voucher_zero'); await f.controller.submitConfirmation();
  expect(f.funded.zero).not.toHaveBeenCalled();
});

it('drops an expired hold and pays nothing through it', async () => {
  const f = setup(); f.controller.setVoucher(voucher({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
  await f.controller.requestPayment('wallet');
  expect(f.controller.getState()).toMatchObject({ phase: 'denied', voucher: null });
  expect(f.funded.wallet).not.toHaveBeenCalled();
});

it('ignores a hold made for another order', async () => {
  const f = setup(); f.controller.setVoucher(voucher({ scopeId: 'other-order' }));
  expect(f.controller.getState().voucher).toBeNull();
});

it('confirms funded cash through the hold only when the technician declared the due', async () => {
  const f = setup(); f.controller.setVoucher(voucher()); declared(f, 120000);
  await f.controller.requestCashConfirmation({ agreed: true }); await f.controller.submitConfirmation();
  expect(f.funded.confirmCash).not.toHaveBeenCalled();
  declared(f, 70000); await f.coordinator.loadResource(f.key, 'cash');
  await f.controller.requestCashConfirmation({ agreed: true }); await f.controller.submitConfirmation();
  expect(f.funded.confirmCash).toHaveBeenCalledWith({ kind: 'SOLO', serviceOrderId: 'order' }, 'hold-1', { agreed: true });
  expect(f.transport.confirmCash).not.toHaveBeenCalled();
});

it('still confirms a pending funded cash declaration after the 15 minutes', async () => {
  const f = setup(); f.controller.setVoucher(voucher({ expiresAt: new Date(Date.now() - 1000).toISOString() })); declared(f, 70000);
  await f.coordinator.loadResource(f.key, 'cash');
  await f.controller.requestCashConfirmation({ agreed: false, disputeReason: 'Tôi trả ít hơn' }); await f.controller.submitConfirmation();
  expect(f.funded.confirmCash).toHaveBeenCalledWith({ kind: 'SOLO', serviceOrderId: 'order' }, 'hold-1', { agreed: false, disputeReason: 'Tôi trả ít hơn' });
});

it('without a hold nothing changes: the plain routes are used', async () => {
  const f = setup(); await f.controller.requestPayment('wallet'); await f.controller.submitConfirmation();
  expect(f.transport.payWallet).toHaveBeenCalledWith('invoice'); expect(f.funded.wallet).not.toHaveBeenCalled();
});

const serverHold = (patch: Partial<AppliedVoucher> = {}) => ({
  reservation: { id: 'hold-1', claimId: 'claim-1', scopeId: 'order', attemptId: 'a', state: 'RESERVED', reservedAt: '2026-10-27T00:00:00Z', expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() },
  preview: { scopeId: 'order', claimId: 'claim-1', previewOnly: true, paymentAvailable: true, reason: null, originalGrossVnd: 120000, eligibleBaseVnd: 120000, fixHomeDiscountSubsidyVnd: 50000, customerDueVnd: 70000, reasonCodes: [], ...patch },
});

it('picks up the hold the server has when the app lost its copy, and drops it when the server has none', async () => {
  const f = setup();
  f.funded.getHold.mockResolvedValueOnce(serverHold());
  await f.controller.loadHold();
  expect(f.funded.getHold).toHaveBeenCalledWith('order');
  expect(f.controller.getState().voucher).toMatchObject({ reservationId: 'hold-1', customerDueVnd: 70000, discountVnd: 50000 });
  f.funded.getHold.mockResolvedValueOnce(null);
  await f.controller.loadHold();
  expect(f.controller.getState().voucher).toBeNull();
});

it('keeps a voucher applied while the hold read was in flight, and keeps what it has when the read fails', async () => {
  const f = setup();
  let answer!: (value: null) => void;
  f.funded.getHold.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  const reading = f.controller.loadHold();
  f.controller.setVoucher(voucher());
  answer(null); await reading;
  expect(f.controller.getState().voucher).toMatchObject({ reservationId: 'hold-1' });
  f.funded.getHold.mockRejectedValueOnce(new Error('offline'));
  await f.controller.loadHold();
  expect(f.controller.getState().voucher).toMatchObject({ reservationId: 'hold-1' });
});

it('a wallet payment refused because the order still holds a voucher is denied with the reason, not "result unknown"', async () => {
  const f = setup(); f.server.wallet = walletSummary('500000');
  f.transport.payWallet.mockRejectedValueOnce({ response: { status: 409, data: { success: false, error: { code: 'VOUCHER_HOLD_ACTIVE' } } } });
  f.funded.getHold.mockResolvedValueOnce(serverHold());
  await f.controller.requestPayment('wallet'); await f.controller.submitConfirmation();
  expect(f.controller.getState()).toMatchObject({ phase: 'denied', voucher: { reservationId: 'hold-1' } });
  expect(f.controller.getState().message).toContain('đang giữ một voucher');
});

it('P1-C4: while a voucher request is not settled no method starts, 0 ₫ and cash included, and nothing is sent', async () => {
  const f = setup(); f.server.wallet = walletSummary('500000'); declared(f, 120000);
  await f.coordinator.loadResource(f.key, 'cash');
  f.locked.now = true;
  for (const method of ['wallet', 'vnpay', 'no_charge', 'voucher_zero'] as const) {
    await f.controller.requestPayment(method); await f.controller.submitConfirmation();
    expect(f.controller.getState()).toMatchObject({ phase: 'denied', confirmation: null });
    expect(f.controller.getState().message).toContain('Chưa rõ kết quả giữ voucher');
  }
  await f.controller.requestCashConfirmation({ agreed: true }); await f.controller.submitConfirmation();
  expect(f.controller.getState().phase).toBe('denied');
  [f.transport.payWallet, f.transport.createVnpayUrl, f.transport.confirmCash, f.transport.confirmNoCharge, f.funded.wallet, f.funded.zero]
    .forEach((call) => expect(call).not.toHaveBeenCalled());
});

it('P1-C4: a confirmation already open is not sent once a voucher request becomes unclear', async () => {
  const f = setup(); f.server.wallet = walletSummary('500000');
  await f.controller.requestPayment('wallet');
  f.locked.now = true;
  await f.controller.submitConfirmation();
  expect(f.transport.payWallet).not.toHaveBeenCalled();
  f.locked.now = false;
  await f.controller.requestPayment('wallet'); await f.controller.submitConfirmation();
  expect(f.transport.payWallet).toHaveBeenCalledTimes(1);
});

it('says why the voucher is gone when the server ended the hold, and stays quiet when the customer let it go (P1-C4)', () => {
  const f = setup(); f.controller.setVoucher(voucher());
  f.controller.setVoucher(null, 'Voucher đã hết thời gian giữ.');
  expect(f.controller.getState()).toMatchObject({ voucher: null, message: 'Voucher đã hết thời gian giữ.' });
  f.controller.setVoucher(voucher()); f.controller.setVoucher(null);
  expect(f.controller.getState()).toMatchObject({ voucher: null, message: null });
});
