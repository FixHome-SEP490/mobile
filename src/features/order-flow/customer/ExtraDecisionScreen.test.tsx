import React from 'react';
import { Image } from 'react-native';
import { act, create } from 'react-test-renderer';
import type { OrderSessionKey, OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import ExtraDecisionScreen from './ExtraDecisionScreen';
import { createCustomerExtraCostDecisionController } from './customer-extra-cost-controller';
import { createOrderCommandJournal } from '../runtime/order-command-journal';
let mockActualController: ReturnType<typeof createCustomerExtraCostDecisionController> | null = null;

const COST_ID_1 = 'extra-cost-1';
const COST_ID_2 = 'extra-cost-2';

let mockKey: OrderSessionKey;
let mockSnapshot: OrderSessionSnapshot;
let mockJournalList: unknown[] = [];
let mockState: any;
const mockPrepareDecision = jest.fn();
const mockSubmitDecision = jest.fn();
const mockVerify = jest.fn();
const mockReset = jest.fn();
const mockRefresh: jest.Mock = jest.fn(async () => {});
const mockLoadResource: jest.Mock = jest.fn(async () => {});
const mockNavigate: jest.Mock = jest.fn();
const mockGoBack: jest.Mock = jest.fn();

jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({
    key: mockKey,
    snapshot: mockSnapshot,
    refresh: (...args: unknown[]) => mockRefresh(...args),
    loadResource: (...args: unknown[]) => mockLoadResource(...args),
    journal: { list: () => mockJournalList },
  }),
}));

jest.mock('./useCustomerExtraCostDecision', () => ({
  useCustomerExtraCostDecision: () => ({
    controller: mockActualController ?? {
      prepareDecision: (...args: unknown[]) => mockPrepareDecision(...args),
      submitDecision: (...args: unknown[]) => mockSubmitDecision(...args),
      verify: (...args: unknown[]) => mockVerify(...args),
      reset: (...args: unknown[]) => mockReset(...args),
    },
    state: mockActualController?.getState() ?? mockState,
  }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: (...args: unknown[]) => mockNavigate(...args),
    goBack: (...args: unknown[]) => mockGoBack(...args),
  }),
  useIsFocused: () => true,
}));

jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});

jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

function createBaseSnapshot(extrasList: any[] = []) {
  const key: OrderSessionKey = { userId: 'cust-1', role: 'customer', sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource(
    {
      id: 'order-1',
      code: 'SO-1',
      serviceName: 'Sửa điều hòa',
      status: 'UNDER_REPAIR',
      pricingMode: 'INSPECTION_REQUIRED',
      customerName: 'Khách hàng',
      technician: { id: 'tech-1', fullName: 'Thợ chính' },
      createdAt: '2026-10-14T00:00:00Z',
    } as any,
    1,
    1,
  );
  snapshot.resources.extras = readyResource(extrasList, 1, 1);
  return { key, snapshot };
}

describe('ExtraDecisionScreen (C07)', () => {
  it('real frozen controller approves the first root and can reject the next root', async () => {
    const itemId = '99999999-8888-4777-8666-000000000001';
    const costs = [COST_ID_1, COST_ID_2].map(id => ({ id, serviceOrderId: 'order-1', status: 'PENDING_APPROVAL', expiresAt: '2099-01-01', reason: 'Thay van', totalLaborDelta: 100000, items: [{ id: itemId, type: 'labor', description: 'Công', quantity: 2, unitPrice: 50000 }] }));
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot(costs));
    const journal = createOrderCommandJournal({ getItem: async () => null, setItem: async () => {} });
    await journal.restore();
    const approve = jest.fn(async (id: string) => { costs.find(c => c.id === id)!.status = 'APPROVED'; });
    const reject = jest.fn(async (id: string) => { costs.find(c => c.id === id)!.status = 'REJECTED'; });
    mockActualController = createCustomerExtraCostDecisionController({ journal, isCurrent: () => true, readCoordinator: { getSnapshot: () => mockSnapshot, refreshOrderSession: async () => {}, loadResource: async () => {} } as any, transport: { approveCost: approve, rejectCost: reject, getAdditionalCosts: async () => costs as any } });
    let tree: any;
    act(() => { tree = create(<ExtraDecisionScreen />); });
    act(() => { tree.root.findByProps({ testID: 'extra-approve' }).props.onPress(); });
    await act(async () => { await tree.root.findByProps({ testID: 'extra-confirm-submit' }).props.onPress(); });
    expect(approve).toHaveBeenCalledWith(COST_ID_1);
    expect(mockActualController.getState().phase).toBe('resolved');
    mockSnapshot = { ...mockSnapshot, resources: { ...mockSnapshot.resources, extras: readyResource([...costs] as any, 2, 2) } };
    act(() => { tree.update(<ExtraDecisionScreen />); });
    expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(false);
    act(() => { tree.root.findByProps({ testID: 'extra-reject' }).props.onPress(); });
    await act(async () => { await tree.root.findByProps({ testID: 'extra-confirm-submit' }).props.onPress(); });
    expect(reject).toHaveBeenCalledWith(COST_ID_2, undefined);
  });
  it('prepares the decision and rejects stale confirmed handlers', () => {
    const itemId = '99999999-8888-4777-8666-000000000001';
    const costs = [COST_ID_1, COST_ID_2].map(id => ({ id, serviceOrderId: 'order-1', status: 'PENDING_APPROVAL', reason: 'Thay linh kiện', expiresAt: '2099-01-01', totalLaborDelta: 100000, items: [{ id: itemId, type: 'labor', description: 'Công', quantity: 2, unitPrice: 50000 }] }));
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot(costs));
    let tree: any;
    act(() => { tree = create(<ExtraDecisionScreen />); });
    act(() => { tree.root.findByProps({ testID: 'extra-approve' }).props.onPress(); });
    expect(mockPrepareDecision).toHaveBeenCalledWith(mockKey, COST_ID_1, 'approve');
    const staleSubmit = tree.root.findByProps({ testID: 'extra-confirm-submit' }).props.onPress;
    act(() => { tree.root.findByProps({ testID: `extra-select-proposal-${COST_ID_2}` }).props.onPress(); });
    act(() => { staleSubmit(); });
    expect(mockSubmitDecision).not.toHaveBeenCalled();
  });

  it('does not label the next independent pending proposal as resolved', () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([{ id: COST_ID_2, serviceOrderId: 'order-1', status: 'PENDING_APPROVAL', reason: 'Công', expiresAt: '2099-01-01', items: [] }]));
    mockState = { ...mockState, phase: 'resolved', targetCostId: COST_ID_1, actionSuccess: 'Đã duyệt chi phí phát sinh thành công!' };
    let tree: any;
    act(() => { tree = create(<ExtraDecisionScreen />); });
    expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(false);
    expect(JSON.stringify(tree.toJSON())).not.toContain('Đã duyệt chi phí phát sinh thành công!');
  });
  beforeEach(() => {
    jest.clearAllMocks();
    mockActualController = null;
    mockJournalList = [];
    mockState = {
      phase: 'idle',
      operation: null,
      targetCostId: null,
      action: null,
      error: null,
      actionSuccess: null,
      resolvedEntityId: null,
    };
  });

  it('renders pending extra cost proposal with items and total', () => {
    const singleProposal = [
      {
        id: COST_ID_1,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Hỏng van áp suất gas',
        totalAmount: 350000,
        expiresAt: '2099-10-15T00:00:00Z',
        items: [
          {
            id: 'item-1',
            type: 'labor',
            description: 'Công thay van áp suất',
            quantity: 1,
            unitPrice: 150000,
            lineTotal: 150000,
          },
        ],
      },
    ];

    const { key, snapshot } = createBaseSnapshot(singleProposal);
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    act(() => {
      tree = create(<ExtraDecisionScreen />);
    });

    const root = tree.root;
    expect(root.findByProps({ testID: 'extra-approve' })).toBeTruthy();
    expect(root.findByProps({ testID: 'extra-reject' })).toBeTruthy();
    expect(root.findByProps({ testID: 'extra-total-amount' })).toBeTruthy();
  });

  it('supports selecting between multiple independent pending proposals', () => {
    const multipleProposals = [
      {
        id: COST_ID_1,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Phát sinh 1',
        totalAmount: 100000,
        expiresAt: '2099-10-15T00:00:00Z',
        items: [{ id: 'item-1', type: 'labor', description: 'Công 1', quantity: 1, unitPrice: 100000 }],
      },
      {
        id: COST_ID_2,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Phát sinh 2',
        totalAmount: 200000,
        expiresAt: '2099-10-15T00:00:00Z',
        items: [{ id: 'item-2', type: 'labor', description: 'Công 2', quantity: 1, unitPrice: 200000 }],
      },
    ];

    const { key, snapshot } = createBaseSnapshot(multipleProposals);
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    act(() => {
      tree = create(<ExtraDecisionScreen />);
    });

    const root = tree.root;
    const selector = root.findByProps({ testID: 'extra-proposal-selector' });
    expect(selector).toBeTruthy();

    const selectBtn2 = root.findByProps({ testID: `extra-select-proposal-${COST_ID_2}` });
    act(() => {
      selectBtn2.props.onPress();
    });

    expect(mockReset).toHaveBeenCalled();
  });

  it('triggers prepareDecision and shows confirm sheet for approve', () => {
    const singleProposal = [
      {
        id: COST_ID_1,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Lý do hợp lý',
        totalAmount: 150000,
        expiresAt: '2099-10-15T00:00:00Z',
        items: [{ id: 'item-1', type: 'labor', description: 'Công', quantity: 1, unitPrice: 150000 }],
      },
    ];

    const { key, snapshot } = createBaseSnapshot(singleProposal);
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    act(() => {
      tree = create(<ExtraDecisionScreen />);
    });

    const root = tree.root;
    const approveBtn = root.findByProps({ testID: 'extra-approve' });

    act(() => {
      approveBtn.props.onPress();
    });

    expect(mockPrepareDecision).toHaveBeenCalledWith(mockKey, COST_ID_1, 'approve');

    // Confirm sheet visible
    const confirmSubmit = root.findByProps({ testID: 'extra-confirm-submit' });
    expect(confirmSubmit).toBeTruthy();

    act(() => {
      confirmSubmit.props.onPress();
    });

    expect(mockSubmitDecision).toHaveBeenCalledWith(mockKey, COST_ID_1, 'approve');
  });

  it('triggers prepareDecision and shows reject sheet stating base repair is preserved', () => {
    const singleProposal = [
      {
        id: COST_ID_1,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Thay dây đồng',
        totalAmount: 120000,
        expiresAt: '2099-10-15T00:00:00Z',
        items: [{ id: 'item-1', type: 'labor', description: 'Công', quantity: 1, unitPrice: 120000 }],
      },
    ];

    const { key, snapshot } = createBaseSnapshot(singleProposal);
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    act(() => {
      tree = create(<ExtraDecisionScreen />);
    });

    const root = tree.root;
    const rejectBtn = root.findByProps({ testID: 'extra-reject' });

    act(() => {
      rejectBtn.props.onPress();
    });

    expect(mockPrepareDecision).toHaveBeenCalledWith(mockKey, COST_ID_1, 'reject');

    const confirmSheet = root.findByProps({ testID: 'extra-confirm-sheet' });
    expect(confirmSheet).toBeTruthy();

    const confirmSubmit = root.findByProps({ testID: 'extra-confirm-submit' });
    act(() => {
      confirmSubmit.props.onPress();
    });

    expect(mockSubmitDecision).toHaveBeenCalledWith(mockKey, COST_ID_1, 'reject');
  });

  it('disables decision when proposal has expired on server', () => {
    const expiredProposal = [
      {
        id: COST_ID_1,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Hết hạn',
        totalAmount: 100000,
        expiresAt: '2020-01-01T00:00:00Z', // in the past
        items: [{ id: 'item-1', type: 'labor', description: 'Công', quantity: 1, unitPrice: 100000 }],
      },
    ];

    const { key, snapshot } = createBaseSnapshot(expiredProposal);
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    act(() => {
      tree = create(<ExtraDecisionScreen />);
    });

    const root = tree.root;
    const approveBtn = root.findByProps({ testID: 'extra-approve' });
    expect(approveBtn.props.disabled).toBe(true);

    const rejectBtn = root.findByProps({ testID: 'extra-reject' });
    expect(rejectBtn.props.disabled).toBe(true);
  });

  it('cancels confirm sheet without posting', () => {
    const singleProposal = [
      {
        id: COST_ID_1,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Lý do',
        totalAmount: 150000,
        expiresAt: '2099-10-15T00:00:00Z',
        items: [{ id: 'item-1', type: 'labor', description: 'Công', quantity: 1, unitPrice: 150000 }],
      },
    ];

    const { key, snapshot } = createBaseSnapshot(singleProposal);
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    act(() => {
      tree = create(<ExtraDecisionScreen />);
    });

    const root = tree.root;
    act(() => {
      root.findByProps({ testID: 'extra-approve' }).props.onPress();
    });

    const cancelBtn = root.findByProps({ testID: 'extra-confirm-cancel' });
    const cancelledSubmit = root.findByProps({ testID: 'extra-confirm-submit' }).props.onPress;
    act(() => {
      cancelBtn.props.onPress();
      cancelledSubmit();
    });

    expect(mockReset).toHaveBeenCalled();
    expect(mockSubmitDecision).not.toHaveBeenCalled();
  });

  it('renders read-only notice for historical or unverified access', () => {
    const { key, snapshot } = createBaseSnapshot([]);
    snapshot.access = 'historical';
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    act(() => {
      tree = create(<ExtraDecisionScreen />);
    });

    const root = tree.root;
    expect(root.findAllByProps({ testID: 'extra-approve' }).length).toBe(0);
  });

  it('shows partDeclarations block before total without changing total amount', () => {
    const proposalWithParts = [
      {
        id: 'extra-parts-1',
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        reason: 'Thay tụ mới',
        totalLaborDelta: 150000,
        expiresAt: '2099-10-15T00:00:00Z',
        items: [{ id: 'item-1', type: 'labor', description: 'Công thay tụ', quantity: 1, unitPrice: 150000, lineTotal: 150000 }],
        partDeclarations: [
          {
            id: 'pd-1',
            serviceOrderId: 'order-1',
            quotationId: null,
            additionalCostRequestId: 'extra-parts-1',
            name: 'Tụ 35uF',
            brandModel: 'Daikin',
            quantity: 1,
            source: 'technician_bought',
            referencePriceVnd: 600000,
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
      },
    ];
    const { key, snapshot } = createBaseSnapshot(proposalWithParts);
    mockKey = key;
    mockSnapshot = snapshot;
    let tree: any;
    act(() => { tree = create(<ExtraDecisionScreen />); });
    const partsBlock = tree.root.findByProps({ testID: 'extra-part-declarations' });
    expect(partsBlock).toBeTruthy();
    const out = JSON.stringify(tree.toJSON()).replace(/","/g, '');
    expect(out).toContain('Tụ 35uF');
    expect(out).toContain('Tiền linh kiện đã nằm trong tổng thanh toán');
    expect(out).toContain('150.000');
  });

  it('labels each line as FixHome list price or the technician\'s own price', async () => {
    const mk = (id: string, priceSource: string, extra: object = {}) => ({ id, type: 'labor', description: id, quantity: 1, unitPrice: 100000, priceSource, ...extra });
    const costs = [{ id: COST_ID_1, serviceOrderId: 'order-1', status: 'PENDING_APPROVAL', expiresAt: '2099-01-01', reason: 'Thêm việc', totalLaborDelta: 200000, items: [mk('Vệ sinh', 'catalog', { scopeSnapshot: 'Gồm xịt dàn' }), mk('Thay ống', 'custom')] }];
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot(costs));
    let tree: any;
    act(() => { tree = create(<ExtraDecisionScreen />); });
    const out = JSON.stringify(tree.toJSON());
    expect(out).toContain('Giá niêm yết FixHome');
    expect(out).toContain('Giá thợ tự đề xuất');
    expect(out).toContain('Gồm xịt dàn');
  });

  describe('photos the technician attached', () => {
    const cost = (evidenceUrls?: string[]) => ({ id: COST_ID_1, serviceOrderId: 'order-1', status: 'PENDING_APPROVAL', expiresAt: '2099-01-01', reason: 'Thêm việc', totalLaborDelta: 100000, evidenceUrls,
      items: [{ id: 'i1', type: 'labor', description: 'Công', quantity: 1, unitPrice: 100000, priceSource: 'custom' }] });

    it('shows them and opens one full size', async () => {
      ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([cost(['https://res.example/a.jpg', 'https://res.example/b.jpg'])]));
      let tree: any;
      act(() => { tree = create(<ExtraDecisionScreen />); });
      expect(tree.root.findByProps({ testID: 'extra-evidence' })).toBeTruthy();
      expect(tree.root.findAllByProps({ testID: 'extra-evidence-large' })).toHaveLength(0);
      act(() => { tree.root.findByProps({ testID: 'extra-evidence-1' }).props.onPress(); });
      expect(tree.root.findByProps({ testID: 'extra-evidence-large' }).props.source).toEqual({ uri: 'https://res.example/b.jpg' });
      act(() => { tree.root.findByProps({ testID: 'extra-evidence-close' }).props.onPress(); });
      expect(tree.root.findAllByProps({ testID: 'extra-evidence-large' })).toHaveLength(0);
    });

    it('hides the card when there are no photos', () => {
      ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([cost(undefined)]));
      let tree: any;
      act(() => { tree = create(<ExtraDecisionScreen />); });
      expect(tree.root.findAllByProps({ testID: 'extra-evidence' })).toHaveLength(0);
    });

    it('reloads once when a link has expired, then tells the customer', () => {
      ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([cost(['https://res.example/a.jpg'])]));
      let tree: any;
      act(() => { tree = create(<ExtraDecisionScreen />); });
      const failImage = () => act(() => { tree.root.findAllByType(Image)[0].props.onError(); });
      failImage();
      expect(mockRefresh).toHaveBeenCalledTimes(1);
      expect(tree.root.findAllByProps({ testID: 'extra-evidence-error' })).toHaveLength(0);
      failImage();
      expect(mockRefresh).toHaveBeenCalledTimes(1);
      expect(tree.root.findByProps({ testID: 'extra-evidence-error' })).toBeTruthy();
    });
  });

});

describe('offline order read (night 27/12)', () => {
  const cost = { id: COST_ID_1, serviceOrderId: 'order-1', status: 'PENDING_APPROVAL', expiresAt: '2099-01-01', reason: 'Thay van', totalLaborDelta: 100000, items: [{ id: '99999999-8888-4777-8666-000000000001', type: 'labor', description: 'Công thay van', quantity: 1, unitPrice: 100000 }] };
  beforeEach(() => { mockActualController = null; mockState = { phase: 'idle', operation: null, targetCostId: null, action: null, error: null, actionSuccess: null, resolvedEntityId: null }; mockJournalList = []; mockRefresh.mockClear(); });

  it('a failed read keeps the proposal on screen, names the network, waits with the decision and offers Thử lại', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([cost]));
    const good = mockSnapshot;
    let tree: any;
    act(() => { tree = create(<ExtraDecisionScreen />); });
    mockSnapshot = { ...good, order: { status: 'error', requestSeq: 2, error: 'unavailable' }, resources: { ...good.resources, extras: { status: 'error', requestSeq: 2, error: 'unavailable' } } };
    act(() => { tree.update(<ExtraDecisionScreen />); });
    const all = JSON.stringify(tree.toJSON());
    expect(all).not.toContain('Không mở được bước này');
    expect(all).toContain('Mạng chập chờn nên chưa tải được đơn');
    expect(all).toContain('Công thay van');
    expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(true);
    await act(async () => { tree.root.findByProps({ testID: 'extra-offline-retry' }).props.onPress(); });
    expect(mockRefresh).toHaveBeenCalledWith('manual');
    mockSnapshot = { ...good, order: readyResource((good.order as any).data, 3, 3), resources: { ...good.resources, extras: readyResource([cost] as any, 3, 3) } };
    act(() => { tree.update(<ExtraDecisionScreen />); });
    expect(tree.root.findAllByProps({ testID: 'extra-offline' })).toHaveLength(0);
    expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(false);
  });

  describe('SM-03: a cost reported to the manager', () => {
    const cost = (over: object = {}) => ({ id: COST_ID_1, serviceOrderId: 'order-1', status: 'PENDING_APPROVAL', reason: 'Thay van', expiresAt: '2099-01-01', totalLaborDelta: 100000, items: [], dispute: null, ...over });
    const review = (status: string) => ({ supportCaseId: 'case-1', caseCode: 'HS-1', status, conclusionText: null, decidedAt: null });
    const show = (rows: any[]) => {
      mockActualController = null;
      mockState = { phase: 'idle', operation: null, targetCostId: null, action: null, error: null, actionSuccess: null, resolvedEntityId: null };
      ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot(rows));
      let tree: any;
      act(() => { tree = create(<ExtraDecisionScreen />); });
      return tree;
    };
    const has = (tree: any, testID: string) => tree.root.findAllByProps({ testID }).length > 0;

    it('offers the report next to the decision, and not on an older server', () => {
      const tree = show([cost()]);
      expect(has(tree, 'extra-report')).toBe(true);
      expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(false);
      expect(has(show([cost({ dispute: undefined })]), 'extra-report')).toBe(false);
    });

    it('locks approve and refuse while the case is open, even past the deadline, without saying it ran out', () => {
      const tree = show([cost({ dispute: review('OPEN'), expiresAt: '2020-01-01' })]);
      expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(true);
      expect(has(tree, 'extra-reject')).toBe(false);
      expect(has(tree, 'extra-report')).toBe(false);
      expect(has(tree, 'quote-case-card')).toBe(true);
      expect(JSON.stringify(tree.toJSON())).not.toContain('hết hạn');
    });

    it('locks only that cost: another one waiting is shown first and can be decided', () => {
      const tree = show([cost({ dispute: review('OPEN') }), cost({ id: COST_ID_2 })]);
      expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(false);
      act(() => { tree.root.findByProps({ testID: `extra-select-proposal-${COST_ID_1}` }).props.onPress(); });
      expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(true);
    });

    it('can be decided again after a reasonable conclusion, and says why nothing waits after the other ones', () => {
      const tree = show([cost({ dispute: review('REASONABLE') })]);
      expect(tree.root.findByProps({ testID: 'extra-approve' }).props.disabled).toBe(false);
      expect(has(tree, 'extra-report')).toBe(false);
      expect(JSON.stringify(show([cost({ status: 'CANCELLED', dispute: review('UNREASONABLE') })]).toJSON())).toContain('Bạn không phải trả khoản này');
    });
  });
});
