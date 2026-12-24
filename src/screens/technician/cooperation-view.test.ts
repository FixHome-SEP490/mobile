import { previewReserveText } from './cooperation-view';

const reserve = { status: 'QUOTED' as const, amountVnd: 500000, live: false, sufficient: true, sandbox: false, sharedHold: null };

describe('previewReserveText (L06 sharedHold)', () => {
  it('shows the reused hold with its own amount, not the configured level', () => {
    const text = previewReserveText({ ...reserve, sharedHold: { id: 'h', amountVnd: 300000 } });
    expect(text).toContain('dùng lại khoản đang giữ');
    expect(text).toContain('300.000');
    expect(text).not.toContain('500.000');
  });
  it('says the sandbox ledger does not touch the wallet', () => {
    expect(previewReserveText({ ...reserve, sandbox: true, sharedHold: { id: 'h', amountVnd: 300000 } })).toContain('ví của bạn không bị trừ');
  });
  it('keeps the current level wording without a shared hold', () => {
    expect(previewReserveText(reserve)).toContain('mức hiện hành');
  });
});
