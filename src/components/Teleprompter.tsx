import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Animated, PanResponder, type LayoutChangeEvent } from 'react-native';
import SpokenLine, { type SpokenStore } from './SpokenLine';
import { useReduceMotion } from '../lib/motion';
import { OVERLAY_ALPHA, clamp01, cueText, positionAfterDrag, prompterTop, type PrompterSettings } from '../lib/teleprompter';
import { fonts, radii, palette } from '../theme';
import type { PlayableLine } from '../types';

// The Studio's script overlay. It fills the free space between the status
// marks and the control bar but only the box itself takes touches, so the
// camera preview stays visible and the empty area passes taps through.
//
// The box is dragged by its grip (vertical only, clamped to the region); a
// drag moves an Animated value, so nothing re-renders until it's dropped,
// when the new position is reported to be saved. The current line scrolls
// inside the box when it's longer than the box allows, so long text never
// pushes past the screen.
export default function Teleprompter({ prev, current, next, partnerSpeaking, settings, spoken, onPosition }: {
  prev?: PlayableLine;
  current: PlayableLine;
  next?: PlayableLine;
  partnerSpeaking: boolean;
  settings: PrompterSettings;
  spoken: SpokenStore;
  onPosition: (position: number) => void;
}) {
  const { textScale, position, opacity, context, compact, cueMode, mirror } = settings;
  const [regionH, setRegionH] = useState(0);
  const [boxH, setBoxH] = useState(0);
  const top = useRef(new Animated.Value(0)).current;
  const dragging = useRef(false);
  const dragStart = useRef(0);
  // Read inside the pan handlers, which are created once.
  const live = useRef({ regionH, boxH, position, onPosition });
  live.current = { regionH, boxH, position, onPosition };

  useEffect(() => {
    if (!dragging.current) top.setValue(prompterTop(position, regionH, boxH));
  }, [position, regionH, boxH, top]);

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 2,
    onPanResponderGrant: () => {
      const l = live.current;
      dragging.current = true;
      dragStart.current = prompterTop(l.position, l.regionH, l.boxH);
    },
    onPanResponderMove: (_, g) => {
      const l = live.current;
      top.setValue(prompterTop(positionAfterDrag(dragStart.current, g.dy, l.regionH, l.boxH), l.regionH, l.boxH));
    },
    onPanResponderRelease: (_, g) => {
      const l = live.current;
      dragging.current = false;
      l.onPosition(positionAfterDrag(dragStart.current, g.dy, l.regionH, l.boxH));
    },
    onPanResponderTerminate: () => {
      const l = live.current;
      dragging.current = false;
      top.setValue(prompterTop(l.position, l.regionH, l.boxH));
    },
  }), [top]);

  // A quick fade on each new line; none under Reduce Motion.
  const reduceMotion = useReduceMotion();
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduceMotion) { fade.setValue(1); return; }
    fade.setValue(0.35);
    Animated.timing(fade, { toValue: 1, duration: 160, useNativeDriver: true }).start();
  }, [current, fade, reduceMotion]);

  const showContext = context === 'both' && !compact;
  const size = (compact ? 18 : 21) * textScale;
  const lineColor = current.mine ? palette.white : palette.cyanBright;
  const lineStyle = { fontSize: size, lineHeight: Math.round(size * 1.38), color: lineColor };
  const ctx = (l: PlayableLine) => (l.mine ? cueText(l.text, cueMode) : l.text);
  const where = position < 0.34 ? 'Top' : position > 0.66 ? 'Bottom' : 'Middle';

  return (
    <View style={styles.region} pointerEvents="box-none" onLayout={(e: LayoutChangeEvent) => setRegionH(e.nativeEvent.layout.height)}>
      <Animated.View
        style={[styles.box, compact && styles.boxCompact, { top, maxHeight: regionH || undefined, backgroundColor: `rgba(0,0,0,${OVERLAY_ALPHA[opacity]})` }]}
        onLayout={(e: LayoutChangeEvent) => setBoxH(e.nativeEvent.layout.height)}
      >
        <View
          {...pan.panHandlers}
          style={styles.grip}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Script position"
          accessibilityValue={{ text: where }}
          accessibilityHint="Drag up or down to move the script off your face."
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => onPosition(clamp01(position + (e.nativeEvent.actionName === 'increment' ? -0.25 : 0.25)))}
        >
          <View style={styles.gripBar} />
        </View>

        <Animated.View style={[{ opacity: fade }, mirror && { transform: [{ scaleX: -1 }] }]}>
          {showContext && prev ? (
            <Text numberOfLines={2} style={[styles.context, { fontSize: 13 * textScale }]}>
              <Text style={styles.contextSpeaker}>{prev.mine ? 'YOU' : prev.speaker.toUpperCase()}  </Text>{ctx(prev)}
            </Text>
          ) : null}

          <View style={[styles.speakerRow, showContext && prev ? { marginTop: 10 } : null]}>
            {current.mine ? (
              <View style={styles.youBadge}><Text style={styles.youText}>YOUR LINE</Text></View>
            ) : (
              <View style={styles.partnerBadge}><View style={styles.partnerDot} /><Text style={styles.partnerText}>{current.speaker.toUpperCase()}</Text></View>
            )}
            {current.mine ? <Text style={styles.speakerName} numberOfLines={1}>{current.speaker}</Text> : partnerSpeaking ? <Text style={styles.speakerName}>speaking…</Text> : null}
          </View>

          <ScrollView style={{ maxHeight: Math.max(60, regionH * (compact ? 0.3 : 0.45)) }} showsVerticalScrollIndicator nestedScrollEnabled bounces={false}>
            {current.mine && cueMode === 'full' ? (
              <SpokenLine text={current.text} store={spoken} heardColor={palette.green} style={[styles.line, lineStyle]} />
            ) : (
              <Text style={[styles.line, lineStyle]}>{ctx(current)}</Text>
            )}
          </ScrollView>

          {showContext && next ? (
            <Text numberOfLines={2} style={[styles.context, { fontSize: 13 * textScale, marginTop: 10 }]}>
              <Text style={styles.contextSpeaker}>UP NEXT · {next.mine ? 'YOU' : next.speaker.toUpperCase()}  </Text>{ctx(next)}
            </Text>
          ) : null}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  region: { flex: 1, marginHorizontal: 12 },
  box: {
    position: 'absolute', left: 0, right: 0, borderRadius: radii.card, paddingHorizontal: 16, paddingBottom: 14,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', overflow: 'hidden',
  },
  boxCompact: { paddingHorizontal: 12, paddingBottom: 10 },
  // The full width of the box is the handle, so it's easy to catch mid-take.
  grip: { height: 28, alignItems: 'center', justifyContent: 'center' },
  gripBar: { width: 40, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.45)' },
  context: { fontFamily: fonts.regular, color: 'rgba(255,255,255,0.55)', lineHeight: 18 },
  contextSpeaker: { fontFamily: fonts.bold, fontSize: 10.5, letterSpacing: 0.8, color: 'rgba(255,255,255,0.55)' },
  speakerRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  youBadge: { backgroundColor: palette.white, borderRadius: radii.pill, paddingHorizontal: 8, paddingVertical: 2 },
  youText: { fontFamily: fonts.heavy, fontSize: 10.5, letterSpacing: 0.8, color: '#0F172A' },
  partnerBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: radii.pill, borderWidth: 1, borderColor: palette.cyanBright, paddingHorizontal: 8, paddingVertical: 1 },
  partnerDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: palette.cyanBright },
  partnerText: { fontFamily: fonts.bold, fontSize: 10.5, letterSpacing: 0.8, color: palette.cyanBright },
  speakerName: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 12, color: 'rgba(255,255,255,0.7)' },
  line: { fontFamily: fonts.semibold, textShadowColor: 'rgba(0,0,0,0.6)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
});
