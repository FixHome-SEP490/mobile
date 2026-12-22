import React, { useEffect, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { ordersApi, type PartDeclarationView } from '../../../api/orders.api';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';
import { backFromFlow } from '../navigation/resume-order';
import { PartRecordsBody } from './PartRecordsBody';
import { PartRecordView } from './PartRecordView';
import { TaskScreenShell } from './TaskScreenShell';

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; parts: PartDeclarationView[]; replaced: PartDeclarationView[] };

/** "Hồ sơ linh kiện" of the order a warranty claim belongs to, opened from the claim itself (customer and technician); read-only. */
export default function WarrantyPartRecordsScreen() {
  const navigation = useNavigation<any>();
  const { claimId, role } = (useRoute<any>().params ?? {}) as { claimId?: string; role?: 'customer' | 'technician' };
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const read = !claimId ? Promise.reject(new Error('missing claim')) : role === 'technician' ? technicianWarrantyApi.findMine(claimId) : ordersApi.getWarrantyClaim(claimId);
    read.then(claim => (claim ? ordersApi.getPartDeclarations(claim.serviceOrderId) : Promise.reject(new Error('claim not found')))).then(all => { if (alive) setLoad({ status: 'ready', parts: all.filter(p => p.status === 'installed'), replaced: all.filter(p => p.status === 'replaced') }); })
      .catch(() => { if (alive) setLoad({ status: 'error' }); });
    return () => { alive = false; };
  }, [claimId, role]);
  const parts = load.status === 'ready' ? load.parts : [];
  const replaced = load.status === 'ready' ? load.replaced : [];
  const open = [...parts, ...replaced].find(p => p.id === openId);
  return (
    <TaskScreenShell title={open ? 'Chi tiết linh kiện' : 'Hồ sơ linh kiện'} onBack={() => { if (open) setOpenId(null); else backFromFlow(navigation); }}>
      {open ? <PartRecordView part={open} /> : <PartRecordsBody state={load.status} parts={parts} replaced={replaced} onOpen={part => setOpenId(part.id)} />}
    </TaskScreenShell>
  );
}
