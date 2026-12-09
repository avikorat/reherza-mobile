import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, Animated, Easing, AccessibilityInfo, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';

// The app's one bottom sheet: the backdrop fades in where it is and only the
// sheet slides up. (Modal's own animationType="slide" moves the whole layer,
// backdrop included, up from the bottom edge.) The sheet's look is the caller's.
export default function BottomSheet({ open, onClose, closeLabel = 'Close', dim = true, style, children }: {
  open: boolean;
  onClose: () => void;
  closeLabel?: string;
  /** false: a clear backdrop, for sheets that adjust what's behind them. */
  dim?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const [mounted, setMounted] = useState(false);
  const [height, setHeight] = useState(0);
  const slide = useRef(new Animated.Value(0)).current;
  const reduceMotion = useRef(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { reduceMotion.current = v; }).catch(() => {});
  }, []);

  useEffect(() => {
    if (open) setMounted(true);
    Animated.timing(slide, open
      ? { toValue: 1, duration: reduceMotion.current ? 0 : 260, easing: Easing.out(Easing.exp), useNativeDriver: true }
      : { toValue: 0, duration: reduceMotion.current ? 0 : 180, easing: Easing.in(Easing.quad), useNativeDriver: true },
    ).start(({ finished }) => { if (finished && !open) setMounted(false); });
  }, [open]);

  // Until the sheet has measured itself, start it a full screen below.
  const translateY = slide.interpolate({ inputRange: [0, 1], outputRange: [height || windowHeight, 0] });

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Animated.View style={[StyleSheet.absoluteFill, dim && styles.dim, { opacity: slide }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={closeLabel} />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
        style={[styles.sheet, style, { transform: [{ translateY }] }]}
      >
        {children}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  dim: { backgroundColor: 'rgba(15,23,42,0.42)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
