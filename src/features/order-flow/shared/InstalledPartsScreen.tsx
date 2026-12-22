import React from 'react';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { backFromFlow } from '../navigation/resume-order';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { NOT_OPENABLE } from './notice-copy';
import { PartRecordsBody } from './PartRecordsBody';
import { ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';

/** The installed parts of the order and the history of the ones swapped out; one tap opens a record. Read-only, for the customer and the technician. */
export default function InstalledPartsScreen() {
  const { snapshot, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  useLoadUnloadedResources(snapshot, ['parts'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const resource = snapshot?.resources.parts;
  const parts = resource?.status === 'ready' ? resource.data.filter(p => p.status === 'installed') : [];
  const replaced = resource?.status === 'ready' ? resource.data.filter(p => p.status === 'replaced') : [];

  return (
    <TaskScreenShell title="Hồ sơ linh kiện" onBack={() => backFromFlow(navigation)}>
      {!order ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : null}
      {order ? <PartRecordsBody state={resource?.status === 'ready' ? 'ready' : resource?.status === 'error' ? 'error' : 'loading'} parts={parts} replaced={replaced} /> : null}
    </TaskScreenShell>
  );
}
