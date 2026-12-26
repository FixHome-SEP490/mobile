import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AlertCircle, AlertTriangle, Star } from 'lucide-react-native';
import PillText from '../PillText';
import {
  SKELETON_DURATION_MS,
  SKELETON_MAX_OPACITY,
  SKELETON_MIN_OPACITY,
} from '../../constants/motion';
import { iconStroke, useAppTheme, type ThemeColors, type ToneName } from '../../constants/theme';
import { vnDateTimeString } from '../../utils/vn-time';
import {
  formatReviewComment,
  parseReviewComment,
  REVIEW_COMMENT_MAX_LENGTH,
  REVIEW_RATING_META,
  REVIEW_SUGGESTION_CHIPS,
  technicianInitials,
} from '../../utils/review-tags';

const STAR_FILLED = '#FBBF24';
const STAR_EMPTY = '#E2E8F0';
const SENTIMENT_AMBER = '#B45309';

export interface OrderReviewCardTechnician {
  fullName?: string | null;
  avatarUrl?: string | null;
}

export interface OrderReviewViewModel {
  loading: boolean;
  busy: boolean;
  error: string | null;
  needsVerify: boolean;
  review: {
    id?: string;
    rating: number;
    comment?: string | null;
    createdAt?: string | null;
  } | null;
  rating: number;
  selectedTags: string[];
  comment: string;
}

export interface OrderReviewCardProps {
  reviewState: OrderReviewViewModel;
  orderCode?: string | null;
  technician?: OrderReviewCardTechnician | null;
  showTitle?: boolean;
  hideSubmitButton?: boolean;
  formLocked?: boolean;
  submittedBannerText?: string;
  onSelectRating: (rating: number) => void;
  onToggleTag: (tag: string) => void;
  onChangeComment: (comment: string) => void;
  onSubmit?: () => void;
  onReconcile?: () => void;
}

function tonePair(colors: ThemeColors, toneName: ToneName) {
  const tone = colors.tone?.[toneName];
  return {
    bg: tone?.bg ?? colors.primarySoft,
    text: tone?.text ?? colors.text,
    fg: tone?.fg ?? tone?.text ?? colors.primaryStrong,
  };
}

function ReviewLoadingSkeleton({
  showTitle,
  styles,
}: {
  showTitle: boolean;
  styles: ReturnType<typeof getStyles>;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withRepeat(
      withTiming(1, { duration: SKELETON_DURATION_MS / 2 }),
      -1,
      true,
      undefined,
      ReduceMotion.System,
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [progress]);

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: SKELETON_MIN_OPACITY + (SKELETON_MAX_OPACITY - SKELETON_MIN_OPACITY) * progress.value,
  }));

  return (
    <View
      style={styles.container}
      testID="order-review-loading"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {showTitle && <Animated.View style={[styles.skeletonSectionTitle, pulseStyle]} />}
      <View style={styles.skeletonHero}>
        <Animated.View style={[styles.skeletonAvatar, pulseStyle]} />
        <Animated.View style={[styles.skeletonName, pulseStyle]} />
        <Animated.View style={[styles.skeletonSub, pulseStyle]} />
        <View style={styles.skeletonStarsRow}>
          {[1, 2, 3, 4, 5].map((idx) => (
            <Animated.View key={idx} style={[styles.skeletonStar, pulseStyle]} />
          ))}
        </View>
      </View>
      <View style={styles.skeletonDivider} />
      <View style={styles.skeletonChipsRow}>
        <Animated.View style={[styles.skeletonChip, { width: 92 }, pulseStyle]} />
        <Animated.View style={[styles.skeletonChip, { width: 136 }, pulseStyle]} />
        <Animated.View style={[styles.skeletonChip, { width: 112 }, pulseStyle]} />
      </View>
      <Animated.View style={[styles.skeletonInput, pulseStyle]} />
    </View>
  );
}

function AnimatedStarButton({
  rating,
  activeRating,
  disabled,
  tapBurst,
  onPress,
  styles,
}: {
  rating: number;
  activeRating: number;
  disabled: boolean;
  tapBurst: { rating: number; tick: number };
  onPress: () => void;
  styles: ReturnType<typeof getStyles>;
}) {
  const filled = rating <= activeRating;
  const scale = useSharedValue(1);
  const tilt = useSharedValue(0);

  useEffect(() => {
    if (tapBurst.tick <= 0) return;
    if (rating === tapBurst.rating) {
      scale.value = 1.24;
      tilt.value = -8;
      scale.value = withSpring(1, {
        duration: 280,
        dampingRatio: 0.64,
        reduceMotion: ReduceMotion.System,
      });
      tilt.value = withSpring(0, {
        duration: 280,
        dampingRatio: 0.72,
        reduceMotion: ReduceMotion.System,
      });
    } else if (rating < tapBurst.rating) {
      scale.value = 1.1;
      scale.value = withSpring(1, {
        duration: 220,
        dampingRatio: 0.75,
        reduceMotion: ReduceMotion.System,
      });
    }
  }, [tapBurst.tick, tapBurst.rating, rating, scale, tilt]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { rotate: `${tilt.value}deg` }],
  }));

  return (
    <TouchableOpacity
      onPress={onPress}
      onPressIn={() => {
        if (disabled) return;
        scale.value = withTiming(0.9, {
          duration: 90,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        });
      }}
      onPressOut={() => {
        if (disabled) return;
        scale.value = withSpring(1, {
          duration: 180,
          dampingRatio: 0.8,
          reduceMotion: ReduceMotion.System,
        });
      }}
      disabled={disabled}
      activeOpacity={0.85}
      accessibilityRole="radio"
      accessibilityState={{ checked: activeRating === rating, disabled }}
      accessibilityLabel={`${rating} sao`}
      style={[styles.starTouch, disabled && styles.disabledControl]}
    >
      <Animated.View style={animatedStyle}>
        <Star
          size={36}
          color={filled ? STAR_FILLED : STAR_EMPTY}
          fill={filled ? STAR_FILLED : STAR_EMPTY}
          strokeWidth={1.5}
        />
      </Animated.View>
    </TouchableOpacity>
  );
}

function AnimatedChip({
  label,
  active,
  disabled,
  onPress,
  styles,
}: {
  label: string;
  active: boolean;
  disabled: boolean;
  onPress: () => void;
  styles: ReturnType<typeof getStyles>;
}) {
  const scale = useSharedValue(1);
  const firstRender = useRef(true);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    if (active) {
      scale.value = 1.05;
      scale.value = withSpring(1, {
        duration: 200,
        dampingRatio: 0.75,
        reduceMotion: ReduceMotion.System,
      });
    }
  }, [active, scale]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <TouchableOpacity
      onPress={onPress}
      onPressIn={() => {
        if (disabled) return;
        scale.value = withTiming(0.96, {
          duration: 100,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        });
      }}
      onPressOut={() => {
        if (disabled) return;
        scale.value = withSpring(1, {
          duration: 180,
          dampingRatio: 0.82,
          reduceMotion: ReduceMotion.System,
        });
      }}
      disabled={disabled}
      activeOpacity={0.88}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: active, disabled }}
      accessibilityLabel={label}
      style={disabled ? styles.disabledControl : undefined}
    >
      <Animated.View
        style={[
          styles.chipButton,
          active ? styles.chipButtonActive : styles.chipButtonIdle,
          animatedStyle,
        ]}
      >
        <PillText
          style={[
            styles.chipText,
            active ? styles.chipTextActive : styles.chipTextIdle,
          ]}
        >
          {label}
        </PillText>
      </Animated.View>
    </TouchableOpacity>
  );
}

export default function OrderReviewCard({
  reviewState,
  orderCode,
  technician,
  showTitle = false,
  hideSubmitButton = false,
  formLocked = false,
  submittedBannerText,
  onSelectRating,
  onToggleTag,
  onChangeComment,
  onSubmit,
  onReconcile,
}: OrderReviewCardProps) {
  const { colors } = useAppTheme();
  const styles = getStyles(colors);
  const [inputFocused, setInputFocused] = useState(false);
  const [tapBurst, setTapBurst] = useState<{ rating: number; tick: number }>({
    rating: 0,
    tick: 0,
  });

  const isFormDisabled = reviewState.busy || formLocked;
  const techName = technician?.fullName?.trim() || '';
  const hasTechInfo = Boolean(techName);
  const warningTone = tonePair(colors, 'warning');
  const successTone = tonePair(colors, 'success');
  const dangerTone = tonePair(colors, 'danger');
  const activeRating = reviewState.rating;
  const activeMeta = REVIEW_RATING_META[activeRating] ?? REVIEW_RATING_META[5];
  const ratingLabelColor = activeRating === 1 ? dangerTone.text : SENTIMENT_AMBER;
  const chips = REVIEW_SUGGESTION_CHIPS[activeRating] ?? REVIEW_SUGGESTION_CHIPS[5];
  const combinedLength = formatReviewComment(
    reviewState.selectedTags,
    reviewState.comment,
  ).length;

  // Subtle sentiment text entrance whenever the star score changes
  const sentimentOpacity = useSharedValue(1);
  const sentimentOffsetY = useSharedValue(0);
  const sentimentInitialized = useRef(false);

  useEffect(() => {
    if (!sentimentInitialized.current) {
      sentimentInitialized.current = true;
      return;
    }
    sentimentOpacity.value = 0.2;
    sentimentOffsetY.value = 6;
    sentimentOpacity.value = withTiming(1, {
      duration: 180,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
    sentimentOffsetY.value = withSpring(0, {
      duration: 220,
      dampingRatio: 0.85,
      reduceMotion: ReduceMotion.System,
    });
  }, [activeRating, sentimentOpacity, sentimentOffsetY]);

  const sentimentAnimStyle = useAnimatedStyle(() => ({
    opacity: sentimentOpacity.value,
    transform: [{ translateY: sentimentOffsetY.value }],
  }));

  // Smooth content reveal when loading finishes or transitions to submitted card
  const contentOpacity = useSharedValue(1);
  const contentOffsetY = useSharedValue(0);
  const stateKey = reviewState.loading
    ? 'loading'
    : reviewState.review
      ? 'submitted'
      : 'form';
  const prevStateKey = useRef(stateKey);

  useEffect(() => {
    if (prevStateKey.current === stateKey) return;
    prevStateKey.current = stateKey;
    if (stateKey === 'loading') return;
    contentOpacity.value = 0;
    contentOffsetY.value = 10;
    contentOpacity.value = withTiming(1, {
      duration: 240,
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    });
    contentOffsetY.value = withSpring(0, {
      duration: 260,
      dampingRatio: 0.9,
      reduceMotion: ReduceMotion.System,
    });
  }, [stateKey, contentOpacity, contentOffsetY]);

  const contentRevealStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
    transform: [{ translateY: contentOffsetY.value }],
  }));

  const renderTechnicianHero = () => (
    <View style={styles.heroHeader} testID={hasTechInfo ? 'order-review-technician-strip' : undefined}>
      {hasTechInfo && (
        <View style={styles.avatar}>
          {technician?.avatarUrl ? (
            <Image
              source={{ uri: technician.avatarUrl }}
              style={styles.avatarImage}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <Text style={styles.avatarInitials}>{technicianInitials(techName)}</Text>
          )}
        </View>
      )}
      <Text style={styles.heroName} accessibilityRole="header">
        {hasTechInfo ? techName : 'Trải nghiệm sửa chữa'}
      </Text>
      <Text style={styles.heroMeta}>
        {hasTechInfo
          ? orderCode
            ? `Kỹ thuật viên · Đơn #${orderCode}`
            : 'Kỹ thuật viên thực hiện đơn sửa chữa'
          : orderCode
            ? `Đơn sửa chữa #${orderCode}`
            : 'Chia sẻ cảm nhận về chất lượng dịch vụ'}
      </Text>
    </View>
  );

  if (reviewState.loading && !reviewState.review) {
    return <ReviewLoadingSkeleton showTitle={showTitle} styles={styles} />;
  }

  if (reviewState.review) {
    const submitted = reviewState.review;
    const submittedMeta = REVIEW_RATING_META[submitted.rating] ?? REVIEW_RATING_META[5];
    const { tags, text } = parseReviewComment(submitted.comment);

    return (
      <Animated.View style={[styles.container, contentRevealStyle]} testID="order-review-submitted">
        {showTitle && (
          <Text style={styles.sectionTitle} accessibilityRole="header">
            Đánh giá dịch vụ
          </Text>
        )}

        {!!submittedBannerText && (
          <Text style={[styles.submittedNoticeText, { color: successTone.text }]}>
            {submittedBannerText}
          </Text>
        )}

        <View style={styles.submittedCard}>
          {hasTechInfo && (
            <View style={styles.submittedTechRow} testID="order-review-technician-strip">
              <View style={styles.submittedAvatar}>
                {technician?.avatarUrl ? (
                  <Image
                    source={{ uri: technician.avatarUrl }}
                    style={styles.submittedAvatarImage}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <Text style={styles.submittedAvatarInitials}>
                    {technicianInitials(techName)}
                  </Text>
                )}
              </View>
              <View style={styles.submittedTechInfo}>
                <Text style={styles.submittedTechName} numberOfLines={1}>
                  {techName}
                </Text>
                {!!submitted.createdAt && (
                  <Text style={styles.submittedDate}>
                    Gửi lúc {vnDateTimeString(submitted.createdAt)}
                  </Text>
                )}
              </View>
            </View>
          )}

          <View style={styles.submittedScoreBlock}>
            <View
              style={styles.submittedStarsRow}
              accessible
              accessibilityLabel={`Đã đánh giá ${submitted.rating} trên 5 sao`}
            >
              {[1, 2, 3, 4, 5].map((star) => (
                <Star
                  key={star}
                  size={22}
                  color={star <= submitted.rating ? STAR_FILLED : STAR_EMPTY}
                  fill={star <= submitted.rating ? STAR_FILLED : STAR_EMPTY}
                  strokeWidth={1.5}
                />
              ))}
              <Text style={styles.submittedScore}>{submitted.rating}/5</Text>
            </View>
            <Text style={styles.submittedSentiment}>{submittedMeta.text}</Text>
            {!hasTechInfo && !!submitted.createdAt && (
              <Text style={styles.submittedDate}>
                Gửi lúc {vnDateTimeString(submitted.createdAt)}
              </Text>
            )}
          </View>

          {tags.length > 0 && (
            <View style={styles.submittedTagsRow}>
              {tags.map((tag) => (
                <View key={tag} style={styles.submittedTag}>
                  <PillText style={styles.submittedTagText}>{tag}</PillText>
                </View>
              ))}
            </View>
          )}

          {text ? (
            <Text style={styles.submittedComment}>{text}</Text>
          ) : tags.length === 0 ? (
            <Text style={styles.submittedEmptyComment}>Không có nhận xét thêm.</Text>
          ) : null}
        </View>

        {!!reviewState.error && (
          <View style={[styles.errorBanner, { backgroundColor: dangerTone.bg }]} accessibilityRole="alert">
            <AlertCircle size={16} color={dangerTone.text} strokeWidth={iconStroke} />
            <Text style={[styles.errorBannerText, { color: dangerTone.text }]}>
              {reviewState.error}
            </Text>
          </View>
        )}
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.container, contentRevealStyle]}>
      {showTitle && (
        <Text style={styles.sectionTitle} accessibilityRole="header">
          Đánh giá dịch vụ
        </Text>
      )}

      {renderTechnicianHero()}

      {reviewState.needsVerify ? (
        <View style={[styles.verifyCard, { backgroundColor: warningTone.bg }]} testID="order-review-verify">
          <View style={styles.verifyRow}>
            <AlertTriangle size={18} color={warningTone.fg} strokeWidth={iconStroke} />
            <Text style={[styles.verifyText, { color: warningTone.text }]}>
              Kết quả gửi đánh giá trước chưa xác định. Vui lòng kiểm tra trước khi thực hiện thao tác khác.
            </Text>
          </View>
          <TouchableOpacity
            style={styles.verifyButton}
            onPress={() => onReconcile?.()}
            disabled={reviewState.busy}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Kiểm tra đánh giá"
            accessibilityState={{ disabled: reviewState.busy, busy: reviewState.busy }}
          >
            {reviewState.busy ? (
              <ActivityIndicator size="small" color={colors.primaryStrong} />
            ) : (
              <Text style={styles.verifyButtonText}>Kiểm tra đánh giá</Text>
            )}
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <View style={styles.ratingZone}>
            <View
              style={styles.starsRow}
              accessibilityRole="radiogroup"
              accessibilityLabel="Chọn số sao"
            >
              {[1, 2, 3, 4, 5].map((rating) => (
                <AnimatedStarButton
                  key={rating}
                  rating={rating}
                  activeRating={activeRating}
                  disabled={isFormDisabled}
                  tapBurst={tapBurst}
                  onPress={() => {
                    setTapBurst((prev) => ({ rating, tick: prev.tick + 1 }));
                    onSelectRating(rating);
                  }}
                  styles={styles}
                />
              ))}
            </View>

            <Animated.View style={sentimentAnimStyle}>
              <Text style={[styles.sentimentText, { color: ratingLabelColor }]}>
                {activeMeta.text}
              </Text>
            </Animated.View>
          </View>

          <View style={styles.hairline} />

          <View style={styles.feedbackSection}>
            <Text style={styles.feedbackTitle}>
              {activeRating >= 4 ? 'Điều gì khiến bạn hài lòng?' : 'Điều gì cần cải thiện?'}
            </Text>
            <View style={styles.chipsWrap}>
              {chips.map((chip) => (
                <AnimatedChip
                  key={chip}
                  label={chip}
                  active={reviewState.selectedTags.includes(chip)}
                  disabled={isFormDisabled}
                  onPress={() => onToggleTag(chip)}
                  styles={styles}
                />
              ))}
            </View>
          </View>

          <View style={styles.commentWrap}>
            <TextInput
              value={reviewState.comment}
              onChangeText={onChangeComment}
              editable={!isFormDisabled}
              maxLength={REVIEW_COMMENT_MAX_LENGTH}
              multiline
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              placeholder="Chia sẻ thêm nhận xét của bạn (không bắt buộc)"
              placeholderTextColor={colors.muted}
              style={[
                styles.commentInput,
                inputFocused && styles.commentInputFocused,
                isFormDisabled && styles.disabledControl,
              ]}
              accessibilityLabel="Nhận xét đánh giá dịch vụ"
            />
            <Text style={[styles.counterText, combinedLength > REVIEW_COMMENT_MAX_LENGTH && { color: dangerTone.text }]}>
              {combinedLength}/{REVIEW_COMMENT_MAX_LENGTH}
            </Text>
          </View>

          {!hideSubmitButton && (
            <TouchableOpacity
              style={[styles.submitButton, reviewState.busy && styles.submitButtonBusy]}
              onPress={() => onSubmit?.()}
              disabled={reviewState.busy}
              activeOpacity={0.82}
              accessibilityRole="button"
              accessibilityLabel="Gửi đánh giá dịch vụ"
              accessibilityState={{ disabled: reviewState.busy, busy: reviewState.busy }}
            >
              {reviewState.busy ? (
                <View style={styles.submitInner}>
                  <ActivityIndicator size="small" color={colors.surface} />
                  <Text style={styles.submitText}>Đang gửi đánh giá…</Text>
                </View>
              ) : (
                <Text style={styles.submitText}>Gửi đánh giá</Text>
              )}
            </TouchableOpacity>
          )}
        </>
      )}

      {!!reviewState.error && (
        <View style={[styles.errorBanner, { backgroundColor: dangerTone.bg }]} accessibilityRole="alert">
          <AlertCircle size={16} color={dangerTone.text} strokeWidth={iconStroke} />
          <Text style={[styles.errorBannerText, { color: dangerTone.text }]}>
            {reviewState.error}
          </Text>
        </View>
      )}
    </Animated.View>
  );
}

const getStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: {
      gap: 16,
    },
    sectionTitle: {
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.text,
    },
    heroHeader: {
      alignItems: 'center',
      gap: 6,
      paddingTop: 4,
    },
    avatar: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.primaryTint ?? colors.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      marginBottom: 4,
    },
    avatarImage: {
      width: 56,
      height: 56,
    },
    avatarInitials: {
      fontSize: 18,
      fontWeight: '700',
      color: colors.primaryStrong,
    },
    heroName: {
      fontSize: 18,
      lineHeight: 24,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
    },
    heroMeta: {
      fontSize: 13,
      lineHeight: 18,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    ratingZone: {
      alignItems: 'center',
      gap: 8,
      paddingVertical: 4,
    },
    starsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    starTouch: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sentimentText: {
      fontSize: 15,
      lineHeight: 21,
      fontWeight: '600',
      textAlign: 'center',
    },
    hairline: {
      height: 1,
      backgroundColor: colors.divider,
    },
    feedbackSection: {
      gap: 10,
    },
    feedbackTitle: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: colors.text,
    },
    chipsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chipButton: {
      minHeight: 38,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      justifyContent: 'center',
    },
    chipButtonIdle: {
      backgroundColor: colors.surface,
      borderColor: colors.border,
    },
    chipButtonActive: {
      backgroundColor: colors.primarySoft,
      borderColor: colors.primaryStrong,
    },
    chipText: {
      fontSize: 13,
      lineHeight: 18,
    },
    chipTextIdle: {
      color: colors.text,
      fontWeight: '500',
    },
    chipTextActive: {
      color: colors.primaryStrong,
      fontWeight: '600',
    },
    commentWrap: {
      gap: 6,
    },
    commentInput: {
      minHeight: 104,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 14,
      lineHeight: 20,
      color: colors.text,
      backgroundColor: colors.surface,
      textAlignVertical: 'top',
    },
    commentInputFocused: {
      borderColor: colors.primaryStrong,
    },
    counterText: {
      alignSelf: 'flex-end',
      fontSize: 11,
      lineHeight: 15,
      color: colors.textSecondary,
      fontVariant: ['tabular-nums'],
    },
    submitButton: {
      minHeight: 48,
      borderRadius: 12,
      backgroundColor: colors.primaryStrong,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    submitButtonBusy: {
      opacity: 0.72,
    },
    submitInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    submitText: {
      color: colors.surface,
      fontSize: 15,
      lineHeight: 20,
      fontWeight: '700',
    },
    submittedNoticeText: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
    },
    submittedCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      padding: 16,
      gap: 12,
    },
    submittedTechRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.divider,
    },
    submittedAvatar: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.primaryTint ?? colors.primarySoft,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    submittedAvatarImage: {
      width: 40,
      height: 40,
    },
    submittedAvatarInitials: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.primaryStrong,
    },
    submittedTechInfo: {
      flex: 1,
      gap: 2,
    },
    submittedTechName: {
      fontSize: 15,
      lineHeight: 20,
      fontWeight: '700',
      color: colors.text,
    },
    submittedDate: {
      fontSize: 12,
      lineHeight: 16,
      color: colors.textSecondary,
    },
    submittedScoreBlock: {
      gap: 4,
    },
    submittedStarsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    submittedScore: {
      marginLeft: 6,
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.text,
      fontVariant: ['tabular-nums'],
    },
    submittedSentiment: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: colors.text,
    },
    submittedTagsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    submittedTag: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: colors.background,
    },
    submittedTagText: {
      fontSize: 12,
      lineHeight: 16,
      fontWeight: '500',
      color: colors.text,
    },
    submittedComment: {
      fontSize: 14,
      lineHeight: 21,
      color: colors.text,
    },
    submittedEmptyComment: {
      fontSize: 13,
      lineHeight: 19,
      color: colors.textSecondary,
      fontStyle: 'italic',
    },
    disabledControl: {
      opacity: 0.6,
    },
    verifyCard: {
      borderRadius: 12,
      padding: 14,
      gap: 10,
    },
    verifyRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    verifyText: {
      flex: 1,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '500',
    },
    verifyButton: {
      minHeight: 44,
      borderRadius: 10,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      alignSelf: 'flex-start',
    },
    verifyButtonText: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '700',
      color: colors.primaryStrong,
    },
    errorBanner: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      borderRadius: 12,
      padding: 12,
    },
    errorBannerText: {
      flex: 1,
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '500',
    },
    skeletonSectionTitle: {
      width: 132,
      height: 18,
      borderRadius: 9,
      backgroundColor: colors.border,
    },
    skeletonHero: {
      alignItems: 'center',
      gap: 10,
      paddingTop: 8,
    },
    skeletonAvatar: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: colors.border,
    },
    skeletonName: {
      width: 148,
      height: 18,
      borderRadius: 9,
      backgroundColor: colors.border,
    },
    skeletonSub: {
      width: 180,
      height: 14,
      borderRadius: 7,
      backgroundColor: colors.border,
    },
    skeletonStarsRow: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 6,
    },
    skeletonStar: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.border,
    },
    skeletonDivider: {
      height: 1,
      backgroundColor: colors.divider,
    },
    skeletonChipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    skeletonChip: {
      height: 36,
      borderRadius: 999,
      backgroundColor: colors.border,
    },
    skeletonInput: {
      height: 104,
      borderRadius: 12,
      backgroundColor: colors.border,
    },
  });
