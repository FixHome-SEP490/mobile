import React from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { initialCustomerOrderReviewState, type CustomerOrderReviewState } from '../../screens/customer/customer-order-review';
import OrderReviewCard from './OrderReviewCard';

jest.mock('lucide-react-native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  const icon = (name: string) => (props: Record<string, unknown>) =>
    ReactModule.createElement(Native.Text, { accessibilityLabel: undefined, testID: `icon-${name}`, ...props }, name);
  return {
    AlertCircle: icon('AlertCircle'),
    AlertTriangle: icon('AlertTriangle'),
    Check: icon('Check'),
    MessageSquareText: icon('MessageSquareText'),
    Sparkles: icon('Sparkles'),
    Star: icon('Star'),
    UserCheck: icon('UserCheck'),
  };
});

jest.mock('../../constants/theme', () => ({
  iconStroke: 1.75,
  useAppTheme: () => ({
    isDark: false,
    colors: {
      primary: '#3B82F6',
      primaryStrong: '#2563EB',
      primarySoft: '#EFF6FF',
      primaryTint: '#DBEAFE',
      background: '#F8FAFC',
      surface: '#FFFFFF',
      text: '#0F172A',
      textSecondary: '#64748B',
      muted: '#94A3B8',
      border: '#E2E8F0',
      divider: '#F1F5F9',
      success: '#059669',
      warning: '#D97706',
      error: '#DC2626',
      tone: {
        success: { bg: '#E7F6F0', text: '#08734F' },
        warning: { bg: '#FEF6E0', text: '#805B00' },
        danger: { bg: '#FEECEB', text: '#B42318' },
        info: { bg: '#EAF1FE', text: '#175CD3' },
        neutral: { bg: '#EFECE7', text: '#5C554C' },
        repair: { bg: '#EFF6FF', text: '#1D4ED8' },
        violet: { bg: '#F3EEFE', text: '#6335D9' },
      },
    },
  }),
}));

function renderCard(
  patch: Partial<CustomerOrderReviewState> = {},
  callbacks: Partial<{
    onSelectRating: jest.Mock;
    onToggleTag: jest.Mock;
    onChangeComment: jest.Mock;
    onSubmit: jest.Mock;
    onReconcile: jest.Mock;
  }> = {},
) {
  const props = {
    reviewState: { ...initialCustomerOrderReviewState, ...patch },
    orderCode: 'FH-9999',
    technician: { fullName: 'Nguyễn Văn Thợ', avatarUrl: null },
    onSelectRating: callbacks.onSelectRating ?? jest.fn(),
    onToggleTag: callbacks.onToggleTag ?? jest.fn(),
    onChangeComment: callbacks.onChangeComment ?? jest.fn(),
    onSubmit: callbacks.onSubmit ?? jest.fn(),
    onReconcile: callbacks.onReconcile ?? jest.fn(),
  };

  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(React.createElement(OrderReviewCard, props));
  });
  return { tree, props };
}

function allText(tree: ReactTestRenderer): string {
  return tree.root
    .findAllByType(Text)
    .map((n) => (Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? '')))
    .join(' ');
}

describe('OrderReviewCard', () => {
  it('renders skeleton state while loading existing review', () => {
    const { tree } = renderCard({ loading: true });
    expect(tree.root.findByProps({ testID: 'order-review-loading' })).toBeDefined();
    act(() => tree.unmount());
  });

  it('renders technician hero, 5 unbordered star radios with >=48px targets, suggestion chips, and CTA', () => {
    const onSelectRating = jest.fn();
    const onToggleTag = jest.fn();
    const onChangeComment = jest.fn();
    const onSubmit = jest.fn();
    const { tree } = renderCard(
      { rating: 4, selectedTags: ['Hài lòng với dịch vụ'], comment: 'Rất nhanh' },
      { onSelectRating, onToggleTag, onChangeComment, onSubmit },
    );

    expect(tree.root.findByProps({ testID: 'order-review-technician-strip' })).toBeDefined();
    const text = allText(tree);
    expect(text).toContain('Nguyễn Văn Thợ');
    expect(text).toContain('Hài lòng — Dịch vụ tốt');
    expect(text).toContain('Điều gì khiến bạn hài lòng?');
    expect(text).toContain('Hài lòng với dịch vụ');

    const starButtons = tree.root
      .findAllByType(TouchableOpacity)
      .filter((btn) => btn.props.accessibilityRole === 'radio');
    expect(starButtons).toHaveLength(5);
    starButtons.forEach((btn) => {
      const style = StyleSheet.flatten(btn.props.style);
      expect(style.width).toBeGreaterThanOrEqual(44);
      expect(style.height).toBeGreaterThanOrEqual(44);
      expect(style.borderWidth ?? 0).toBe(0);
    });

    act(() => {
      starButtons[4].props.onPress();
    });
    expect(onSelectRating).toHaveBeenCalledWith(5);

    const chipBtn = tree.root
      .findAllByType(TouchableOpacity)
      .find((btn) => btn.props.accessibilityLabel === 'Thợ thân thiện lịch sự')!;
    act(() => {
      chipBtn.props.onPress();
    });
    expect(onToggleTag).toHaveBeenCalledWith('Thợ thân thiện lịch sự');

    const input = tree.root.findByProps({ accessibilityLabel: 'Nhận xét đánh giá dịch vụ' });
    expect(input.type).toBe(TextInput);
    act(() => {
      input.props.onChangeText('Cẩn thận');
    });
    expect(onChangeComment).toHaveBeenCalledWith('Cẩn thận');

    const submitBtn = tree.root.findByProps({ accessibilityLabel: 'Gửi đánh giá dịch vụ' });
    expect(StyleSheet.flatten(submitBtn.props.style).minHeight).toBeGreaterThanOrEqual(48);
    act(() => {
      submitBtn.props.onPress();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });

  it('renders submitted review with stars and parses Web/Mobile [tags] cleanly', () => {
    const { tree } = renderCard({
      review: {
        id: 'rev-1',
        rating: 5,
        comment: '[Xuất sắc, Đúng giờ & chuẩn hẹn] Kỹ thuật viên nhiệt tình',
        createdAt: '2026-12-06T09:00:00Z',
      },
    });

    expect(tree.root.findByProps({ testID: 'order-review-submitted' })).toBeDefined();
    const text = allText(tree);
    expect(text).toContain('5/5');
    expect(text).toContain('Xuất sắc');
    expect(text).toContain('Đúng giờ & chuẩn hẹn');
    expect(text).toContain('Kỹ thuật viên nhiệt tình');
    expect(text).not.toContain('[Xuất sắc');
    act(() => tree.unmount());
  });

  it('renders needsVerify reconciliation prompt and error banner without send action', () => {
    const onReconcile = jest.fn();
    const { tree } = renderCard(
      { needsVerify: true, error: 'Kết quả gửi đánh giá chưa xác định.' },
      { onReconcile },
    );

    expect(tree.root.findByProps({ testID: 'order-review-verify' })).toBeDefined();
    const verifyBtn = tree.root.findByProps({ accessibilityLabel: 'Kiểm tra đánh giá' });
    expect(StyleSheet.flatten(verifyBtn.props.style).minHeight).toBeGreaterThanOrEqual(44);
    act(() => {
      verifyBtn.props.onPress();
    });
    expect(onReconcile).toHaveBeenCalledTimes(1);
    expect(allText(tree)).toContain('Kết quả gửi đánh giá chưa xác định.');
    act(() => tree.unmount());
  });
});
