"use no memo";
import React, { useEffect, useRef } from 'react';
import { View, StyleSheet, Dimensions, Platform, TouchableOpacity, useWindowDimensions } from 'react-native';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import Animated, { 
  useSharedValue, 
  useAnimatedStyle, 
  withSpring, 
  interpolate, 
  Extrapolation,
  runOnJS,
  SharedValue,
  withTiming
} from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { FontAwesome5 } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useUIStore } from '../../store/ui.store';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { useAppTheme } from '../../constants/theme';
import {
  GLASS_TAB_BAR_ACTION_CIRCLE_SIZE,
  GLASS_TAB_BAR_GAP,
  GLASS_TAB_BAR_MARGIN_HORIZONTAL,
  getGlassTabBarLayout,
  getGlassTabIndicatorOffset,
  shouldSyncGlassTabIndicator,
} from './glass-tab-bar-layout';
import PillText from '../PillText';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

const MARGIN_HORIZONTAL = GLASS_TAB_BAR_MARGIN_HORIZONTAL;
const GAP = GLASS_TAB_BAR_GAP;
const ACTION_CIRCLE_SIZE = GLASS_TAB_BAR_ACTION_CIRCLE_SIZE;

// Sub-component for Icon Color Interpolation
const AnimatedTabIcon = ({ 
  index, 
  translateX, 
  tabWidth, 
  options 
}: { 
  index: number; 
  translateX: SharedValue<number>; 
  tabWidth: number; 
  options: any; 
}) => {
  const { colors } = useAppTheme();
  const whiteOpacityStyle = useAnimatedStyle(() => {
    // Distance from the indicator's center to this tab's center
    const indicatorCenter = translateX.value + tabWidth / 2;
    const tabCenter = (index * tabWidth) + tabWidth / 2;
    const distance = Math.abs(indicatorCenter - tabCenter);
    
    // When distance is 0, opacity is 1 (fully white). Fades to 0 quickly as it moves away.
    const opacity = interpolate(distance, [0, tabWidth / 1.2], [1, 0], Extrapolation.CLAMP);
    return { opacity, position: 'absolute' };
  }, [index, tabWidth]);

  const grayOpacityStyle = useAnimatedStyle(() => {
    const indicatorCenter = translateX.value + tabWidth / 2;
    const tabCenter = (index * tabWidth) + tabWidth / 2;
    const distance = Math.abs(indicatorCenter - tabCenter);
    
    // When distance is 0, gray is hidden (0). When far, gray is visible (1).
    const opacity = interpolate(distance, [0, tabWidth / 1.2], [0, 1], Extrapolation.CLAMP);
    return { opacity, position: 'absolute' };
  }, [index, tabWidth]);

  return (
    <View style={styles.iconWrapper}>
      <Animated.View style={grayOpacityStyle}>
        {options.tabBarIcon ? options.tabBarIcon({ focused: false, color: '#7A879E', size: 26 }) : null}
      </Animated.View>
      <Animated.View style={whiteOpacityStyle}>
        {options.tabBarIcon ? options.tabBarIcon({ focused: true, color: '#FFFFFF', size: 26 }) : null}
      </Animated.View>
      {options.tabBarBadge !== undefined && options.tabBarBadge > 0 && (
        <View style={[styles.badge, { backgroundColor: colors.error }, options.tabBarBadgeStyle?.backgroundColor ? { backgroundColor: options.tabBarBadgeStyle.backgroundColor } : null]}>
          <PillText style={styles.badgeText}>
            {options.tabBarBadge > 99 ? '99+' : options.tabBarBadge}
          </PillText>
        </View>
      )}
    </View>
  );
};

const AnimatedTabLabel = ({
  index,
  translateX,
  tabWidth,
  title,
}: {
  index: number;
  translateX: SharedValue<number>;
  tabWidth: number;
  title: string;
}) => {
  const activeOpacityStyle = useAnimatedStyle(() => {
    const indicatorCenter = translateX.value + tabWidth / 2;
    const tabCenter = (index * tabWidth) + tabWidth / 2;
    const distance = Math.abs(indicatorCenter - tabCenter);
    const opacity = interpolate(distance, [0, tabWidth / 1.2], [1, 0], Extrapolation.CLAMP);
    return { opacity, position: 'absolute', top: 0, left: 0, right: 0 };
  });

  const idleOpacityStyle = useAnimatedStyle(() => {
    const indicatorCenter = translateX.value + tabWidth / 2;
    const tabCenter = (index * tabWidth) + tabWidth / 2;
    const distance = Math.abs(indicatorCenter - tabCenter);
    const opacity = interpolate(distance, [0, tabWidth / 1.2], [0, 1], Extrapolation.CLAMP);
    return { opacity, position: 'absolute', top: 0, left: 0, right: 0 };
  });

  return (
    <View pointerEvents="none" style={styles.tabLabelContainer}>
      <Animated.Text
        accessible={false}
        adjustsFontSizeToFit
        ellipsizeMode="tail"
        minimumFontScale={0.75}
        numberOfLines={1}
        style={[styles.tabLabel, styles.tabLabelIdle, idleOpacityStyle]}
      >
        {title}
      </Animated.Text>
      <Animated.Text
        accessible={false}
        adjustsFontSizeToFit
        ellipsizeMode="tail"
        minimumFontScale={0.75}
        numberOfLines={1}
        style={[styles.tabLabel, styles.tabLabelActive, activeOpacityStyle]}
      >
        {title}
      </Animated.Text>
    </View>
  );
};

// Hook tùy chỉnh để đồng bộ state từ React Navigation vào Reanimated SharedValue
// Việc tách hook này giúp vượt qua cơ chế kiểm tra gắt gao của React Compiler (tránh lỗi "This value cannot be modified")
function useSyncTabState(
  currentIndex: number, 
  tabWidth: number, 
  translateX: SharedValue<number>, 
  activeIndex: SharedValue<number>,
  scaleX: SharedValue<number>,
  scaleY: SharedValue<number>,
) {
  const previousTabWidth = useRef(tabWidth);

  useEffect(() => {
    const widthChanged = previousTabWidth.current !== tabWidth;
    if (shouldSyncGlassTabIndicator(currentIndex, activeIndex.value, previousTabWidth.current, tabWidth)) {
      previousTabWidth.current = tabWidth;
      activeIndex.value = currentIndex;
      translateX.value = withSpring(getGlassTabIndicatorOffset(currentIndex, tabWidth), { damping: 14, stiffness: 130, mass: 0.8 });
      if (widthChanged) {
        scaleX.value = withSpring(1, { damping: 12, stiffness: 150 });
        scaleY.value = withSpring(1, { damping: 12, stiffness: 150 });
      }
    } else {
      previousTabWidth.current = tabWidth;
    }
  }, [currentIndex, tabWidth, activeIndex, translateX, scaleX, scaleY]);
}

export const GlassTabBar = ({
  state,
  descriptors,
  navigation,
  showAssistant = true,
  technicianResponsive = false,
  showTabLabels = false,
}: BottomTabBarProps & { showAssistant?: boolean; technicianResponsive?: boolean; showTabLabels?: boolean }) => {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const tabCount = state.routes.length;
  const { pillWidth, tabWidth } = getGlassTabBarLayout({
    windowWidth,
    screenWidth: SCREEN_WIDTH,
    tabCount,
    showAssistant,
    technicianResponsive,
  });

  // Shared Values cho Liquid Glass Physics
  const translateX = useSharedValue(state.index * tabWidth);
  const scaleX = useSharedValue(1);
  const scaleY = useSharedValue(1);
  const activeIndex = useSharedValue(state.index);
  const isTabBarVisible = useUIStore((state) => state.isTabBarVisible);
  const reduceMotion = useReduceMotion();

  // Sync back to navigation state if changed from outside
  useSyncTabState(state.index, tabWidth, translateX, activeIndex, scaleX, scaleY);

  const triggerHaptic = () => {
    Haptics.selectionAsync();
  };

  const navigateToTab = (index: number) => {
    const route = state.routes[index];
    const isFocused = state.index === index;
    const event = navigation.emit({
      type: 'tabPress',
      target: route.key,
      canPreventDefault: true,
    });
    if (!isFocused && !event.defaultPrevented) {
      navigation.navigate(route.name, route.params);
    }
  };

  // Fluid Drag & Tap Gesture Arena
  const tapGesture = Gesture.Tap()
    .onEnd((event) => {
      if (tabCount === 0 || tabWidth === 0) return;
      const targetIndex = Math.floor(event.x / tabWidth);
      const clampedIndex = Math.max(0, Math.min(targetIndex, tabCount - 1));

      translateX.value = withSpring(clampedIndex * tabWidth, { damping: 12, stiffness: 150, mass: 0.8 });
      scaleX.value = withSpring(1, { damping: 12, stiffness: 150 });
      scaleY.value = withSpring(1, { damping: 12, stiffness: 150 });

      if (clampedIndex !== activeIndex.value) {
        activeIndex.value = clampedIndex;
        runOnJS(triggerHaptic)();
      }
      runOnJS(navigateToTab)(clampedIndex);
    });

  const panGesture = Gesture.Pan()
    .onBegin(() => {
      // Morph/Expand - Surface tension break
      scaleX.value = withSpring(1.15, { damping: 12, stiffness: 200 });
      scaleY.value = withSpring(1.15, { damping: 12, stiffness: 200 });
    })
    .onUpdate((event) => {
      if (tabCount === 0 || tabWidth === 0) return;
      // 1. Follow finger
      const newX = event.x - (tabWidth / 2);
      const maxTranslateX = pillWidth - tabWidth;
      translateX.value = Math.max(0, Math.min(newX, maxTranslateX));

      // 2. Liquid Stretch (Velocity based)
      const velocityStretch = interpolate(
        Math.abs(event.velocityX),
        [0, 1500],
        [1, 1.4],
        Extrapolation.CLAMP
      );
      scaleX.value = withSpring(velocityStretch, { damping: 15, stiffness: 200 });

      // 3. Liquid Squish (Metaball volume maintenance)
      const velocitySquish = interpolate(
        Math.abs(event.velocityX),
        [0, 1500],
        [1, 0.85],
        Extrapolation.CLAMP
      );
      scaleY.value = withSpring(velocitySquish, { damping: 15, stiffness: 200 });

      // 4. Haptic Feedback on crossing boundaries
      const currentIndex = Math.round(translateX.value / tabWidth);
      if (currentIndex !== activeIndex.value) {
        activeIndex.value = currentIndex;
        runOnJS(triggerHaptic)();
      }
    })
    .onEnd((event) => {
      if (tabCount === 0 || tabWidth === 0) return;
      // 1. Determine final target based on finger release position
      const targetIndex = Math.floor(event.x / tabWidth);
      const clampedIndex = Math.max(0, Math.min(targetIndex, tabCount - 1));

      // 2. Snap to position with wobble physics
      translateX.value = withSpring(clampedIndex * tabWidth, { damping: 12, stiffness: 150, mass: 0.8 });
      scaleX.value = withSpring(1, { damping: 12, stiffness: 150 });
      scaleY.value = withSpring(1, { damping: 12, stiffness: 150 });

      // 3. Update state and navigate
      if (clampedIndex !== activeIndex.value) {
        activeIndex.value = clampedIndex;
        runOnJS(triggerHaptic)();
      }
      runOnJS(navigateToTab)(clampedIndex);
    })
    .onFinalize(() => {
      // Failsafe reset
      scaleX.value = withSpring(1);
      scaleY.value = withSpring(1);
    });

  const animatedIndicatorStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateX: translateX.value },
        { scaleX: scaleX.value },
        { scaleY: scaleY.value },
      ],
    };
  });

  const animatedWrapperStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateY: withTiming(isTabBarVisible ? 0 : 150, { duration: reduceMotion ? 0 : 300 }) }
      ],
    };
  });

  const composedGesture = Gesture.Simultaneous(tapGesture, panGesture);

  return (
    <Animated.View style={[styles.wrapper, { paddingBottom: Math.max(insets.bottom, 16) }, animatedWrapperStyle]}>
      
      {/* 1. KHỐI MAIN PILL */}
      <GestureDetector gesture={composedGesture}>
        <View style={[styles.mainPillContainer, { width: pillWidth }]}>
          <BlurView intensity={70} tint="light" style={styles.mainPill}>
            
            {/* Liquid Glass Indicator */}
            <Animated.View style={[styles.activeIndicator, { width: tabWidth }, animatedIndicatorStyle]}>
               <LinearGradient
                 colors={['#60A5FA', '#2563EB']}
                 start={{ x: 0, y: 0 }}
                 end={{ x: 1, y: 1 }}
                 style={styles.indicatorGradient}
               />
            </Animated.View>

            {/* Hàng nội dung tab: icon và nhãn tùy chọn */}
            <View style={styles.iconsRow} pointerEvents="none" accessibilityRole="tablist">
              {state.routes.map((route, index) => {
                const options = descriptors[route.key].options;
                const title = options.title;

                return (
                  <View
                    key={route.key}
                    style={[styles.tabSlot, showTabLabels && styles.tabSlotWithLabels]}
                    accessible
                    accessibilityRole="tab"
                    accessibilityLabel={options.tabBarAccessibilityLabel ?? title ?? route.name}
                    accessibilityState={{ selected: state.index === index }}
                    accessibilityActions={[{ name: 'activate' }]}
                    onAccessibilityAction={() => navigateToTab(index)}
                  >
                    <AnimatedTabIcon
                      index={index}
                      translateX={translateX}
                      tabWidth={tabWidth}
                      options={options}
                    />
                    {showTabLabels && title ? (
                      <AnimatedTabLabel
                        index={index}
                        translateX={translateX}
                        tabWidth={tabWidth}
                        title={title}
                      />
                    ) : null}
                  </View>
                );
              })}
            </View>
          </BlurView>
        </View>
      </GestureDetector>

      {/* 2. KHỐI ACTION CIRCLE (chỉ role customer có trợ lý AI chẩn đoán) */}
      {showAssistant && (
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => navigation.navigate('CustomerAIChat')}
          accessibilityRole="button"
          accessibilityLabel="Mở trợ lý AI"
        >
          <View style={styles.actionCircleContainer}>
            <BlurView intensity={70} tint="light" style={styles.actionCircle}>
              <FontAwesome5 name="robot" size={24} color="#2563EB" />
            </BlurView>
          </View>
        </TouchableOpacity>
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: MARGIN_HORIZONTAL,
    gap: GAP,
    backgroundColor: 'transparent',
  },
  mainPillContainer: {
    height: 64,
    borderRadius: 32,
    ...Platform.select({
      ios: {
        shadowColor: '#2563EB',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.15,
        shadowRadius: 20,
      },
      android: { elevation: 8 },
    }),
  },
  mainPill: {
    flex: 1,
    borderRadius: 32,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.4)',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  activeIndicator: {
    position: 'absolute',
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6, // creates a margin inside for the liquid pill
  },
  indicatorGradient: {
    width: '100%',
    height: '100%',
    borderRadius: 26,
    shadowColor: '#2563EB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.6,
    shadowRadius: 10,
    elevation: 5,
  },
  iconsRow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    zIndex: 2,
  },
  tabSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabSlotWithLabels: {
    justifyContent: 'flex-start',
    paddingTop: 6,
  },
  tabLabelContainer: {
    position: 'absolute',
    bottom: 8,
    left: 2,
    right: 2,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 10,
    fontWeight: '600',
    lineHeight: 12,
    textAlign: 'center',
  },
  tabLabelActive: {
    color: '#FFFFFF',
  },
  tabLabelIdle: {
    color: '#475569',
  },
  iconWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 26,
    height: 26,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFF',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: 'bold',
  },
  actionCircleContainer: {
    width: ACTION_CIRCLE_SIZE,
    height: ACTION_CIRCLE_SIZE,
    borderRadius: ACTION_CIRCLE_SIZE / 2,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.15,
        shadowRadius: 20,
      },
      android: { elevation: 8 },
    }),
  },
  actionCircle: {
    flex: 1,
    borderRadius: ACTION_CIRCLE_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.4)',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  gridIconContainer: {
    width: 30,
    height: 30,
    justifyContent: 'space-between',
  },
  gridRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    height: 13,
  },
  gridBox: {
    width: 13,
    height: 13,
  },
  sparkle: {
    position: 'absolute',
    top: -4,
    left: 2,
    width: 4,
    height: 4,
    backgroundColor: '#FFF',
    transform: [{ rotate: '45deg' }],
  },
});
