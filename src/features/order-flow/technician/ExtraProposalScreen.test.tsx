import React from 'react';
import { act, create as renderCreate } from 'react-test-renderer';
import type { OrderSessionKey, OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import ExtraProposalScreen from './ExtraProposalScreen';
import { LaborCard } from './QuotationItemCards';
import { ExtraLaborPicker } from './ExtraLaborPicker';
import { ordersApi } from '../../../api/orders.api';
import { servicesApi } from '../../../api/services.api';

const mountedTrees: ReturnType<typeof renderCreate>[] = [];
const create: typeof renderCreate = (...args) => {
  const tree = renderCreate(...args);
  mountedTrees.push(tree);
  return tree;
};

afterEach(async () => {
  await act(async () => {
    mountedTrees.splice(0).forEach((tree) => tree.unmount());
  });
});

let mockKey: OrderSessionKey;
let mockSnapshot: OrderSessionSnapshot;
let mockJournalList: unknown[] = [];
let mockState: any;
let mockRouteParams: any = {};
const mockCreateProposal: jest.Mock = jest.fn();
const mockReviseProposal: jest.Mock = jest.fn();
const mockVerify: jest.Mock = jest.fn();
const mockReset: jest.Mock = jest.fn();
const mockRefresh: jest.Mock = jest.fn(async () => {});
const mockLoadResource: jest.Mock = jest.fn(async () => {});
const mockNavigate: jest.Mock = jest.fn();
const mockCapture: jest.Mock = jest.fn();
const mockGoBack: jest.Mock = jest.fn();
const mockSetParams: jest.Mock = jest.fn();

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

jest.mock('./useTechnicianExtraCost', () => ({
  useTechnicianExtraCost: () => ({
    controller: {
      createProposal: (...args: unknown[]) => mockCreateProposal(...args),
      reviseProposal: (...args: unknown[]) => mockReviseProposal(...args),
      verify: (...args: unknown[]) => mockVerify(...args),
      reset: (...args: unknown[]) => mockReset(...args),
    },
    state: mockState,
  }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: (...args: unknown[]) => mockNavigate(...args),
    goBack: (...args: unknown[]) => mockGoBack(...args),
    setParams: (...args: unknown[]) => mockSetParams(...args),
  }),
  useRoute: () => ({ params: mockRouteParams }),
  useIsFocused: () => true,
}));

jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});

jest.mock('./camera-capture', () => ({ captureCameraPhoto: (...args: unknown[]) => mockCapture(...args) }));

jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

function createBaseSnapshot(extrasList: any[] = [], orderOverrides: any = {}) {
  const key: OrderSessionKey = { userId: 'tech-1', role: 'technician', sessionGeneration: 1, serviceOrderId: 'order-1' };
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
      ...orderOverrides,
    } as any,
    1,
    1,
  );
  snapshot.resources.extras = readyResource(extrasList, 1, 1);
  return { key, snapshot };
}

describe('ExtraProposalScreen (T10)', () => {
  it('a confirmed payload cannot be sent into a new session scope', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    act(() => { tree.root.findByProps({ testID: 'proposal-reason-input' }).props.onChangeText('Công phát sinh'); });
    const labor = tree.root.findByType(LaborCard);
    act(() => { labor.props.onChange({ ...labor.props.row, description: 'Công', quantity: '1', unitPrice: '0' }); });
    act(() => { tree.root.findByProps({ testID: 'proposal-submit' }).props.onPress(); });
    const stale = tree.root.findByProps({ testID: 'proposal-confirm-submit' }).props.onPress;
    mockKey = { ...mockKey, sessionGeneration: 2 };
    mockSnapshot = { ...mockSnapshot, key: mockKey };
    await act(async () => { tree.update(<ExtraProposalScreen />); });
    act(() => { stale(); });
    expect(mockCreateProposal).not.toHaveBeenCalled();
    expect(tree.root.findByProps({ testID: 'proposal-reason-input' }).props.value).toBe('');
  });
  it('a settled creation marker does not freeze a fresh proposal', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    mockJournalList = [{ userId: 'tech-1', role: 'technician', serviceOrderId: 'order-1', operation: 'extra-create', intentId: 'old', entityId: 'order-1', status: 'resolved' }];
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    expect(tree.root.findByProps({ testID: 'proposal-reason-input' }).props.editable).toBe(true);
    expect(tree.root.findAllByProps({ testID: 'proposal-verify' })).toHaveLength(0);
  });

  it('keeps only digits in the labor price field', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    act(() => { tree.root.findByProps({ accessibilityLabel: 'Đơn giá' }).props.onChangeText('1.5e3'); });
    expect(tree.root.findByProps({ accessibilityLabel: 'Đơn giá' }).props.value).toBe('153');
  });

  it.each(['', '1000000000'])('rejects invalid money %p without creating a confirm', async price => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    act(() => { tree.root.findByProps({ testID: 'proposal-reason-input' }).props.onChangeText('Cần thay'); });
    act(() => { tree.root.findByProps({ accessibilityLabel: 'Nội dung công việc' }).props.onChangeText('Tiền công'); });
    act(() => { tree.root.findByProps({ accessibilityLabel: 'Đơn giá' }).props.onChangeText(price); });
    act(() => { tree.root.findByProps({ testID: 'proposal-submit' }).props.onPress(); });
    expect(tree.root.findAllByProps({ testID: 'proposal-confirm-sheet' })).toHaveLength(0);
    expect(mockCreateProposal).not.toHaveBeenCalled();
  });

  it('prefills only the exact revision and preserves valid metadata', async () => {
    mockRouteParams = { proposalId: 'cost-exact' };
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([{ id: 'cost-exact', serviceOrderId: 'order-1', technicianId: 'tech-1', status: 'PENDING_APPROVAL', expiresAt: '2099-01-01', reason: 'Lý do gốc', items: [{ id: 'line', type: 'labor', description: 'Tiền công gốc', quantity: 2, unitPrice: 150000, warrantyDays: 90 }] }]));
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    expect(tree.root.findByProps({ testID: 'proposal-reason-input' }).props.value).toBe('Lý do gốc');
    expect(tree.root.findByProps({ accessibilityLabel: 'Nội dung công việc' }).props.value).toBe('Tiền công gốc');
  });

  it('keeps parts of an older proposal out of the form and out of sight', async () => {
    mockRouteParams = { proposalId: 'cost-legacy' };
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([{ id: 'cost-legacy', serviceOrderId: 'order-1', technicianId: 'tech-1', status: 'PENDING_APPROVAL', expiresAt: '2099-01-01', reason: 'Lý do gốc', items: [
      { id: 'l1', type: 'labor', description: 'Tiền công gốc', quantity: 1, unitPrice: 100000, lineTotal: 100000 },
      { id: 'p1', type: 'PARTS', description: 'Tụ thợ mang', quantity: 2, unitPrice: 50000, lineTotal: 100000, partSource: 'technician' },
    ] }]));
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    expect(tree.root.findByProps({ accessibilityLabel: 'Nội dung công việc' }).props.value).toBe('Tiền công gốc');
    expect(tree.root.findAllByType(LaborCard)).toHaveLength(1);
    expect(JSON.stringify(tree.toJSON())).not.toContain('Tụ thợ mang');
  });

  it('a missing revision target never becomes an editable blank revision', async () => {
    mockRouteParams = { proposalId: 'missing' };
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    expect(tree.root.findAllByProps({ testID: 'proposal-reason-input' })).toHaveLength(0);
  });
  beforeEach(() => {
    jest.clearAllMocks();
    mockJournalList = [];
    mockRouteParams = {};
    mockState = {
      phase: 'idle',
      operation: null,
      targetId: null,
      revisingId: null,
      error: null,
      actionSuccess: null,
      resolvedEntityId: null,
    };
  });

  it('renders extra proposal form with initial labor row and estimate', async () => {
    const { key, snapshot } = createBaseSnapshot();
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    await act(async () => {
      tree = create(<ExtraProposalScreen />);
    });

    const root = tree.root;
    expect(root.findByProps({ testID: 'proposal-reason-input' })).toBeTruthy();
    expect(root.findByProps({ testID: 'proposal-submit' })).toBeTruthy();
    expect(root.findByProps({ testID: 'proposal-estimate-total' })).toBeTruthy();
  });

  it('validates empty reason and blocks submission', async () => {
    const { key, snapshot } = createBaseSnapshot();
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    await act(async () => {
      tree = create(<ExtraProposalScreen />);
    });

    const root = tree.root;
    const submitBtn = root.findByProps({ testID: 'proposal-submit' });

    act(() => {
      submitBtn.props.onPress();
    });

    // Confirmation should not appear because reason is empty
    expect(root.findAllByProps({ testID: 'proposal-confirm-sheet' }).length).toBe(0);
    expect(mockCreateProposal).not.toHaveBeenCalled();
  });

  it('submits new proposal after confirming', async () => {
    const { key, snapshot } = createBaseSnapshot();
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    await act(async () => {
      tree = create(<ExtraProposalScreen />);
    });

    const root = tree.root;
    const reasonInput = root.findByProps({ testID: 'proposal-reason-input' });

    act(() => {
      reasonInput.props.onChangeText('Cần thay tụ điện bị chập cháy');
    });

    // Row description & price
    const descInput = root.findByProps({ accessibilityLabel: 'Nội dung công việc' });
    const priceInput = root.findByProps({ accessibilityLabel: 'Đơn giá' });

    act(() => {
      descInput.props.onChangeText('Công thay tụ');
    });
    act(() => {
      priceInput.props.onChangeText('150000');
    });

    const submitBtn = root.findByProps({ testID: 'proposal-submit' });
    act(() => {
      submitBtn.props.onPress();
    });

    // Confirm sheet visible
    expect(root.findByProps({ testID: 'proposal-confirm-sheet' })).toBeTruthy();

    const confirmSubmitBtn = root.findByProps({ testID: 'proposal-confirm-submit' });
    act(() => {
      confirmSubmitBtn.props.onPress();
    });

    expect(mockCreateProposal).toHaveBeenCalledWith(
      mockKey,
      expect.objectContaining({
        reason: 'Cần thay tụ điện bị chập cháy',
        items: expect.arrayContaining([
          expect.objectContaining({
            description: 'Công thay tụ',
            unitPrice: 150000,
          }),
        ]),
      }),
    );
  });

  it('submits revision when route param has proposalId and target is valid', async () => {
    const existingCost = {
      id: 'cost-pending-1',
      serviceOrderId: 'order-1',
      technicianId: 'tech-1',
      status: 'PENDING_APPROVAL',
      reason: 'Bản cũ',
      expiresAt: '2099-10-15T00:00:00Z',
      items: [],
    };
    const { key, snapshot } = createBaseSnapshot([existingCost]);
    mockKey = key;
    mockSnapshot = snapshot;
    mockRouteParams = { proposalId: 'cost-pending-1' };

    let tree: any;
    await act(async () => {
      tree = create(<ExtraProposalScreen />);
    });

    const root = tree.root;
    const reasonInput = root.findByProps({ testID: 'proposal-reason-input' });
    act(() => {
      reasonInput.props.onChangeText('Sửa lý do và thêm linh kiện');
    });

    const descInput = root.findByProps({ accessibilityLabel: 'Nội dung công việc' });
    const priceInput = root.findByProps({ accessibilityLabel: 'Đơn giá' });
    act(() => {
      descInput.props.onChangeText('Công kiểm tra lại');
    });
    act(() => {
      priceInput.props.onChangeText('100000');
    });

    const submitBtn = root.findByProps({ testID: 'proposal-submit' });
    act(() => {
      submitBtn.props.onPress();
    });

    const confirmSubmitBtn = root.findByProps({ testID: 'proposal-confirm-submit' });
    act(() => {
      confirmSubmitBtn.props.onPress();
    });

    expect(mockReviseProposal).toHaveBeenCalledWith(
      mockKey,
      'cost-pending-1',
      expect.objectContaining({
        reason: 'Sửa lý do và thêm linh kiện',
      }),
    );
  });

  it('blocks revision if target cost is expired or not pending', async () => {
    const expiredCost = {
      id: 'cost-expired-1',
      serviceOrderId: 'order-1',
      technicianId: 'tech-1',
      status: 'PENDING_APPROVAL',
      reason: 'Hết hạn',
      expiresAt: '2020-01-01T00:00:00Z',
      items: [],
    };
    const { key, snapshot } = createBaseSnapshot([expiredCost]);
    mockKey = key;
    mockSnapshot = snapshot;
    mockRouteParams = { proposalId: 'cost-expired-1' };

    let tree: any;
    await act(async () => {
      tree = create(<ExtraProposalScreen />);
    });

    const root = tree.root;
    expect(root.findAllByProps({ testID: 'proposal-submit' }).length).toBe(0);
  });

  it('cancels confirmation without sending', async () => {
    const { key, snapshot } = createBaseSnapshot();
    mockKey = key;
    mockSnapshot = snapshot;

    let tree: any;
    await act(async () => {
      tree = create(<ExtraProposalScreen />);
    });

    const root = tree.root;
    act(() => {
      root.findByProps({ testID: 'proposal-reason-input' }).props.onChangeText('Lý do');
    });
    act(() => {
      root.findByProps({ accessibilityLabel: 'Nội dung công việc' }).props.onChangeText('Mô tả');
    });
    act(() => {
      root.findByProps({ accessibilityLabel: 'Đơn giá' }).props.onChangeText('100000');
    });

    act(() => {
      root.findByProps({ testID: 'proposal-submit' }).props.onPress();
    });

    expect(root.findByProps({ testID: 'proposal-confirm-sheet' })).toBeTruthy();

    const cancelBtn = root.findByProps({ testID: 'proposal-confirm-cancel' });
    act(() => {
      cancelBtn.props.onPress();
    });

    expect(root.findAllByProps({ testID: 'proposal-confirm-sheet' }).length).toBe(0);
    expect(mockCreateProposal).not.toHaveBeenCalled();
  });

  it('returning from the after-photo screen reloads owned evidence and keeps the draft', async () => {
    mockRouteParams = {};
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    mockSnapshot.resources.evidence = readyResource([], 1, 1);
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    act(() => { tree.root.findByProps({ testID: 'proposal-reason-input' }).props.onChangeText('Thay van sau sửa chữa'); });
    mockLoadResource.mockClear();
    mockSetParams.mockClear();
    mockRouteParams = { capturedAfter: true };
    await act(async () => { tree.update(<ExtraProposalScreen />); });
    expect(mockLoadResource).toHaveBeenCalledWith('evidence');
    expect(mockSetParams).toHaveBeenCalledWith({ capturedAfter: undefined });
    expect(tree.root.findByProps({ testID: 'proposal-reason-input' }).props.value).toBe('Thay van sau sửa chữa');
    expect(mockCreateProposal).not.toHaveBeenCalled();
  });

  describe('taking a photo inside the proposal', () => {
    const shot = { ok: true, asset: { source: 'camera', uri: 'file:///p.jpg', name: 'p.jpg', type: 'image/jpeg', sizeBytes: 10 } };
    const uploaded = { id: 'ph-new', serviceOrderId: 'order-1', uploaderId: 'tech-1', type: 'ADDITIONAL', mediaUrl: 'https://res.cloudinary.com/fixture/image/authenticated/s--new--/v1/ph-new.jpg', createdAt: '' };
    afterEach(() => { jest.restoreAllMocks(); });

    async function mountEmpty() {
      mockRouteParams = {};
      ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
      mockSnapshot.resources.evidence = readyResource([], 1, 1);
      let tree: any;
      await act(async () => { tree = create(<ExtraProposalScreen />); });
      return tree;
    }

    it('uploads it as an ADDITIONAL photo, reloads the list and selects it', async () => {
      mockCapture.mockResolvedValue(shot);
      const upload = jest.spyOn(ordersApi, 'uploadEvidenceAdditional').mockResolvedValue({ id: 'ph-new' });
      mockLoadResource.mockImplementation(async (name: string) => {
        if (name === 'evidence') mockSnapshot = { ...mockSnapshot, resources: { ...mockSnapshot.resources, evidence: readyResource([uploaded] as any, 2, 2) } };
      });
      const tree = await mountEmpty();
      await act(async () => { tree.root.findByProps({ testID: 'proposal-capture-photo' }).props.onPress(); });
      await act(async () => { tree.update(<ExtraProposalScreen />); });
      expect(upload).toHaveBeenCalledWith('order-1', { uri: 'file:///p.jpg', name: 'p.jpg', type: 'image/jpeg' });
      expect(tree.root.findByProps({ testID: 'proposal-evidence-ph-new' })).toBeTruthy();
      expect(tree.root.findAllByProps({ testID: 'proposal-evidence-ph-new' }).some((n: any) => n.props.accessibilityState?.checked === true)).toBe(true);
      expect(mockNavigate).not.toHaveBeenCalled();
      mockLoadResource.mockReset();
    });

    it('does nothing when the technician cancels the camera', async () => {
      mockCapture.mockResolvedValue({ ok: false, reason: 'cancelled', message: 'Bạn đã hủy chụp ảnh.' });
      const upload = jest.spyOn(ordersApi, 'uploadEvidenceAdditional');
      const tree = await mountEmpty();
      await act(async () => { tree.root.findByProps({ testID: 'proposal-capture-photo' }).props.onPress(); });
      expect(upload).not.toHaveBeenCalled();
      expect(JSON.stringify(tree.toJSON())).not.toContain('Bạn đã hủy chụp ảnh');
    });

    it('says so when the upload fails and keeps nothing selected', async () => {
      mockCapture.mockResolvedValue(shot);
      jest.spyOn(ordersApi, 'uploadEvidenceAdditional').mockRejectedValue(new Error('net'));
      const tree = await mountEmpty();
      await act(async () => { tree.root.findByProps({ testID: 'proposal-capture-photo' }).props.onPress(); });
      expect(JSON.stringify(tree.toJSON())).toContain('Không tải được ảnh lên');
      expect(tree.root.findAllByProps({ accessibilityRole: 'checkbox' })).toHaveLength(0);
    });
  });

  it('returned evidence admits only authorized before, after and additional server assets', async () => {
    mockRouteParams = { capturedAfter: true };
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    mockSnapshot.resources.evidence = readyResource([
      { id: 'new-after', serviceOrderId: 'order-1', uploaderId: 'tech-1', type: 'AFTER', mediaUrl: 'https://res.cloudinary.com/fixture/image/authenticated/s--new--/v1/new-after.jpg', createdAt: '' },
      { id: 'extra-photo', serviceOrderId: 'order-1', uploaderId: 'tech-1', type: 'ADDITIONAL', mediaUrl: 'https://res.cloudinary.com/fixture/image/authenticated/s--add--/v1/extra-photo.jpg', createdAt: '' },
      { id: 'face', serviceOrderId: 'order-1', uploaderId: 'tech-1', type: 'CHECKIN_FACE', mediaUrl: 'https://res.cloudinary.com/fixture/image/authenticated/s--signature--/v1/face.jpg', createdAt: '' },
    ], 1, 1);
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    expect(tree.root.findByProps({ testID: 'proposal-evidence-new-after' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'proposal-evidence-extra-photo' })).toBeTruthy();
    expect(tree.root.findAllByProps({ testID: 'proposal-evidence-face' })).toHaveLength(0);
  });
});

describe('ExtraProposalScreen UX', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockJournalList = [];
    mockRouteParams = {};
    mockState = { phase: 'idle', operation: null, targetId: null, revisingId: null, error: null, actionSuccess: null, resolvedEntityId: null };
  });

  it('shows the missing reason and bad rows inline and keeps the total unknown until rows are valid', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    expect(tree.root.findByProps({ testID: 'proposal-estimate-total' }).props.accessibilityLabel).toContain('chưa xác định');
    act(() => { tree.root.findByProps({ testID: 'proposal-submit' }).props.onPress(); });
    expect(tree.root.findByProps({ testID: 'proposal-reason-error' })).toBeTruthy();
    expect(JSON.stringify(tree.toJSON())).toContain('Nhập mô tả hạng mục.');
    expect(tree.root.findAllByProps({ testID: 'proposal-confirm-sheet' })).toHaveLength(0);
  });

  it('total follows the rows and the confirmation reads back every line', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    act(() => { tree.root.findByProps({ testID: 'proposal-reason-input' }).props.onChangeText('Thay tụ'); });
    act(() => { tree.root.findByProps({ accessibilityLabel: 'Nội dung công việc' }).props.onChangeText('Công thay tụ'); });
    act(() => { tree.root.findByProps({ accessibilityLabel: 'Đơn giá' }).props.onChangeText('150000'); });
    expect(tree.root.findByProps({ testID: 'proposal-estimate-total' }).props.accessibilityLabel).toContain('150.000');
    act(() => { tree.root.findByProps({ testID: 'proposal-submit' }).props.onPress(); });
    const out = JSON.stringify(tree.toJSON());
    expect(out).toContain('Công thay tụ');
    expect(out).toContain('Thay tụ');
    expect(tree.root.findAllByProps({ testID: 'proposal-reason-input' })).toHaveLength(0);
  });

  it('prefills partDeclarations when revising and submits updated partDeclarations without altering labor total', async () => {
    mockRouteParams = { proposalId: 'cost-with-parts' };
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot([
      {
        id: 'cost-with-parts',
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'PENDING_APPROVAL',
        expiresAt: '2099-01-01',
        reason: 'Thay tụ mới',
        items: [{ id: 'l1', type: 'labor', description: 'Công thay', quantity: 1, unitPrice: 120000, lineTotal: 120000 }],
        partDeclarations: [
          {
            id: 'pd-1',
            serviceOrderId: 'order-1',
            quotationId: null,
            additionalCostRequestId: 'cost-with-parts',
            name: 'Tụ đề 35uF',
            brandModel: 'Daikin',
            quantity: 1,
            source: 'technician_bought',
            referencePriceVnd: 550000,
            warrantyDays: 60,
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
    ]));
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    expect(tree.root.findByProps({ testID: 'proposal-part-0-name' }).props.value).toBe('Tụ đề 35uF');
    expect(tree.root.findByProps({ testID: 'proposal-part-0-receipt-hint' })).toBeTruthy();
    act(() => { tree.root.findByProps({ testID: 'proposal-submit' }).props.onPress(); });
    act(() => { tree.root.findByProps({ testID: 'proposal-confirm-submit' }).props.onPress(); });
    expect(mockReviseProposal).toHaveBeenCalledWith(
      mockKey,
      'cost-with-parts',
      expect.objectContaining({
        reason: 'Thay tụ mới',
        partDeclarations: [
          { name: 'Tụ đề 35uF', brandModel: 'Daikin', quantity: 1, source: 'technician_bought', referencePriceVnd: 550000, warrantyDays: 60 },
        ],
      }),
    );
  });


  it('prices a catalog line from the list: no photo needed, serviceId sent', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    const option = { serviceId: '3f2c6c1e-1d5a-4e0b-9a3c-1b2d3e4f5a6b', serviceName: 'Vệ sinh máy lạnh', variantCode: null, scopeVi: 'Gồm xịt dàn lạnh', laborPriceVnd: 250000, warrantyDays: 30 };
    const spy = jest.spyOn(ordersApi, 'getExtraLaborOptions').mockResolvedValue([option]);
    jest.spyOn(servicesApi, 'getCategories').mockResolvedValue([]);
    jest.spyOn(servicesApi, 'getServices').mockResolvedValue({ data: [], total: 0 });
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    const initialOut = JSON.stringify(tree.toJSON()).replace(/","/g, '');
    expect(initialOut).toContain('Dịch vụ có giá sẵn');
    expect(initialOut).toContain('Lỗi hoặc việc khác');
    act(() => { tree.root.findByProps({ testID: 'proposal-reason-input' }).props.onChangeText('Khách nhờ vệ sinh thêm'); });
    await act(async () => { tree.root.findByProps({ testID: 'proposal-add-catalog' }).props.onPress(); });
    expect(spy).toHaveBeenCalledWith('order-1');
    act(() => { tree.root.findByProps({ testID: 'extra-picker-search' }).props.onChangeText('vệ sinh'); });
    expect(tree.root.findByProps({ testID: 'extra-picker-clear' })).toBeTruthy();
    act(() => { tree.root.findByProps({ testID: 'extra-picker-clear' }).props.onPress(); });
    act(() => { tree.root.findByType(ExtraLaborPicker).props.onSelect(option); });
    // the blank starter row is replaced, the line shows the catalog name and a read-only price
    expect(tree.root.findAllByType(LaborCard)).toHaveLength(1);
    const catalogOut = JSON.stringify(tree.toJSON()).replace(/","/g, '');
    expect(catalogOut).toContain('Giá niêm yết FixHome');
    expect(catalogOut).toContain('Giá có sẵn');
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Đơn giá' })).toHaveLength(0);
    act(() => { tree.root.findByProps({ testID: 'proposal-submit' }).props.onPress(); });
    act(() => { tree.root.findByProps({ testID: 'proposal-confirm-submit' }).props.onPress(); });
    expect(mockCreateProposal).toHaveBeenCalledWith(mockKey, expect.objectContaining({
      items: [expect.objectContaining({ serviceId: option.serviceId, unitPrice: 250000, quantity: 1 })],
    }));
    expect((mockCreateProposal.mock.calls[0][1] as any).evidenceUrls).toBeUndefined();
  });

  it('groups extra catalog options by category pills like Home and filters on tap', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    jest.spyOn(ordersApi, 'getExtraLaborOptions').mockResolvedValue([
      { serviceId: 'svc-ac', serviceName: 'Vệ sinh điều hòa', variantCode: null, scopeVi: 'Treo tường', laborPriceVnd: 199000, warrantyDays: 30 },
      { serviceId: 'svc-fridge', serviceName: 'Nạp gas tủ lạnh', variantCode: null, scopeVi: 'Tủ 2 cánh', laborPriceVnd: 350000, warrantyDays: 30 },
    ]);
    jest.spyOn(servicesApi, 'getCategories').mockResolvedValue([
      { id: 'cat-ac', name: 'Điều hòa', code: 'AC', isActive: true, sortOrder: 1 },
      { id: 'cat-fridge', name: 'Tủ lạnh', code: 'FRIDGE', isActive: true, sortOrder: 2 },
    ]);
    jest.spyOn(servicesApi, 'getServices').mockResolvedValue({
      data: [
        { id: 'svc-ac', name: 'Vệ sinh điều hòa', code: 'VE_SINH_DIEU_HOA', categoryId: 'cat-ac', categoryName: 'Điều hòa', pricingMode: 'fixed_price', isActive: true },
        { id: 'svc-fridge', name: 'Nạp gas tủ lạnh', code: 'NAP_GAS_TU_LANH', categoryId: 'cat-fridge', categoryName: 'Tủ lạnh', pricingMode: 'fixed_price', isActive: true },
      ],
      total: 2,
    });
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    await act(async () => { tree.root.findByProps({ testID: 'proposal-add-catalog' }).props.onPress(); });
    expect(tree.root.findByProps({ testID: 'extra-picker-pills' })).toBeTruthy();
    expect(tree.root.findByProps({ accessibilityLabel: 'Danh mục Điều hòa' })).toBeTruthy();
    expect(tree.root.findByProps({ accessibilityLabel: 'Danh mục Tủ lạnh' })).toBeTruthy();

    act(() => { tree.root.findByProps({ accessibilityLabel: 'Danh mục Tủ lạnh' }).props.onPress(); });
    expect(tree.root.findAllByProps({ testID: 'extra-option-svc-ac-base' })).toHaveLength(0);
    const fridgeNodes = tree.root.findAllByProps({ testID: 'extra-option-svc-fridge-base' });
    expect(fridgeNodes.length).toBeGreaterThan(0);
    expect(fridgeNodes[0].props.accessibilityLabel).toContain('Nạp gas tủ lạnh');
  });

});

describe('offline order read (night 27/12, bug confirmed on device)', () => {
  const typeDraft = (tree: any) => {
    act(() => { tree.root.findByProps({ testID: 'proposal-reason-input' }).props.onChangeText('Thay tụ phát sinh'); });
    const labor = tree.root.findByType(LaborCard);
    act(() => { labor.props.onChange({ ...labor.props.row, description: 'Công thay tụ', quantity: '1', unitPrice: '120000' }); });
  };
  const offline = (s: OrderSessionSnapshot): OrderSessionSnapshot => ({ ...s, order: { status: 'error', requestSeq: 2, error: 'unavailable' }, resources: { ...s.resources, extras: { status: 'error', requestSeq: 2, error: 'unavailable' } } });

  beforeEach(() => { mockState = { phase: 'idle', operation: null, targetId: null, revisingId: null, error: null, actionSuccess: null, resolvedEntityId: null }; mockJournalList = []; mockRefresh.mockClear(); mockCreateProposal.mockClear(); });

  it('a failed read keeps the form and what was typed, names the network and offers Thử lại', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    const good = mockSnapshot;
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    typeDraft(tree);
    mockSnapshot = { ...good, order: { status: 'loading', requestSeq: 2 }, resources: { ...good.resources, extras: { status: 'loading', requestSeq: 2 } } };
    await act(async () => { tree.update(<ExtraProposalScreen />); });
    mockSnapshot = offline(good);
    await act(async () => { tree.update(<ExtraProposalScreen />); });
    const all = JSON.stringify(tree.toJSON());
    expect(all).not.toContain('Không mở được bước này');
    expect(all).not.toContain('Chỉ kỹ thuật viên phụ trách');
    expect(all).toContain('Mạng chập chờn nên chưa tải được đơn');
    expect(tree.root.findByProps({ testID: 'proposal-reason-input' }).props.value).toBe('Thay tụ phát sinh');
    expect(all).toContain('Công thay tụ');
    expect(all.replace(/\u00a0|\s/g, '')).toMatch(/120\.000/);
    expect(tree.root.findByProps({ testID: 'proposal-submit' }).props.disabled).toBe(true);
    await act(async () => { tree.root.findByProps({ testID: 'proposal-offline-retry' }).props.onPress(); });
    expect(mockRefresh).toHaveBeenCalledWith('manual');
  });

  it('reads again by itself every 8 seconds while offline, and the draft is sendable once the order reads', async () => {
    jest.useFakeTimers();
    try {
      ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
      const good = mockSnapshot;
      let tree: any;
      await act(async () => { tree = create(<ExtraProposalScreen />); });
      typeDraft(tree);
      mockSnapshot = offline(good);
      await act(async () => { tree.update(<ExtraProposalScreen />); });
      await act(async () => { jest.advanceTimersByTime(8100); });
      expect(mockRefresh).toHaveBeenCalledWith('focus');
      mockSnapshot = { ...good, order: readyResource((good.order as any).data, 3, 3), resources: { ...good.resources, extras: readyResource([], 3, 3) } };
      await act(async () => { tree.update(<ExtraProposalScreen />); });
      expect(tree.root.findByProps({ testID: 'proposal-reason-input' }).props.value).toBe('Thay tụ phát sinh');
      expect(tree.root.findAllByProps({ testID: 'proposal-offline' })).toHaveLength(0);
      act(() => { tree.root.findByProps({ testID: 'proposal-submit' }).props.onPress(); });
      act(() => { tree.root.findByProps({ testID: 'proposal-confirm-submit' }).props.onPress(); });
      expect(mockCreateProposal).toHaveBeenCalledTimes(1);
      expect(mockCreateProposal.mock.calls[0][1].reason).toBe('Thay tụ phát sinh');
    } finally { jest.useRealTimers(); }
  });

  it('a successful read that shows another technician is still a revocation', async () => {
    ({ key: mockKey, snapshot: mockSnapshot } = createBaseSnapshot());
    let tree: any;
    await act(async () => { tree = create(<ExtraProposalScreen />); });
    ({ snapshot: mockSnapshot } = createBaseSnapshot([], { technician: { id: 'tech-2', fullName: 'Thợ khác' } }));
    await act(async () => { tree.update(<ExtraProposalScreen />); });
    expect(tree.root.findAllByProps({ testID: 'proposal-reason-input' })).toHaveLength(0);
  });
});
