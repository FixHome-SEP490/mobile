import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { walletApi } from '../../api/wallet.api';
import type { WalletSummary, WithdrawalRequest } from '../../types/wallet.types';
import { earningBreakdownLines, getWalletSummaryDisplayRows } from './technician-wallet-presentation';
import TechnicianWalletScreen from './TechnicianWalletScreen';

jest.mock('../../components/customer/CustomerSkeleton', () => ({ __esModule: true, default: () => null }));
jest.mock('@react-navigation/native', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  return {
    useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }),
    useFocusEffect: (callback: () => void | (() => void)) =>
      ReactModule.useEffect(callback, [callback]),
  };
});

jest.mock('../../store', () => ({
  useAuthStore: () => ({ user: { id: 'tech-a' } }),
}));

jest.mock('../../api/wallet.api', () => ({
  walletApi: {
    getMyWallet: jest.fn(),
    getMyTransactions: jest.fn(),
    getMyWithdrawals: jest.fn(),
    topUp: jest.fn(),
    getMyBankAccount: jest.fn(),
    listBanks: jest.fn(),
    saveMyBankAccount: jest.fn(),
    requestWithdrawal: jest.fn(),
  },
}));

jest.mock('../../constants/theme', () => ({
  useAppTheme: () => ({
    isDark: false,
    colors: {
      background: '#ffffff',
      surface: '#ffffff',
      text: '#1a1714',
      textSecondary: '#5c554c',
      primary: '#2563eb',
      primaryStrong: '#1d4ed8',
      primarySoft: '#eff6ff',
      border: '#e2ddd6',
      divider: '#e2ddd6',
      error: '#b42318',
      tone: {
        success: { bg: '#e7f6f0', fg: '#0e8a5f', text: '#08734f' },
        warning: { bg: '#fef6e0', fg: '#b07d00', text: '#805b00' },
        danger: { bg: '#feeceb', fg: '#d92d20', text: '#b42318' },
        info: { bg: '#eaf1fe', fg: '#175cd3', text: '#175cd3' },
        neutral: { bg: '#efeee7', fg: '#7d7468', text: '#5c554c' },
      },
    },
  }),
}));

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    SafeAreaView: ({ children, ...props }: { children: React.ReactNode; [key: string]: unknown }) =>
      ReactModule.createElement(View, props, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

jest.mock('lucide-react-native', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Icon = () => ReactModule.createElement(View);
  return {
    AlertCircle: Icon,
    AlertTriangle: Icon,
    ArrowDownToLine: Icon,
    ChevronLeft: Icon,
    Landmark: Icon,
    Plus: Icon,
  };
});

jest.mock('../../components/StatusBadge', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const { Text: NativeText } = jest.requireActual<typeof import('react-native')>('react-native');
  return ({ view }: { view: { label: string } }) =>
    ReactModule.createElement(NativeText, null, view.label);
});

const mockWalletApi = walletApi as jest.Mocked<typeof walletApi>;

const summary: WalletSummary = {
  id: 'wallet-a',
  technicianId: 'tech-a',
  balance: 900_000,
  pendingWithdrawal: 120_000,
  processingWithdrawal: 80_000,
  minimumBalance: 200_000,
  minimumWithdrawal: 10_000,
  availableBalance: 780_000,
  withdrawableBalance: 580_000,
  eligibleForJobs: true,
};

const withdrawal: WithdrawalRequest = {
  id: 'wd-a',
  walletId: 'wallet-a',
  technicianId: 'tech-a',
  amount: 100_000,
  bankName: 'Vietcombank',
  bankAccountNumber: '0123456789',
  bankAccountName: 'PHAM DUC TOAN',
  status: 'PENDING',
  requestedAt: '2026-10-08T10:00:00.000Z',
};

function renderedText(renderer: ReactTestRenderer): string {
  return renderer.root
    .findAllByType(Text)
    .map((node) => {
      const children = node.props.children;
      return Array.isArray(children) ? children.join('') : String(children ?? '');
    })
    .join('\n')
    .replace(/\u00a0/g, ' ');
}

async function renderScreen(): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(TechnicianWalletScreen));
  });
  return renderer;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockWalletApi.getMyWallet.mockResolvedValue(summary);
  mockWalletApi.getMyTransactions.mockResolvedValue({
    data: [],
    meta: { page: 1, limit: 15, total: 0, totalPages: 1 },
  });
  mockWalletApi.getMyWithdrawals.mockResolvedValue({
    data: [withdrawal],
    meta: { page: 1, limit: 15, total: 1, totalPages: 1 },
  });
  mockWalletApi.getMyBankAccount.mockResolvedValue(null);
  mockWalletApi.listBanks.mockResolvedValue([]);
});

describe('technician wallet presentation', () => {
  it('shows backend available, pending, and processing amounts as separate values', async () => {
    const renderer = await renderScreen();
    const text = renderedText(renderer);

    expect(text).toContain('Số dư khả dụng');
    expect(text).toContain('780.000 ₫');
    expect(text).toContain('Chờ rút');
    expect(text).toContain('120.000 ₫');
    expect(text).toContain('Đang chuyển');
    expect(text).toContain('80.000 ₫');
    expect(text).toContain('Khoản đang chuyển đã được trừ khỏi số dư ví.');
    expect(text).toContain('Mức tối thiểu để nhận việc: 200.000 ₫');
    expect(text).toContain('Đủ điều kiện nhận việc');
    expect(mockWalletApi.topUp).not.toHaveBeenCalled();
    expect(mockWalletApi.requestWithdrawal).not.toHaveBeenCalled();
    expect(mockWalletApi.saveMyBankAccount).not.toHaveBeenCalled();
  });

  it('masks the withdrawal account in visible and accessibility text', async () => {
    const renderer = await renderScreen();
    const historyTab = renderer.root
      .findAllByType(TouchableOpacity)
      .find((button) =>
        button.findAllByType(Text).some((node) => node.props.children === 'Lịch sử rút tiền'),
      );

    expect(historyTab).toBeDefined();
    await act(async () => {
      historyTab?.props.onPress();
    });

    const accountRow = renderer.root
      .findAllByType(Text)
      .find((node) => String(node.props.children).includes('Vietcombank'));

    expect(accountRow).toBeDefined();
    expect(accountRow?.props.children).toEqual(['Vietcombank', ' · ', '•••• 6789']);
    expect(accountRow?.props.accessibilityLabel).toBe('Vietcombank, tài khoản •••• 6789');
    expect(JSON.stringify(accountRow?.props)).not.toContain('0123456789');
  });

  it('does not turn a missing processing amount into a displayed zero', async () => {
    mockWalletApi.getMyWallet.mockResolvedValue({ ...summary, processingWithdrawal: undefined });
    const renderer = await renderScreen();

    expect(renderedText(renderer)).toContain('Chưa xác định');
  });
});

describe('V3 C03 security reserve row', () => {
  const base = { availableBalance: 1200000, withdrawableBalance: 500000, pendingWithdrawal: 0, processingWithdrawal: 0 };
  it('shows a held reserve as its own line before what can be withdrawn', () => {
    expect(getWalletSummaryDisplayRows({ ...base, securityReserveHeld: 500000 }).map((r) => [r.key, r.label, r.value])).toEqual([
      ['availableBalance', 'Số dư khả dụng', 1200000],
      ['securityReserveHeld', 'Khoản bảo đảm đang giữ', 500000],
      ['withdrawableBalance', 'Có thể rút', 500000],
      ['pendingWithdrawal', 'Chờ rút', 0],
      ['processingWithdrawal', 'Đang chuyển', 0],
    ]);
  });
  it('hides it when nothing is held or the server is older', () => {
    expect(getWalletSummaryDisplayRows({ ...base, securityReserveHeld: 0 }).some((r) => r.key === 'securityReserveHeld')).toBe(false);
    expect(getWalletSummaryDisplayRows(base).some((r) => r.key === 'securityReserveHeld')).toBe(false);
  });
});

describe('earning breakdown lines (bug 429)', () => {
  const invoice = {
    laborTotal: 1500000, partsTotal: 750000, grandTotal: 2250000, commissionAmount: 150000, commissionRateSnapshot: 0.1,
    partsWarrantyOpsFee: 62250, partsWarrantyOpsRateSnapshot: 0.083, fixHomePartsTotal: 0, shippingFee: 0,
  };

  it('shows the service fee with its labour rate and the server parts fee with its parts rate', () => {
    const lines = earningBreakdownLines(invoice, 2037750);
    expect(lines.map((l) => [l.key, l.label, l.value])).toEqual([
      ['labor', 'Tiền công', 1500000],
      ['parts', 'Linh kiện', 750000],
      ['grand', 'Khách thanh toán', 2250000],
      ['serviceFee', 'Phí dịch vụ (10% tiền công)', 150000],
      ['partsFee', 'Phí linh kiện (8,3% tiền linh kiện)', 62250],
      ['credited', 'Thực nhận vào ví', 2037750],
    ]);
    expect(lines.some((l) => /Phí nền tảng/.test(l.label))).toBe(false);
  });

  it('uses the server parts fee instead of the remainder when they differ', () => {
    // A shipping share withheld elsewhere would inflate a subtraction; the server number wins.
    const lines = earningBreakdownLines(invoice, 2000000);
    expect(lines.find((l) => l.key === 'partsFee')?.value).toBe(62250);
  });

  it('falls back to the remainder only for an invoice without the parts fee field', () => {
    const { partsWarrantyOpsFee: _fee, partsWarrantyOpsRateSnapshot: _rate, ...older } = invoice;
    const lines = earningBreakdownLines(older, 2037750);
    expect(lines.find((l) => l.key === 'partsFee')).toMatchObject({ label: 'Phí linh kiện (8,3% tiền linh kiện)', value: 62250 });
  });
});
