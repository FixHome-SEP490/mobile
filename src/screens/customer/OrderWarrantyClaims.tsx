import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ordersApi, type WarrantyClaimView, type WarrantyCoverageItem } from '../../api/orders.api';
import { useAppTheme } from '../../constants/theme';
import PillText from '../../components/PillText';
import WarrantyClaimLinkCard from '../../components/customer/WarrantyClaimLinkCard';
import {
  formatWarrantyDate,
  sortWarrantyClaimsByPriority,
  warrantyCoverageKindLabel,
  warrantyCoverageShortName,
  warrantyCoverageTerm,
  warrantyCoverageUiStatus,
} from './customer-warranty';

/**
 * Warranty block embedded in an order detail view (mirrors Web CustomerOrderDetailPage warranty section):
 * shows coverage items with kind + term pills, latest expiry date, and tappable claim rows opening
 * `CustomerWarrantyClaimDetail`.
 */
export function OrderWarrantyClaims({ serviceOrderId, refreshKey }: { serviceOrderId: string; refreshKey?: unknown }) {
  const { colors } = useAppTheme();
  const navigation = useNavigation<any>();
  const [claims, setClaims] = useState<WarrantyClaimView[]>([]);
  const [coverages, setCoverages] = useState<WarrantyCoverageItem[]>([]);

  useEffect(() => {
    let current = true;
    ordersApi.getOrderWarrantyClaims(serviceOrderId).then((rows) => { if (current) setClaims(rows); }).catch(() => { if (current) setClaims([]); });
    ordersApi.getOrderWarranties(serviceOrderId).then((rows) => { if (current) setCoverages(rows); }).catch(() => { if (current) setCoverages([]); });
    return () => { current = false; };
  }, [serviceOrderId, refreshKey]);

  if (!claims.length && !coverages.length) return null;

  const sortedClaims = sortWarrantyClaimsByPriority(claims);

  return (
    <View style={styles.root} testID="order-warranty-claims">
      {coverages.length > 0 ? (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>
            Hạng mục bảo hành ({coverages.length})
          </Text>
          <View style={[styles.listCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            {coverages.map((coverage, idx) => {
              const uiStatus = warrantyCoverageUiStatus(coverage);
              const active = uiStatus === 'ACTIVE';
              const voided = uiStatus === 'VOIDED';
              const kind = warrantyCoverageKindLabel(coverage.itemType);
              const tone = active ? colors.tone.success : voided ? colors.tone.danger : colors.tone.neutral;
              const pillLabel = active ? 'Còn hạn' : voided ? 'Đã hủy' : 'Hết hạn';
              return (
                <View
                  key={coverage.id}
                  style={[
                    styles.coverageRow,
                    idx < coverages.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
                  ]}
                >
                  <View style={styles.coverageTop}>
                    <View style={styles.coverageTitleWrap}>
                      {kind ? (
                        <View style={[styles.kindChip, { backgroundColor: colors.divider }]}>
                          <PillText style={[styles.kindChipText, { color: colors.textSecondary }]}>{kind}</PillText>
                        </View>
                      ) : null}
                      <Text style={[styles.coverageTitle, { color: colors.text }]}>
                        {warrantyCoverageShortName(coverage)}
                      </Text>
                    </View>
                    <View style={[styles.pill, { backgroundColor: tone.bg }]}>
                      <PillText style={[styles.pillText, { color: tone.text }]}>{pillLabel}</PillText>
                    </View>
                  </View>
                  <Text style={[styles.coverageMeta, { color: active ? colors.success : colors.textSecondary }]}>
                    {warrantyCoverageTerm(coverage)}
                  </Text>
                  <Text style={[styles.coverageSub, { color: colors.muted }]}>
                    Từ {formatWarrantyDate(coverage.startsAt)}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {sortedClaims.length > 0 ? (
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.text }]}>
            Lịch sử yêu cầu bảo hành ({sortedClaims.length})
          </Text>
          {sortedClaims.map((claim) => {
            const cov = coverages.find((c) => c.id === claim.warrantyCoverageId);
            return (
              <WarrantyClaimLinkCard
                key={claim.id}
                claim={claim}
                coverageLabel={cov ? warrantyCoverageShortName(cov) : undefined}
                onPress={() => navigation.navigate('CustomerWarrantyClaimDetail', { claimId: claim.id })}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 14,
    marginTop: 12,
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
  },
  listCard: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  coverageRow: {
    paddingVertical: 12,
    gap: 4,
  },
  coverageTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  coverageTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  coverageTitle: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    flexShrink: 1,
  },
  kindChip: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  kindChipText: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '600',
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  pillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  coverageMeta: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  coverageSub: {
    fontSize: 12,
    lineHeight: 17,
  },
});
