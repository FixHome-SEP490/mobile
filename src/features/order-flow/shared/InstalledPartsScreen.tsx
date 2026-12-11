import React from 'react';
import { Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { backFromFlow } from '../navigation/resume-order';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { InstalledPartCards } from './InstalledPartsList';
import { NOT_OPENABLE } from './notice-copy';
import { ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';
import { partRecordStyles as rs } from '../technician/PartRecordsScreen';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';

/** The installed parts of the order; one tap opens the record of a part. Read-only, for the customer and the technician. */
export default function InstalledPartsScreen() {
  const { snapshot, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  useLoadUnloadedResources(snapshot, ['parts'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const resource = snapshot?.resources.parts;
  const parts = resource?.status === 'ready' ? resource.data.filter(p => p.status === 'installed') : [];

  return (
    <TaskScreenShell title="Hồ sơ linh kiện" onBack={() => backFromFlow(navigation)}>
      {!order ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : null}
      {order && resource?.status !== 'ready' ? <ReadOnlyNotice>Đang tải hồ sơ linh kiện…</ReadOnlyNotice> : null}
      {order && resource?.status === 'ready' && parts.length === 0 ? <ReadOnlyNotice>Đơn này không có linh kiện đã lắp.</ReadOnlyNotice> : null}
      {order && parts.length > 0 ? (
        <>
          <Text testID="installed-parts-count" style={rs.partTitle}>{`${parts.length} linh kiện đã lắp`}</Text>
          <InstalledPartCards parts={parts} />
        </>
      ) : null}
    </TaskScreenShell>
  );
}
