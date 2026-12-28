import {
  createTechnicianExtraCostController,
  type TechnicianExtraCostControllerDeps,
  type TechnicianExtraCostTransport,
} from './technician-extra-cost-controller';
import { createOrderCommandJournal } from '../runtime/order-command-journal';
import type { OrderSessionKey, OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    async getItem(k: string) {
      return store.get(k) ?? null;
    },
    async setItem(k: string, v: string) {
      store.set(k, v);
    },
  };
}

describe('createTechnicianExtraCostController', () => {
  let key: OrderSessionKey;
  let snapshot: OrderSessionSnapshot;
  let journal: ReturnType<typeof createOrderCommandJournal>;
  let transport: TechnicianExtraCostTransport;
  let coordinator: any;
  let isCurrentMock: jest.Mock;
  let notifyMock: jest.Mock;
  let deps: TechnicianExtraCostControllerDeps;

  const validPayload = {
    reason: 'Phát sinh ống đồng mục hỏng cần thay mới',
    items: [
      {
        description: 'Công thay ống đồng',
        quantity: 1,
        unitPrice: 250000,
        type: 'labor' as const,
      },
    ],
  };

  beforeEach(async () => {
    key = { userId: 'tech-1', role: 'technician', sessionGeneration: 1, serviceOrderId: 'order-1' };
    snapshot = createOrderSessionSnapshot(key);
    snapshot.access = 'current';
    snapshot.order = readyResource(
      {
        id: 'order-1',
        code: 'SO-01',
        status: 'UNDER_REPAIR',
        technician: { id: 'tech-1' },
      } as any,
      1,
      1,
    );
    snapshot.resources.extras = readyResource([], 1, 1);

    journal = createOrderCommandJournal(createMemoryStorage());
    await journal.restore();

    transport = {
      createProposal: jest.fn(async () => ({
        id: 'cost-1',
        serviceOrderId: 'order-1',
        status: 'PENDING_APPROVAL',
        items: [{ id: 'item-1', description: 'Ống đồng phi 10', amount: 250000 }],
      })),
      reviseProposal: jest.fn(async () => ({
        id: 'cost-1',
        serviceOrderId: 'order-1',
        status: 'PENDING_APPROVAL',
      })),
      getAdditionalCosts: jest.fn(async () => [
        {
          id: 'cost-1',
          serviceOrderId: 'order-1',
          status: 'PENDING_APPROVAL',
          items: [{ id: 'item-1', description: 'Ống đồng phi 10', amount: 250000 }],
        } as any,
      ]),
    };

    coordinator = {
      getSnapshot: () => snapshot,
      refreshOrderSession: jest.fn(async () => {}),
      loadResource: jest.fn(async () => {}),
    };

    isCurrentMock = jest.fn(() => true);
    notifyMock = jest.fn();

    deps = {
      journal,
      readCoordinator: coordinator,
      isCurrent: isCurrentMock,
      notify: notifyMock,
      transport,
    };
  });

  describe('createProposal', () => {
    it('creates proposal successfully, records created ID in journal, and marks resolved via exact list readback', async () => {
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);

      expect(transport.createProposal).toHaveBeenCalledWith('order-1', validPayload);
      expect(transport.getAdditionalCosts).toHaveBeenCalledWith('order-1');
      expect(controller.getState().phase).toBe('resolved');
      expect(controller.getState().resolvedEntityId).toBe('cost-1');
      expect(notifyMock).toHaveBeenCalled();

      // Check journal entityId persistence before readback
      const markers = journal.list(key.userId);
      expect(markers).toHaveLength(1);
      expect(markers[0]?.resultEntityId).toBe('cost-1');
      expect(markers[0]?.status).toBe('resolved');
    });

    it('denies proposal creation when order is not UNDER_REPAIR', async () => {
      ((snapshot.order as any).data).status = 'ACCEPTED';
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);

      expect(transport.createProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      // Copy for people: no internal status names.
      expect(controller.getState().error).toBe('Đề xuất chi phí chỉ gửi được khi đơn đang sửa chữa và chưa gửi bàn giao.');
    });

    it('denies proposal creation when completionRequestedAt is already present', async () => {
      ((snapshot.order as any).data).completionRequestedAt = '2026-10-14T03:00:00Z';
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);

      expect(transport.createProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      expect(controller.getState().error).toMatch(/bàn giao/);
    });

    it('denies proposal creation when order belongs to another technician', async () => {
      ((snapshot.order as any).data).technician = { id: 'other-tech' };
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);

      expect(transport.createProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      expect(controller.getState().error).toMatch(/kỹ thuật viên phụ trách/);
    });

    it('allows another independent proposal while an existing proposal awaits approval', async () => {
      (snapshot.resources.extras as any).data = [
        { id: 'cost-existing', serviceOrderId: 'order-1', status: 'PENDING_APPROVAL' },
      ];
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);

      expect(transport.createProposal).toHaveBeenCalledTimes(1);
      expect(controller.getState().phase).toBe('resolved');
      expect(controller.getState().resolvedEntityId).toBe('cost-1');
    });

    it('denies creation when the extras resource is unavailable', async () => {
      snapshot.resources.extras = { status: 'error', error: 'offline', requestSeq: 1 } as any;
      const controller = createTechnicianExtraCostController(deps);
      await controller.createProposal(key, validPayload);
      expect(transport.createProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      expect(journal.list(key.userId)).toHaveLength(0);
    });

    it('denies proposal creation via deferred guard when snapshot changes before wire call', async () => {
      const controller = createTechnicianExtraCostController(deps);
      let called = false;
      const originalGetSnapshot = coordinator.getSnapshot;
      coordinator.getSnapshot = () => {
        if (called) {
          return {
            ...snapshot,
            order: readyResource({ ...((snapshot.order as any).data), status: 'COMPLETED' }, 1, 1),
          };
        }
        called = true;
        return originalGetSnapshot();
      };

      await controller.createProposal(key, validPayload);

      expect(transport.createProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      expect(controller.getState().error).toMatch(/đang sửa chữa/);
    });

    it('transitions to unknown when 201 response does not return an ID (lost ID protection)', async () => {
      (transport.createProposal as jest.Mock).mockResolvedValueOnce({} as any);
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);

      expect(controller.getState().phase).toBe('unknown');
      expect(controller.getState().error).toMatch(/Chưa xác nhận.*chi phí phát sinh/);
    });

    it('transitions to unknown when readback does not find the captured proposal in authorized list', async () => {
      (transport.getAdditionalCosts as jest.Mock).mockResolvedValueOnce([]); // empty list returned
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);

      expect(controller.getState().phase).toBe('unknown');
    });

    it('ignores proposal call if role is customer or session is not current', async () => {
      isCurrentMock.mockReturnValue(false);
      const controller = createTechnicianExtraCostController(deps);

      await controller.createProposal(key, validPayload);
      expect(transport.createProposal).not.toHaveBeenCalled();

      isCurrentMock.mockReturnValue(true);
      const customerKey: OrderSessionKey = { ...key, role: 'customer' };
      await controller.createProposal(customerKey, validPayload);
      expect(transport.createProposal).not.toHaveBeenCalled();
    });
  });

  describe('reviseProposal', () => {
    it('revises existing proposal and marks resolved', async () => {
      (snapshot.resources.extras as any).data = [
        {
          id: 'cost-1',
          serviceOrderId: 'order-1',
          status: 'PENDING_APPROVAL',
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
        },
      ];
      const controller = createTechnicianExtraCostController(deps);

      await controller.reviseProposal(key, 'cost-1', validPayload);

      expect(transport.reviseProposal).toHaveBeenCalledWith('cost-1', validPayload);
      expect(transport.getAdditionalCosts).toHaveBeenCalledWith('order-1');
      expect(controller.getState().phase).toBe('resolved');
      expect(controller.getState().resolvedEntityId).toBe('cost-1');
    });

    it('denies revise if costId is missing', async () => {
      const controller = createTechnicianExtraCostController(deps);

      await controller.reviseProposal(key, '', validPayload);

      expect(transport.reviseProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      expect(controller.getState().error).toMatch(/Không tìm thấy đề xuất cần sửa/);
    });
  });

  describe('verify', () => {
    it('verifies pending extra-create command through authorized readback list', async () => {
      const controller = createTechnicianExtraCostController(deps);
      await journal.begin(key, {
        intentId: 'intent-extra-verify',
        operation: 'extra-create',
        entityId: 'order-1',
        resultEntityId: 'cost-1',
      });
      await journal.mark(key.userId, 'intent-extra-verify', 'unknown');

      (transport.getAdditionalCosts as jest.Mock).mockResolvedValueOnce([
        {
          id: 'cost-1',
          serviceOrderId: 'order-1',
          status: 'PENDING_APPROVAL',
        } as any,
      ]);

      await controller.verify(key, 'intent-extra-verify');

      expect(controller.getState().phase).toBe('resolved');
      const marker = journal.list(key.userId).find((m) => m.intentId === 'intent-extra-verify');
      expect(marker?.status).toBe('resolved');
    });

    it('without a kept id, resolves when a proposal of this technician was made since the send', async () => {
      const controller = createTechnicianExtraCostController(deps);
      await journal.begin(key, { intentId: 'intent-extra-lost', operation: 'extra-create', entityId: 'order-1' });
      await journal.mark(key.userId, 'intent-extra-lost', 'unknown');
      (transport.getAdditionalCosts as jest.Mock).mockResolvedValueOnce([
        { id: 'cost-newest', serviceOrderId: 'order-1', technicianId: key.userId, status: 'PENDING_APPROVAL', createdAt: new Date(Date.now() + 1000).toISOString() } as any,
      ]);

      await controller.verify(key, 'intent-extra-lost');

      expect(controller.getState().phase).toBe('resolved');
      expect(journal.list(key.userId).find((m) => m.intentId === 'intent-extra-lost')?.status).toBe('resolved');
    });

    it('without a kept id, frees the technician to send again when nothing was made since the send', async () => {
      const controller = createTechnicianExtraCostController(deps);
      await journal.begin(key, { intentId: 'intent-extra-lost', operation: 'extra-create', entityId: 'order-1' });
      await journal.mark(key.userId, 'intent-extra-lost', 'unknown');
      // An older proposal and one of another technician prove nothing about this send.
      (transport.getAdditionalCosts as jest.Mock).mockResolvedValueOnce([
        { id: 'cost-old', serviceOrderId: 'order-1', technicianId: key.userId, status: 'PENDING_APPROVAL', createdAt: '2020-01-01T00:00:00.000Z' } as any,
        { id: 'cost-other', serviceOrderId: 'order-1', technicianId: 'tech-2', status: 'PENDING_APPROVAL', createdAt: new Date(Date.now() + 1000).toISOString() } as any,
      ]);

      await controller.verify(key, 'intent-extra-lost');

      expect(controller.getState().phase).toBe('denied');
      expect(journal.list(key.userId).find((m) => m.intentId === 'intent-extra-lost')?.status).toBe('failed-known');
    });

    it('ignores verification if marker does not belong to active session', async () => {
      const controller = createTechnicianExtraCostController(deps);
      const foreignKey: OrderSessionKey = {
        userId: 'tech-1',
        role: 'technician',
        sessionGeneration: 1,
        serviceOrderId: 'other-order',
      };
      await journal.begin(foreignKey, {
        intentId: 'intent-foreign',
        operation: 'extra-create',
        entityId: 'other-order',
        resultEntityId: 'cost-9',
      });
      await journal.mark(foreignKey.userId, 'intent-foreign', 'unknown');

      await controller.verify(key, 'intent-foreign');
      expect(controller.getState().phase).toBe('idle');
    });
  });

  describe('refusals and decided proposals', () => {
    it('a 409 refusal on create is shown with the server reason and frees the technician', async () => {
      (transport.createProposal as jest.Mock).mockRejectedValueOnce({ response: { status: 409, data: { success: false, message: 'Chỉ gửi chi phí phát sinh khi đang sửa chữa.' } } });
      const controller = createTechnicianExtraCostController(deps);
      await controller.createProposal(key, validPayload);
      expect(controller.getState().phase).toBe('denied');
      expect(journal.list(key.userId)[0].status).toBe('failed-known');
    });

    it('a network failure on create stays unknown', async () => {
      (transport.createProposal as jest.Mock).mockRejectedValueOnce(new Error('Network Error'));
      const controller = createTechnicianExtraCostController(deps);
      await controller.createProposal(key, validPayload);
      expect(controller.getState().phase).toBe('unknown');
    });

    it('a 429 or 408 is not a refusal: the send stays unknown instead of being released', async () => {
      for (const status of [408, 429]) {
        journal = createOrderCommandJournal(createMemoryStorage()); await journal.restore();
        (transport.createProposal as jest.Mock).mockRejectedValueOnce({ response: { status } });
        const controller = createTechnicianExtraCostController({ ...deps, journal });
        await controller.createProposal(key, validPayload);
        expect(controller.getState().phase).toBe('unknown');
      }
    });

    it('two taps during the preflight read send one proposal', async () => {
      const controller = createTechnicianExtraCostController(deps);
      await Promise.all([controller.createProposal(key, validPayload), controller.createProposal(key, validPayload)]);
      expect(transport.createProposal).toHaveBeenCalledTimes(1);
      expect(controller.getState().phase).toBe('resolved');
    });

    it('another unconfirmed command of the order blocks the send with a reason, not a stuck unknown', async () => {
      await journal.begin(key, { intentId: 'other-op', operation: 'parts-usage', entityId: 'part-1' });
      const controller = createTechnicianExtraCostController(deps);
      await controller.createProposal(key, validPayload);
      expect(transport.createProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      expect(controller.getState().error).toMatch(/chưa rõ kết quả/);
    });

    it('an order read that failed (offline) says the network, never that the technician is not the assignee', async () => {
      snapshot.order = { status: 'error', requestSeq: 2, error: 'unavailable' } as any;
      const controller = createTechnicianExtraCostController(deps);
      await controller.createProposal(key, validPayload);
      expect(transport.createProposal).not.toHaveBeenCalled();
      expect(controller.getState().phase).toBe('denied');
      expect(controller.getState().error).toMatch(/Mạng chập chờn/);
      expect(controller.getState().error).not.toMatch(/phụ trách/);
      expect(journal.list(key.userId)).toHaveLength(0);
    });

    it('a successful read of another technician still refuses with the ownership reason', async () => {
      ((snapshot.order as any).data).technician = { id: 'tech-2' };
      const controller = createTechnicianExtraCostController(deps);
      await controller.createProposal(key, validPayload);
      expect(controller.getState().error).toMatch(/phụ trách/);
    });

    it('verify resolves a proposal the customer already decided', async () => {
      const controller = createTechnicianExtraCostController(deps);
      await journal.begin(key, { intentId: 'intent-decided', operation: 'extra-create', entityId: 'order-1' });
      await journal.recordEntity(key.userId, 'intent-decided', 'cost-9');
      await journal.mark(key.userId, 'intent-decided', 'unknown');
      (transport.getAdditionalCosts as jest.Mock).mockResolvedValueOnce([{ id: 'cost-9', serviceOrderId: 'order-1', status: 'APPROVED' } as any]);
      await controller.verify(key, 'intent-decided');
      expect(journal.list(key.userId).find((m) => m.intentId === 'intent-decided')?.status).toBe('resolved');
    });
  });

  describe('SM-03: a cost reported to the manager', () => {
    const row = (over: object) => ({ id: 'cost-0', serviceOrderId: 'order-1', technicianId: 'tech-1', status: 'cancelled', expiresAt: '2020-01-01', items: [],
      dispute: { supportCaseId: 'case-1', caseCode: null, status: 'REVISION_REQUESTED', conclusionText: null, decidedAt: null }, ...over });
    it('sends a cost closed by the conclusion again as a new version', async () => {
      snapshot.resources.extras = readyResource([row({})] as any, 1, 1);
      transport.getAdditionalCosts = jest.fn(async () => [{ id: 'cost-1', serviceOrderId: 'order-1', supersedesId: 'cost-0', status: 'PENDING_APPROVAL' } as any]);
      const controller = createTechnicianExtraCostController(deps);
      await controller.reviseProposal(key, 'cost-0', validPayload);
      expect(transport.reviseProposal).toHaveBeenCalledWith('cost-0', validPayload);
      expect(controller.getState().phase).toBe('resolved');
    });
    it('sends nothing while it is under review or when it was already replaced', async () => {
      const controller = createTechnicianExtraCostController(deps);
      snapshot.resources.extras = readyResource([row({ status: 'pending_approval', expiresAt: '2099-01-01', dispute: { supportCaseId: 'case-1', caseCode: null, status: 'OPEN', conclusionText: null, decidedAt: null } })] as any, 1, 1);
      await controller.reviseProposal(key, 'cost-0', validPayload);
      snapshot.resources.extras = readyResource([row({}), row({ id: 'cost-1', supersedesId: 'cost-0', status: 'pending_approval', dispute: null })] as any, 1, 1);
      await controller.reviseProposal(key, 'cost-0', validPayload);
      expect(transport.reviseProposal).not.toHaveBeenCalled();
      expect(controller.getState().error).toContain('đã có bản mới');
    });
  });
});
