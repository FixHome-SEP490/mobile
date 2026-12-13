import React, { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Modal, Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AlertCircle, ArrowLeft, ChevronRight, CircleX, Search, Wrench } from 'lucide-react-native';
import type { ExtraLaborOption } from '../../../api/orders.api';
import type { CategoryItem } from '../../../api/services.api';
import CategoryPills from '../../../components/CategoryPills';
import { getServicePresentation } from '../../../constants/service-presentation';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';

const optionCategoryKey = (o: ExtraLaborOption): string | null => o.categoryId ?? o.categoryName ?? null;

function resolvePillCategories(options: ExtraLaborOption[], catalogCategories: CategoryItem[]): CategoryItem[] {
  const byKey = new Map<string, string>();
  for (const o of options) {
    const key = optionCategoryKey(o);
    if (key && !byKey.has(key)) byKey.set(key, o.categoryName ?? key);
  }
  if (byKey.size === 0) return [];
  const used = new Set<string>();
  const ordered = catalogCategories
    .filter((c) => byKey.has(c.id))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => {
      used.add(c.id);
      return c;
    });
  byKey.forEach((name, id) => {
    if (!used.has(id)) {
      ordered.push({ id, name, code: '', isActive: true, sortOrder: 999 });
    }
  });
  return ordered;
}

/** Fixed-price labour from the FixHome catalog, matching the Home/Services search & category pills UI. */
export function ExtraLaborPicker({
  visible,
  options,
  categories = [],
  loading,
  error,
  onSelect,
  onClose,
  onRetry,
}: {
  visible: boolean;
  options: ExtraLaborOption[];
  categories?: CategoryItem[];
  loading: boolean;
  error: string | null;
  onSelect: (option: ExtraLaborOption) => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);

  const pillCategories = useMemo(() => resolvePillCategories(options, categories), [options, categories]);
  const activeCategoryId = selectedCategoryId && pillCategories.some((c) => c.id === selectedCategoryId) ? selectedCategoryId : null;
  const activeCategoryName = pillCategories.find((c) => c.id === activeCategoryId)?.name ?? null;

  const needle = query.trim().toLocaleLowerCase('vi');
  const shown = useMemo(
    () =>
      options.filter((o) => {
        if (activeCategoryId && optionCategoryKey(o) !== activeCategoryId) return false;
        return `${o.serviceName} ${o.scopeVi ?? ''} ${o.categoryName ?? ''}`.toLocaleLowerCase('vi').includes(needle);
      }),
    [options, activeCategoryId, needle],
  );

  const sections = useMemo(() => {
    if (needle || activeCategoryId || pillCategories.length <= 1) return [];
    const grouped = new Map<string, ExtraLaborOption[]>();
    const uncategorized: ExtraLaborOption[] = [];
    for (const o of shown) {
      const k = optionCategoryKey(o);
      if (!k) {
        uncategorized.push(o);
        continue;
      }
      const bucket = grouped.get(k);
      if (bucket) bucket.push(o);
      else grouped.set(k, [o]);
    }
    const list = pillCategories
      .map((c) => ({ key: c.id, title: c.name, data: grouped.get(c.id) ?? [] }))
      .filter((s) => s.data.length > 0);
    if (uncategorized.length > 0) list.push({ key: 'other', title: 'Khác', data: uncategorized });
    return list;
  }, [needle, activeCategoryId, pillCategories, shown]);

  const resetAndClose = () => {
    setQuery('');
    setSelectedCategoryId(null);
    onClose();
  };

  const renderOption = ({ item }: { item: ExtraLaborOption }) => {
    const presentation = item.serviceCode ? getServicePresentation(item.serviceCode) : undefined;
    const subtitle = [
      item.scopeVi,
      item.warrantyDays > 0 ? `Bảo hành ${item.warrantyDays} ngày` : null,
    ].filter(Boolean).join(' · ');
    return (
      <Pressable
        testID={`extra-option-${item.serviceId}-${item.variantCode ?? 'base'}`}
        accessibilityRole="button"
        accessibilityLabel={`${item.serviceName}, ${formatVnd(item.laborPriceVnd)}`}
        accessibilityHint="Chọn công việc này vào đề xuất"
        onPress={() => {
          setQuery('');
          setSelectedCategoryId(null);
          onSelect(item);
        }}
        style={({ pressed }) => [styles.optionCard, pressed && styles.optionPressed]}
      >
        <View
          style={[styles.optionArt, { backgroundColor: presentation ? colors.background : colors.primarySoft }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {presentation ? (
            <Image source={presentation.imageSource} style={styles.optionArtImage} resizeMode="contain" />
          ) : (
            <Wrench size={22} strokeWidth={iconStroke} color={colors.primaryStrong} />
          )}
        </View>
        <View style={styles.optionMain}>
          <Text style={styles.optionName} numberOfLines={2}>{item.serviceName}</Text>
          <Text style={styles.optionPrice}>{formatVnd(item.laborPriceVnd)}</Text>
          {subtitle ? <Text style={styles.optionScope} numberOfLines={2}>{subtitle}</Text> : null}
        </View>
        <ChevronRight size={20} strokeWidth={iconStroke} color={colors.muted} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      </Pressable>
    );
  };

  const emptyState = (
    <View style={styles.centerState}>
      <Search size={42} strokeWidth={iconStroke} color={colors.muted} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <Text style={styles.stateTitle}>
        {options.length ? 'Không tìm thấy công việc phù hợp' : 'Chưa có công việc trong danh mục'}
      </Text>
      <Text style={styles.stateText}>
        {options.length
          ? 'Hãy thử từ khóa hoặc danh mục khác, hoặc dùng "Lỗi hoặc việc khác" để tự nhập.'
          : 'Bạn có thể dùng "Lỗi hoặc việc khác" để tự nhập công việc và đơn giá.'}
      </Text>
      {query.length > 0 || activeCategoryId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Xóa bộ lọc tìm kiếm"
          onPress={() => {
            setQuery('');
            setSelectedCategoryId(null);
          }}
          style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.retryText}>Xem tất cả công việc</Text>
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={resetAndClose}>
      <SafeAreaView style={styles.modal}>
        {/* Header aligned with Home -> CustomerServicesScreen */}
        <View style={styles.header}>
          <Pressable
            testID="extra-picker-close"
            accessibilityRole="button"
            accessibilityLabel="Đóng danh mục"
            onPress={resetAndClose}
            hitSlop={6}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ArrowLeft size={22} strokeWidth={iconStroke} color={colors.text} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          </Pressable>
          <View style={styles.headerCopy}>
            <Text accessibilityRole="header" style={styles.heading} numberOfLines={1}>
              Chọn công việc từ danh mục
            </Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        {/* Search bar matching Home / CustomerServicesScreen */}
        <View style={styles.searchContainer}>
          <Search size={20} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <TextInput
            testID="extra-picker-search"
            accessibilityLabel="Tìm công việc"
            value={query}
            onChangeText={setQuery}
            placeholder={activeCategoryName ? `Tìm trong ${activeCategoryName}…` : 'Tìm điều hòa, tủ lạnh, máy giặt…'}
            placeholderTextColor={colors.muted}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            style={styles.searchInput}
          />
          {query.length > 0 ? (
            <Pressable
              testID="extra-picker-clear"
              accessibilityRole="button"
              accessibilityLabel="Xóa nội dung tìm kiếm"
              onPress={() => setQuery('')}
              hitSlop={8}
              style={({ pressed }) => [styles.clearBtn, pressed && styles.pressed]}
            >
              <CircleX size={20} strokeWidth={iconStroke} color={colors.muted} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            </Pressable>
          ) : null}
        </View>

        {/* Category pill chips matching Home -> CustomerServicesScreen */}
        {!loading && !error && pillCategories.length > 0 ? (
          <View testID="extra-picker-pills" style={styles.pillsContainer}>
            <CategoryPills categories={pillCategories} selectedId={activeCategoryId} onSelect={setSelectedCategoryId} />
          </View>
        ) : null}

        {loading ? (
          <View style={styles.centerState}>
            <ActivityIndicator size="large" color={colors.primaryStrong} />
            <Text style={styles.stateText}>Đang tải danh mục công việc…</Text>
          </View>
        ) : error ? (
          <View style={styles.centerState}>
            <AlertCircle size={44} strokeWidth={iconStroke} color={colors.muted} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>
            <Pressable
              testID="extra-picker-retry"
              accessibilityRole="button"
              accessibilityLabel="Thử lại"
              onPress={onRetry}
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.retryText}>Thử lại</Text>
            </Pressable>
          </View>
        ) : sections.length > 0 ? (
          <SectionList
            sections={sections}
            keyExtractor={o => `${o.serviceId}:${o.variantCode ?? ''}`}
            keyboardShouldPersistTaps="handled"
            stickySectionHeadersEnabled={false}
            contentContainerStyle={styles.listContent}
            ItemSeparatorComponent={() => <View style={styles.itemGap} />}
            SectionSeparatorComponent={() => <View style={styles.sectionGap} />}
            renderSectionHeader={({ section }) => (
              <View style={styles.groupHeader}>
                <Text accessibilityRole="header" style={styles.groupTitle}>{section.title}</Text>
                <Text style={styles.groupCount}>{`${section.data.length} công việc`}</Text>
              </View>
            )}
            renderItem={renderOption}
          />
        ) : (
          <>
            <View style={styles.resultsBar}>
              <Text style={styles.resultsTitle}>
                {needle ? 'Kết quả tìm kiếm' : activeCategoryName ?? 'Danh mục FixHome'}
              </Text>
              <Text style={styles.resultsCount}>{`${shown.length} công việc`}</Text>
            </View>
            <FlatList
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={shown.length === 0 ? styles.emptyContainer : styles.listContent}
              data={shown}
              keyExtractor={o => `${o.serviceId}:${o.variantCode ?? ''}`}
              ListEmptyComponent={emptyState}
              ItemSeparatorComponent={() => <View style={styles.itemGap} />}
              renderItem={renderOption}
            />
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modal: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: 12,
    gap: 8,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1, alignItems: 'center' },
  headerSpacer: { width: 44, height: 44 },
  heading: { color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    marginHorizontal: spacing.md,
    paddingHorizontal: spacing.md,
    minHeight: 52,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 15,
    color: colors.text,
    minHeight: 48,
  },
  clearBtn: {
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pillsContainer: {
    paddingLeft: spacing.md,
    paddingTop: 12,
    paddingBottom: 4,
    backgroundColor: colors.background,
  },
  resultsBar: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: 12,
    paddingBottom: 6,
  },
  resultsTitle: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  resultsCount: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '500', fontVariant: ['tabular-nums'] },
  groupHeader: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: 8,
    paddingBottom: 4,
  },
  groupTitle: { flex: 1, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  groupCount: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, paddingLeft: 8, fontVariant: ['tabular-nums'] },
  listContent: { paddingHorizontal: spacing.md, paddingTop: 4, paddingBottom: 24 },
  itemGap: { height: 8 },
  sectionGap: { height: 6 },
  emptyContainer: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 84,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionPressed: { backgroundColor: colors.divider },
  optionArt: {
    width: 60,
    height: 60,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  optionArtImage: { width: 54, height: 54 },
  optionMain: { flex: 1, minWidth: 0, gap: 2 },
  optionName: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  optionPrice: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  optionScope: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  centerState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
    gap: 10,
  },
  stateTitle: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700', textAlign: 'center' },
  stateText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  errorText: { color: colors.error, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  retryBtn: {
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryTint,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 4,
  },
  retryText: { color: colors.primaryStrong, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
