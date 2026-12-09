/**
 * Reherza animated splash: step 2 of a two-step launch.
 *
 * Step 1 is the system launch screen (iOS storyboard / Android 12+ SplashScreen
 * API): background #0A0F1C with the CLOSED-curtain tile, 120 dp, centred. It's
 * drawn by the OS before any JS runs.
 *
 * Step 2 is this overlay. Its first frame is pixel-identical to step 1, so
 * hiding the native splash can't be seen. From there everything is vector,
 * drawn by Skia on the GPU, and every value is a Reanimated shared value, so it
 * animates on the UI thread no matter what the JS thread is doing:
 *
 *   - curtains are real Bezier paths, morphed closed → open (usePathInterpolation)
 *   - folds unfold from the outer edges
 *   - the spotlight is a sweep-gradient cone that strikes on with a flicker
 *   - floor glow, ambient bloom, one sheen, wordmark rising letter by letter
 *
 * Nothing here is a bitmap, so it's sharp at any density and any size.
 *
 * Timeline at pace 1 (all times scale with `pace`):
 *     0ms  matches the static launch screen (curtains closed)
 *   150ms  curtains draw back from the bottom         1100ms, cubic-bezier(.65,0,.35,1)
 *  1150ms  spotlight strikes: 0 → .9 → .45 → 1          290ms
 *  1150ms  light flash from the apex                   1000ms
 *  1150ms  ambient bloom + tile glow                   1400ms
 *  1450ms  wordmark letters rise, 40ms stagger          650ms each
 *  2000ms  one sheen across the tile                    900ms
 *  ~2.9s   settled; fades out (280ms) once `appReady`
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { scheduleOnRN } from 'react-native-worklets';
import Animated, {
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import {
  Blend,
  BlurMask,
  Canvas,
  Circle,
  Group,
  LinearGradient,
  Oval,
  Path,
  RadialGradient,
  Rect,
  RoundedRect,
  Skia,
  SweepGradient,
  rect,
  rrect,
  usePathInterpolation,
  vec,
  type SkPath,
} from '@shopify/react-native-skia';
import { LOGO } from './logoData';

export const SPLASH_BG = '#0A0F1C';

/** Must match `imageWidth` in app.json so the handoff lines up exactly. */
const TILE = 120;
const K = TILE / LOGO.viewBox; // 1024-unit logo space → dp

const WORD = 'Reherza';
const WORD_GAP = 14;
const WORD_SIZE = 32;
const WORD_LINE = 37;
const STAGGER = 40;
const LETTER_MS = 650;

const E_CURTAIN = Easing.bezier(0.65, 0, 0.35, 1);
const E_SHEEN = Easing.bezier(0.45, 0, 0.2, 1);
const E_OUT_FN = Easing.bezierFn(0.16, 1, 0.3, 1); // plain worklet function, used per letter

const SHEEN_SKEW = (-18 * Math.PI) / 180;
const S = LOGO.viewBox / 120; // sheen was designed on a 120-unit tile

type Props = {
  /** Flip to true once the first screen has what it needs. */
  appReady: boolean;
  /** Called after the overlay has faded out. Unmount it then. */
  onFinish: () => void;
  /** Duration multiplier. 1 = as designed, 0.8 ≈ 2.3s, 1.2 ≈ 3.5s. */
  pace?: number;
};

// ---------------------------------------------------------------------------

type ShapeKey = 'curtainL' | 'curtainR' | 'flapL' | 'flapR';
const SHAPES: ShapeKey[] = ['curtainL', 'curtainR', 'flapL', 'flapR'];

function parse(d: string): SkPath {
  const p = Skia.Path.MakeFromSVGString(d);
  if (!p) throw new Error('ReherzaSplash: invalid logo path');
  return p;
}

/** Spotlight wedge from the apex, edges at |x - ax| = u · (y - ay). */
function conePath(u: number, bottom: number): SkPath {
  const [ax, ay] = LOGO.cone.apex;
  return Skia.Path.Polygon(
    [
      { x: ax, y: ay },
      { x: ax + u * (bottom - ay), y: bottom },
      { x: ax - u * (bottom - ay), y: bottom },
    ],
    true,
  );
}

const lin = (g: { start: readonly number[]; end: readonly number[]; colors: readonly string[]; positions: readonly number[] }) => (
  <LinearGradient start={vec(g.start[0], g.start[1])} end={vec(g.end[0], g.end[1])} colors={[...g.colors]} positions={[...g.positions]} />
);

// ---------------------------------------------------------------------------

export default function ReherzaSplash({ appReady, onFinish, pace = 1 }: Props) {
  const reduceMotion = useReducedMotion();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [played, setPlayed] = useState(false);

  const geo = useMemo(() => {
    const open = Object.fromEntries(SHAPES.map((k) => [k, parse(LOGO.paths.open[k])])) as Record<ShapeKey, SkPath>;
    const closed = Object.fromEntries(SHAPES.map((k) => [k, parse(LOGO.paths.closed[k])])) as Record<ShapeKey, SkPath>;
    return {
      open,
      closed,
      coneSoft: conePath(LOGO.cone.softU, 1100),
      coneCore: conePath(LOGO.cone.edgeU, 1100),
      coneHalo: conePath(LOGO.cone.edgeU + 0.04, 560),
      clip: rrect(rect(0, 0, LOGO.viewBox, LOGO.viewBox), LOGO.cornerRadius, LOGO.cornerRadius),
    };
  }, []);

  // ---- animated values ----
  const part = useSharedValue(0); // curtains 0 closed → 1 open
  const lit = useSharedValue(0);
  const flash = useSharedValue(0);
  const glow = useSharedValue(0);
  const sheen = useSharedValue(0);
  const words = useSharedValue(0);
  const exit = useSharedValue(1);

  const curtainL = usePathInterpolation(part, [0, 1], [geo.closed.curtainL, geo.open.curtainL]);
  const curtainR = usePathInterpolation(part, [0, 1], [geo.closed.curtainR, geo.open.curtainR]);
  const flapL = usePathInterpolation(part, [0, 1], [geo.closed.flapL, geo.open.flapL]);
  const flapR = usePathInterpolation(part, [0, 1], [geo.closed.flapR, geo.open.flapR]);

  const flapOpacity = useDerivedValue(() => Math.min(1, Math.max(0, (part.value - 0.35) / 0.55)));
  const floorOpacity = useDerivedValue(() => 0.35 + 0.65 * lit.value);
  const sheenOpacity = useDerivedValue(() => (sheen.value > 0 && sheen.value < 1 ? 1 : 0));
  const sheenTransform = useDerivedValue(() => [{ translateX: (-160 + 320 * sheen.value) * S }, { skewX: SHEEN_SKEW }]);
  const bloomTransform = useDerivedValue(() => [{ scale: 0.7 + 0.3 * glow.value }]);

  // ---- start: after our first frame is on screen ----
  const start = useCallback(() => {
    SplashScreen.hideAsync().catch(() => {});

    if (reduceMotion) {
      part.value = 1;
      lit.value = 1;
      glow.value = 1;
      words.value = 1;
      setTimeout(() => setPlayed(true), 500);
      return;
    }

    const ms = (v: number) => v * pace;
    part.value = withDelay(ms(150), withTiming(1, { duration: ms(1100), easing: E_CURTAIN }));
    lit.value = withDelay(
      ms(1150),
      withSequence(
        withTiming(0.9, { duration: ms(140) }),
        withTiming(0.45, { duration: ms(60) }),
        withTiming(1, { duration: ms(90) }),
      ),
    );
    flash.value = withDelay(
      ms(1150),
      withSequence(
        withTiming(0.55, { duration: ms(240), easing: Easing.out(Easing.quad) }),
        withTiming(0, { duration: ms(760), easing: Easing.out(Easing.quad) }),
      ),
    );
    glow.value = withDelay(ms(1150), withTiming(1, { duration: ms(1400), easing: Easing.out(Easing.cubic) }));
    words.value = withDelay(ms(1450), withTiming(1, { duration: ms(STAGGER * (WORD.length - 1) + LETTER_MS), easing: Easing.linear }));
    sheen.value = withDelay(
      ms(2000),
      withTiming(1, { duration: ms(900), easing: E_SHEEN }, (finished) => {
        if (finished) scheduleOnRN(setPlayed, true);
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pace, reduceMotion]);

  useEffect(() => {
    if (!size) return;
    // Two frames: one to commit the Canvas, one to be sure it has been presented.
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(start);
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
    // Start once, when we first know our size.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size !== null]);

  useEffect(() => {
    if (!played || !appReady) return;
    exit.value = withTiming(0, { duration: 280, easing: Easing.out(Easing.cubic) }, (finished) => {
      if (finished) scheduleOnRN(onFinish);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [played, appReady]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((s) => (s && s.w === width && s.h === height ? s : { w: width, h: height }));
  }, []);

  const overlayStyle = useAnimatedStyle(() => ({ opacity: exit.value }));

  const cx = (size?.w ?? 0) / 2;
  const cy = (size?.h ?? 0) / 2;
  const tx = cx - TILE / 2;
  const ty = cy - TILE / 2;
  const c = LOGO.cone;
  const f = LOGO.floor;

  return (
    <Animated.View
      onLayout={onLayout}
      style={[StyleSheet.absoluteFill, styles.root, overlayStyle]}
      pointerEvents={played && appReady ? 'none' : 'auto'}
    >
      {size && (
        <>
          <Canvas style={StyleSheet.absoluteFill}>
            {/* Ambient bloom */}
            <Group opacity={glow} transform={bloomTransform} origin={vec(cx, cy)}>
              <Circle cx={cx} cy={cy} r={230}>
                <RadialGradient
                  c={vec(cx, cy)}
                  r={230}
                  colors={['rgba(36,120,255,0.22)', 'rgba(18,200,255,0.07)', 'rgba(10,15,28,0)']}
                  positions={[0, 0.55, 1]}
                />
              </Circle>
            </Group>

            {/* Coloured glow under the tile */}
            <Group opacity={glow}>
              <RoundedRect x={tx + 10} y={ty + 28} width={TILE - 20} height={TILE - 20} r={26} color="rgba(22,110,255,0.45)">
                <BlurMask blur={24} style="normal" />
              </RoundedRect>
            </Group>

            {/* The logo, drawn in its own 1024 × 1024 space */}
            <Group transform={[{ translateX: tx }, { translateY: ty }, { scale: K }]}>
              <Group clip={geo.clip}>
                {/* Stage */}
                <Rect x={0} y={0} width={LOGO.viewBox} height={LOGO.viewBox}>
                  <LinearGradient start={vec(0, 0)} end={vec(0, LOGO.viewBox)} colors={[...LOGO.stage.colors]} positions={[...LOGO.stage.positions]} />
                </Rect>

                {/* Spotlight: halo, soft body, crisp core */}
                <Group opacity={lit}>
                  <Path path={geo.coneHalo}>
                    <LinearGradient
                      start={vec(0, 190)}
                      end={vec(0, 520)}
                      colors={['rgba(0,80,210,0.92)', 'rgba(0,50,160,0.47)', 'rgba(0,30,110,0)']}
                      positions={[0, 0.45, 1]}
                    />
                    <BlurMask blur={16} style="normal" />
                  </Path>
                  <Path path={geo.coneSoft}>
                    <Blend mode="modulate">
                      <LinearGradient start={vec(c.apex[0], c.colorsFrom)} end={vec(c.apex[0], c.colorsTo)} colors={[...c.colors]} positions={[...c.positions]} />
                      <SweepGradient c={vec(c.apex[0], c.apex[1])} start={c.soft.start} end={c.soft.end} colors={[...c.soft.colors]} positions={[...c.soft.positions]} />
                    </Blend>
                  </Path>
                  <Path path={geo.coneCore}>
                    <Blend mode="modulate">
                      <Blend mode="modulate">
                        <LinearGradient start={vec(c.apex[0], c.colorsFrom)} end={vec(c.apex[0], c.colorsTo)} colors={[...c.colors]} positions={[...c.positions]} />
                        <SweepGradient c={vec(c.apex[0], c.apex[1])} start={c.core.start} end={c.core.end} colors={[...c.core.colors]} positions={[...c.core.positions]} />
                      </Blend>
                      <LinearGradient start={vec(0, c.coreFade[0])} end={vec(0, c.coreFade[1])} colors={['rgba(255,255,255,1)', 'rgba(255,255,255,0)']} />
                    </Blend>
                  </Path>
                </Group>

                {/* Floor pool */}
                <Group opacity={floorOpacity}>
                  <Oval x={f.ellipse[0] - f.ellipse[2]} y={f.ellipse[1] - f.ellipse[3]} width={f.ellipse[2] * 2} height={f.ellipse[3] * 2}>
                    <RadialGradient
                      c={vec(f.cx, f.cy)}
                      r={f.rx * f.rmax}
                      colors={[...f.colors]}
                      positions={[...f.positions]}
                      transform={[{ scaleY: f.ry / f.rx }]}
                      origin={vec(f.cx, f.cy)}
                    />
                  </Oval>
                </Group>

                {/* Curtains (morphing paths) */}
                <Path path={curtainL}>{lin(LOGO.curtainL)}</Path>
                <Path path={curtainR}>{lin(LOGO.curtainR)}</Path>

                {/* Folds */}
                <Group opacity={flapOpacity}>
                  <Path path={flapL}>{lin(LOGO.flapL)}</Path>
                  <Path path={flapR}>{lin(LOGO.flapR)}</Path>
                </Group>

                {/* Light flash from the apex */}
                <Group opacity={flash} blendMode="screen">
                  <Rect x={0} y={0} width={LOGO.viewBox} height={LOGO.viewBox}>
                    <RadialGradient
                      c={vec(512, 184)}
                      r={717}
                      colors={['rgba(220,238,255,0.9)', 'rgba(120,180,255,0.25)', 'rgba(0,0,0,0)']}
                      positions={[0, 0.45, 1]}
                    />
                  </Rect>
                </Group>

                {/* One sheen */}
                <Group opacity={sheenOpacity} transform={sheenTransform} origin={vec(48 * S, 60 * S)}>
                  <Rect x={30 * S} y={-10 * S} width={36 * S} height={140 * S}>
                    <LinearGradient
                      start={vec(30 * S, 0)}
                      end={vec(66 * S, 0)}
                      colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.3)', 'rgba(255,255,255,0)']}
                    />
                  </Rect>
                </Group>
              </Group>
            </Group>
          </Canvas>

          {/* Wordmark: native text (vector glyphs), each letter rises through a mask */}
          <View
            style={[styles.wordRow, { top: ty + TILE + WORD_GAP }]}
            accessible
            accessibilityRole="header"
            accessibilityLabel={WORD}
          >
            {WORD.split('').map((ch, i) => (
              <Letter key={i} ch={ch} index={i} progress={words} />
            ))}
          </View>
        </>
      )}
    </Animated.View>
  );
}

function Letter({ ch, index, progress }: { ch: string; index: number; progress: SharedValue<number> }) {
  const total = STAGGER * (WORD.length - 1) + LETTER_MS;
  const from = (STAGGER * index) / total;
  const span = LETTER_MS / total;
  const style = useAnimatedStyle(() => {
    const t = E_OUT_FN(Math.min(Math.max((progress.value - from) / span, 0), 1));
    return { opacity: t, transform: [{ translateY: WORD_LINE * 1.1 * (1 - t) }] };
  });
  return (
    <Animated.Text importantForAccessibility="no" style={[styles.letter, style]}>
      {ch}
    </Animated.Text>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: SPLASH_BG, zIndex: 1000, elevation: 1000 },
  wordRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: WORD_LINE + 6,
    flexDirection: 'row',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  letter: {
    fontFamily: 'Inter_700Bold',
    fontSize: WORD_SIZE,
    lineHeight: WORD_LINE,
    letterSpacing: -0.32,
    color: '#F3F6FF',
    includeFontPadding: false,
  },
});
