// W2 PICKUP (TECHNICIAN 57, 64, 65): the warehouse a pickup request is allocated to, its straight-line
// km from the booking, and the no-stock note. Same read as web TechnicianPartsSection (warehouse-allocation).
import React, { useEffect, useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { Navigation, Phone } from 'lucide-react-native';
import {
  partRequestsApi, warehouseDistanceText, warehouseStatusText, type WarehouseAllocation,
} from '../../../api/part-requests.api';
import { useAppTheme } from '../../../constants/theme';
import { mapsUrl, openExternal, telUrl } from '../../../utils/external-links';

export type AllocationRead = WarehouseAllocation | 'error' | null;

/** One read per routed request (pickup or simplified delivery); `seq` re-reads after the parts list changes. 'error' = not checked. */
export function useWarehouseAllocations(requests: { id: string; fulfillmentMethod?: string; status: string; w3DeliveryStage?: string | null }[], seq: unknown) {
  const ids = requests
    .filter(r => (r.fulfillmentMethod === 'pickup' || (r.fulfillmentMethod === 'delivery' && !r.w3DeliveryStage)) && r.status !== 'cancelled')
    .map(r => r.id)
    .join(',');
  const [map, setMap] = useState<Record<string, AllocationRead>>({});
  useEffect(() => {
    if (!ids) return undefined;
    let alive = true;
    Promise.all(ids.split(',').map(id => partRequestsApi.getWarehouseAllocation(id)
      .then((a): [string, AllocationRead] => [id, a]).catch((): [string, AllocationRead] => [id, 'error'])))
      .then(entries => { if (alive) setMap(Object.fromEntries(entries)); });
    return () => { alive = false; };
  }, [ids, seq]);
  return map;
}

export default function WarehouseAllocationCard({ allocation, requestId }: { allocation: AllocationRead | undefined; requestId: string }) {
  const { colors } = useAppTheme();
  if (allocation === 'error') {
    return <Text style={{ fontSize: 13, color: colors.textSecondary }}>Chưa kiểm tra được kho được phân bổ. Không xác nhận nhận hàng cho tới khi đối chiếu được.</Text>;
  }
  if (!allocation || allocation.mode !== 'warehouse') return null;
  const distance = warehouseDistanceText(allocation);
  const note = warehouseStatusText(allocation);
  const directions = mapsUrl(allocation.warehouseAddress);
  const smTel = telUrl(allocation.warehouseResponsiblePhone);
  return (
    <View testID={`tech-warehouse-${requestId}`} style={{ gap: 6, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: colors.text }}>
          {allocation.warehouseName || (allocation.status === 'stock_unavailable' ? 'Chưa có kho phân bổ' : 'Kho linh kiện')}
        </Text>
        {!!directions && (
          <TouchableOpacity
            testID={`tech-warehouse-directions-${requestId}`}
            accessibilityRole="button"
            accessibilityLabel="Chỉ đường tới kho"
            onPress={() => openExternal(directions, 'Không thể mở bản đồ', 'Không mở được ứng dụng bản đồ trên thiết bị này.')}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primarySoft }}
          >
            <Navigation size={14} color={colors.primaryStrong} strokeWidth={1.75} />
            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primaryStrong }}>Chỉ đường</Text>
          </TouchableOpacity>
        )}
      </View>
      {!!allocation.warehouseAddress && <Text style={{ fontSize: 13, color: colors.textSecondary }}>{allocation.warehouseAddress}</Text>}
      {(!!allocation.warehouseResponsibleName || !!smTel) && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ flex: 1, fontSize: 13, color: colors.textSecondary }}>
            Quản lý kho: {allocation.warehouseResponsibleName || 'Quản lý dịch vụ'}
            {allocation.warehouseResponsiblePhone ? ` · ${allocation.warehouseResponsiblePhone}` : ''}
          </Text>
          {!!smTel && (
            <TouchableOpacity
              testID={`tech-warehouse-call-${requestId}`}
              accessibilityRole="button"
              accessibilityLabel="Gọi quản lý kho"
              onPress={() => openExternal(smTel, 'Không thể gọi', 'Thiết bị này không thể thực hiện cuộc gọi.')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primarySoft }}
            >
              <Phone size={14} color={colors.primaryStrong} strokeWidth={1.75} />
              <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primaryStrong }}>Gọi quản lý</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
      {!!distance && <Text style={{ fontSize: 13, color: colors.textSecondary }}>{distance}</Text>}
      {!!note && <Text style={{ fontSize: 13, color: allocation.status === 'stock_unavailable' ? colors.tone.warning.text : colors.text }}>{note}</Text>}
    </View>
  );
}
