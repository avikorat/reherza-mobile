import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Animated, Easing, StyleSheet } from 'react-native';
import { useTheme } from '../ThemeContext';
import { ProgressBar } from './Bits';
import { parseProgressPercent, parseProgressStage } from '../lib/format';
import { useReduceMotion } from '../lib/motion';
import { fonts, md, mdShape, palette, material, typo } from '../theme';
import Icon from './Icon';

// The web's ParseProgressBar: an estimate anchored to parseStartedAt, so the
// dashboard tile and the script page always show the same figure.
function useParseProgress(startedAt?: string | null): number {
  const [anchor] = useState(() => {
    const t = startedAt ? Date.parse(startedAt) : NaN;
    return Number.isFinite(t) ? t : Date.now();
  });
  const [pct, setPct] = useState(() => parseProgressPercent(anchor, Date.now()));
  useEffect(() => {
    const id = setInterval(() => setPct(parseProgressPercent(anchor, Date.now())), 250);
    return () => clearInterval(id);
  }, [anchor]);
  return pct;
}

// The brand-gradient fill with the web's shimmer sweeping across it, so a
// slow parse still reads as working. Reduce Motion drops the sweep.
function Bar({ pct, height }: { pct: number; height: number }) {
  const { theme } = useTheme();
  const reduceMotion = useReduceMotion();
  const [width, setWidth] = useState(0);
  const sweep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion || !width) return;
    const loop = Animated.loop(Animated.timing(sweep, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, width, sweep]);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Parsing your script"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ flex: 1 }}
    >
      <ProgressBar progress={pct / 100} height={height} track={theme.accentBg} />
      {width && !reduceMotion ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { width: `${pct}%`, borderRadius: height / 2, overflow: 'hidden' }]}>
          <Animated.View
            style={{
              width: 40, height: '100%', backgroundColor: 'rgba(255,255,255,0.35)',
              transform: [{ translateX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-40, width] }) }],
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

export function MiniParseProgress({ startedAt }: { startedAt?: string | null }) {
  const { theme } = useTheme();
  const pct = useParseProgress(startedAt);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Bar pct={pct} height={6} />
      <Text style={{ ...fonts.semibold, fontSize: 11, color: theme.accent }}>{Math.round(pct)}%</Text>
    </View>
  );
}

// Android (Material review, 15): the parse as a tonal card with a linear
// indicator, then the three steps of preparing a script and what happens if
// you leave. The figure is the same estimate the web shows.
export function ParsePreparing({ startedAt }: { startedAt?: string | null }) {
  const { theme } = useTheme();
  if (!material) return <PreparingIOS />;
  const pct = useParseProgress(startedAt);
  const stage = parseProgressStage(pct);
  const steps: Array<{ label: string; state: 'done' | 'current' | 'todo' }> = [
    { label: 'Upload complete', state: 'done' },
    { label: stage, state: 'current' },
    { label: 'Ready for setup', state: 'todo' },
  ];
  return (
    <View style={{ gap: 28 }}>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={stage}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(pct) }}
        style={{ backgroundColor: theme.accentSurface, borderRadius: mdShape.card, padding: 16, gap: 14 }}
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <Text style={[md.rowTitle, { color: theme.text, flex: 1 }]}>{stage}</Text>
          <Text style={[md.rowTitle, { color: theme.accent, fontVariant: ['tabular-nums'] }]}>{Math.round(pct)}%</Text>
        </View>
        <ProgressBar progress={pct / 100} height={6} />
        <Text style={[md.body, { color: theme.muted }]}>Parsing in progress</Text>
      </View>
      <View>
        {steps.map((s, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 20 }} accessible accessibilityLabel={`${s.label}${s.state === 'done' ? ', done' : s.state === 'current' ? ', in progress' : ''}`}>
            <View style={{ width: 28, alignItems: 'center' }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: s.state === 'done' ? theme.success : s.state === 'current' ? theme.accent : theme.surfaceAlt }}>
                {s.state === 'done' ? <Icon name="check" size={18} color={palette.white} /> : null}
              </View>
              {i < steps.length - 1 ? <View style={{ width: 2, height: 48, backgroundColor: theme.border }} /> : null}
            </View>
            <Text style={[md.rowTitle, { lineHeight: 28, color: s.state === 'todo' ? theme.muted : theme.text }]}>{s.label}</Text>
          </View>
        ))}
      </View>
      <Text style={[md.bodyLarge, { color: theme.muted }]}>You can leave this screen. Processing continues and setup updates when ready.</Text>
    </View>
  );
}

// A bar that says "working" without claiming how far: the parse reports no
// measurable progress (iOS v7: "use indeterminate progress"). Reduce Motion
// holds it still.
function Indeterminate() {
  const { theme } = useTheme();
  const reduceMotion = useReduceMotion();
  const [width, setWidth] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduceMotion || !width) return;
    const loop = Animated.loop(Animated.timing(x, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.ease), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, width, x]);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: 6, borderRadius: 3, backgroundColor: theme.accentRing, overflow: 'hidden' }}>
      <Animated.View
        style={{
          width: reduceMotion ? '100%' : '35%', height: '100%', borderRadius: 3, backgroundColor: theme.accent, opacity: reduceMotion ? 0.5 : 1,
          transform: reduceMotion ? [] : [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-0.35 * width, width] }) }],
        }}
      />
    </View>
  );
}

// iOS (design review v7, 15): a Highlight Blue card with an indeterminate bar,
// the real steps (uploaded, parsing, ready), and what happens if you leave.
function PreparingIOS() {
  const { theme } = useTheme();
  const steps: Array<{ label: string; state: 'done' | 'current' | 'todo' }> = [
    { label: 'Upload complete', state: 'done' },
    { label: 'Parsing your script', state: 'current' },
    { label: 'Ready for setup', state: 'todo' },
  ];
  return (
    <View style={{ gap: 20 }}>
      <View accessible accessibilityRole="progressbar" accessibilityLabel="Parsing your script, in progress"
        style={{ backgroundColor: theme.accentSurface, borderRadius: mdShape.card, padding: 16, gap: 12 }}>
        <Text style={[typo.rowTitle, { color: theme.text }]}>Parsing your script</Text>
        <Indeterminate />
        <Text style={[typo.small, { color: theme.muted }]}>Parsing in progress</Text>
      </View>
      <View>
        {steps.map((st) => (
          <View key={st.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }} accessible
            accessibilityLabel={`${st.label}${st.state === 'done' ? ', done' : st.state === 'current' ? ', in progress' : ''}`}>
            <View style={{ width: 20, alignItems: 'center' }}>
              {st.state === 'done' ? <Icon name="check" size={18} color={theme.accent} />
                : <View style={{ width: 14, height: 14, borderRadius: 7, borderWidth: st.state === 'current' ? 0 : 1.5, borderColor: theme.muted, backgroundColor: st.state === 'current' ? theme.accent : 'transparent' }} />}
            </View>
            <View style={{ flex: 1, minHeight: 52, justifyContent: 'center', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.divider }}>
              <Text style={[typo.rowTitle, { color: st.state === 'todo' ? theme.muted : theme.text }]}>{st.label}</Text>
            </View>
          </View>
        ))}
      </View>
      <View style={{ backgroundColor: theme.surfaceAlt, borderRadius: mdShape.card, padding: 16 }}>
        <Text style={[typo.body, { color: theme.muted }]}>You can leave this screen. Processing continues and setup updates when ready.</Text>
      </View>
    </View>
  );
}

export default function ParseProgress({ startedAt }: { startedAt?: string | null }) {
  const { theme } = useTheme();
  const pct = useParseProgress(startedAt);
  return (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <Text style={{ ...fonts.bold, fontSize: 14, color: theme.accent }}>{parseProgressStage(pct)}…</Text>
        <Text style={{ ...fonts.semibold, fontSize: 12, color: theme.accent }}>{Math.round(pct)}%</Text>
      </View>
      <View style={{ flexDirection: 'row', marginTop: 8 }}><Bar pct={pct} height={8} /></View>
      <Text style={{ ...fonts.regular, fontSize: 12, lineHeight: 17, color: theme.muted, marginTop: 8 }}>
        This can take a minute or two. You can leave this screen — we'll keep working, and it updates on its own when it's ready.
      </Text>
    </View>
  );
}
