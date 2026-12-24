import React from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { backFromFlow } from '../navigation/resume-order';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { NOT_OPENABLE } from './notice-copy';
import { PartRecordView } from './PartRecordView';
import { ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';

/** Read-only record of one installed part, laid out like the technician's record: summary card, then one card per kind of photo. */
export default function InstalledPartDetailScreen() {
  const { snapshot, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const declarationId = (useRoute<any>().params as { declarationId?: string } | undefined)?.declarationId;
  useLoadUnloadedResources(snapshot, ['parts'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const part = snapshot?.resources.parts.status === 'ready' ? snapshot.resources.parts.data.find(p => p.id === declarationId) : undefined;

  return (
    <TaskScreenShell title="Chi tiết linh kiện" onBack={() => backFromFlow(navigation)}>
      {!order ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : null}
      {order && !part ? (
        <ReadOnlyNotice>{snapshot?.resources.parts.status === 'ready' ? 'Không tìm thấy hồ sơ của linh kiện này.' : 'Đang tải hồ sơ linh kiện…'}</ReadOnlyNotice>
      ) : null}
      {order && part ? <PartRecordView part={part} /> : null}
    </TaskScreenShell>
  );
}
