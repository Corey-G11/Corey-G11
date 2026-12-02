import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { theme } from '../../../theme';
import {
  BONES,
  OFFSETS,
  motionFor,
  sampleMotion,
  type Implement,
  type Motion,
  type Prop,
  type Track,
} from '../animation/motions';

interface ExerciseAnimationProps {
  /** Exercise name, e.g. "Back Squat". */
  name: string;
  /** Used to pick a motion when the name isn't recognised. */
  muscleGroup?: string | null;
  /** Box size in px (square). */
  size?: number;
  /** Freeze on a single frame instead of looping. */
  paused?: boolean;
  /** Show the form cue under the figure. */
  showCue?: boolean;
}

const NEAR = theme.colors.emerald;
const FAR_SIDE = '#0B7A43';
const PROP = '#2E2E2E';
const IMPLEMENT = theme.colors.white;
const ACCENT = theme.colors.amber;

/**
 * Looping stick-figure demonstration of an exercise. Built only from
 * React Native Views and the Animated API (no SVG/Lottie dependency): each
 * joint is a zero-sized view rotated around its own origin, nested so child
 * bones follow their parents, and every rotation is driven natively from a
 * single progress value.
 */
export function ExerciseAnimation({
  name,
  muscleGroup,
  size = 160,
  paused = false,
  showCue = false,
}: ExerciseAnimationProps): React.JSX.Element {
  const motion = useMemo(() => motionFor(name, muscleGroup), [name, muscleGroup]);
  const track = useMemo(() => sampleMotion(motion), [motion]);
  const progress = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReducedMotion();
  const still = paused || reduceMotion;

  useEffect(() => {
    if (still) {
      // A frozen frame shows the hardest point of the rep (bottom of the
      // squat, bar at the chest, ...), which explains the movement best.
      progress.setValue(1);
      return undefined;
    }
    progress.setValue(0);
    const ease = Easing.inOut(Easing.quad);
    const ms = motion.duration * 1000;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(progress, { toValue: 1, duration: ms, easing: ease, useNativeDriver: true }),
        Animated.delay(motion.hold * 1000),
        Animated.timing(progress, { toValue: 0, duration: ms, easing: ease, useNativeDriver: true }),
        Animated.delay(motion.hold * 1000),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [still, motion, progress]);

  const k = size / 100;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${name} demonstration. ${motion.cue}`}
    >
      <View style={[styles.box, { width: size, height: size }]}>
        {motion.props.map((p, i) => (
          <PropView key={i} prop={p} k={k} />
        ))}
        <Figure motion={motion} track={track} progress={progress} k={k} />
      </View>
      {showCue ? <Text style={[styles.cue, { maxWidth: size }]}>{motion.cue}</Text> : null}
    </View>
  );
}

/* ------------------------------------------------------------------ */

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (alive) setReduce(v);
      })
      .catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

type AnimatedNumber = Animated.AnimatedInterpolation<number>;
type AnimatedAngle = Animated.AnimatedInterpolation<string>;

interface FigureProps {
  motion: Motion;
  track: Track;
  progress: Animated.Value;
  k: number;
}

function Figure({ motion, track, progress, k }: FigureProps): React.JSX.Element {
  const a = useMemo(() => {
    const deg = (key: string): AnimatedAngle =>
      progress.interpolate({
        inputRange: track.input,
        outputRange: track.values[key].map((v) => `${v}deg`),
      });
    const num = (key: string): AnimatedNumber =>
      progress.interpolate({
        inputRange: track.input,
        outputRange: track.values[key].map((v) => v * k),
      });
    const arm = (i: 0 | 1) => ({ upper: deg(`arms.${i}.upper`), lower: deg(`arms.${i}.lower`) });
    const leg = (i: 0 | 1) => ({
      upper: deg(`legs.${i}.upper`),
      lower: deg(`legs.${i}.lower`),
      end: deg(`legs.${i}.end`),
    });
    return {
      x: num('root.x'),
      y: num('root.y'),
      torso: deg('torso'),
      head: deg('head'),
      arms: [arm(0), arm(1)] as const,
      legs: [leg(0), leg(1)] as const,
      cable: motion.cable
        ? {
            angle: deg('cable.angle'),
            // Scale factor for a 1-design-unit cable segment.
            length: progress.interpolate({
              inputRange: track.input,
              outputRange: track.values['cable.length'],
            }),
          }
        : undefined,
    };
  }, [motion, track, progress, k]);

  const front = motion.view === 'front';
  const off = OFFSETS[motion.view];
  const farColor = front ? NEAR : FAR_SIDE;
  const torsoW = (front ? 9 : 4.5) * k;
  const shoulderY = (BONES.torso - BONES.shoulderDrop) * k;
  // A barbell is one object — draw its plate once, on the near hand.
  const farHand = motion.hand && motion.hand !== 'plate' ? motion.hand : undefined;

  const arm = (i: 0 | 1, color: string, hand?: Implement, withCable = false) => (
    <Joint
      x={(i === 0 ? off.shoulderNear : off.shoulderFar) * k}
      y={shoulderY}
      rotate={a.arms[i].upper}
    >
      <Bone length={BONES.upperArm * k} width={2.6 * k} color={color} />
      <Joint y={BONES.upperArm * k} rotate={a.arms[i].lower}>
        <Bone length={BONES.forearm * k} width={2.4 * k} color={color} />
        <Joint y={BONES.forearm * k}>
          {withCable && a.cable ? (
            <Joint rotate={a.cable.angle} scaleY={a.cable.length}>
              <View style={[styles.cable, { height: k }]} />
            </Joint>
          ) : null}
          {hand ? <ImplementView kind={hand} k={k} /> : null}
        </Joint>
      </Joint>
    </Joint>
  );

  const leg = (i: 0 | 1, color: string) => (
    <Joint x={(i === 0 ? off.hipNear : off.hipFar) * k} rotate={a.legs[i].upper}>
      <Bone length={BONES.thigh * k} width={3 * k} color={color} />
      <Joint y={BONES.thigh * k} rotate={a.legs[i].lower}>
        <Bone length={BONES.shin * k} width={3 * k} color={color} />
        <Joint y={BONES.shin * k} rotate={a.legs[i].end}>
          <Bone length={BONES.foot * k} width={2.5 * k} color={color} />
          {i === 0 && motion.footPlate ? (
            <View
              style={[
                styles.footPlate,
                { left: -4.5 * k, top: -3.5 * k, width: 2 * k, height: 14 * k },
              ]}
            />
          ) : null}
        </Joint>
        {i === 0 && motion.ankle ? (
          <Joint y={BONES.shin * k}>
            <ImplementView kind={motion.ankle} k={k} />
          </Joint>
        ) : null}
      </Joint>
    </Joint>
  );

  return (
    <Animated.View
      collapsable={false}
      style={[styles.joint, { transform: [{ translateX: a.x }, { translateY: a.y }] }]}
    >
      {leg(1, farColor)}
      <Joint rotate={a.torso}>
        {arm(1, farColor, farHand)}
        <Bone length={BONES.torso * k} width={torsoW} color={NEAR} />
        <Joint y={BONES.torso * k} rotate={a.head}>
          <Bone length={BONES.neck * k} width={2.5 * k} color={NEAR} />
          <View
            style={[
              styles.head,
              {
                left: -BONES.headR * k,
                top: (BONES.neck + BONES.headR) * k - BONES.headR * k,
                width: BONES.headR * 2 * k,
                height: BONES.headR * 2 * k,
                borderRadius: BONES.headR * k,
              },
            ]}
          />
        </Joint>
      </Joint>
      {leg(0, NEAR)}
      <Joint rotate={a.torso}>{arm(0, NEAR, motion.hand, true)}</Joint>
      {motion.pelvis ? <ImplementView kind={motion.pelvis} k={k} /> : null}
    </Animated.View>
  );
}

interface JointProps {
  x?: number;
  y?: number;
  rotate?: AnimatedAngle;
  scaleY?: AnimatedNumber;
  children?: React.ReactNode;
}

/** Zero-sized view: rotating it pivots its children around (x, y). */
function Joint({ x = 0, y = 0, rotate, scaleY, children }: JointProps): React.JSX.Element {
  const transform: ({ rotate: AnimatedAngle } | { scaleY: AnimatedNumber })[] = [];
  if (rotate) transform.push({ rotate });
  if (scaleY) transform.push({ scaleY });
  return (
    <Animated.View collapsable={false} style={[styles.joint, { left: x, top: y, transform }]}>
      {children}
    </Animated.View>
  );
}

/** A bone pointing down the joint's local y axis, with rounded ends. */
function Bone({ length, width, color }: { length: number; width: number; color: string }): React.JSX.Element {
  return (
    <View
      style={{
        position: 'absolute',
        left: -width / 2,
        top: -width / 2,
        width,
        height: length + width,
        borderRadius: width / 2,
        backgroundColor: color,
      }}
    />
  );
}

function ImplementView({ kind, k }: { kind: Implement; k: number }): React.JSX.Element {
  const spec = {
    plate: { r: 8, fill: 'transparent', border: IMPLEMENT },
    dumbbell: { r: 4, fill: IMPLEMENT, border: IMPLEMENT },
    handle: { r: 2, fill: ACCENT, border: ACCENT },
    roller: { r: 3.5, fill: ACCENT, border: ACCENT },
  }[kind];
  const r = spec.r * k;
  return (
    <View
      style={{
        position: 'absolute',
        left: -r,
        top: -r,
        width: r * 2,
        height: r * 2,
        borderRadius: r,
        backgroundColor: spec.fill,
        borderWidth: Math.max(1.5, 1.8 * k),
        borderColor: spec.border,
      }}
    />
  );
}

function PropView({ prop, k }: { prop: Prop; k: number }): React.JSX.Element {
  if (prop.kind === 'circle') {
    const r = prop.r * k;
    return (
      <View
        style={{
          position: 'absolute',
          left: prop.c.x * k - r,
          top: prop.c.y * k - r,
          width: r * 2,
          height: r * 2,
          borderRadius: r,
          backgroundColor: PROP,
        }}
      />
    );
  }
  const dx = prop.b.x - prop.a.x;
  const dy = prop.b.y - prop.a.y;
  const len = Math.hypot(dx, dy) * k;
  const w = prop.w * k;
  const cx = ((prop.a.x + prop.b.x) / 2) * k;
  const cy = ((prop.a.y + prop.b.y) / 2) * k;
  return (
    <View
      style={{
        position: 'absolute',
        left: cx - (len + w) / 2,
        top: cy - w / 2,
        width: len + w,
        height: w,
        borderRadius: w / 2,
        backgroundColor: PROP,
        transform: [{ rotate: `${(Math.atan2(dy, dx) * 180) / Math.PI}deg` }],
      }}
    />
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    overflow: 'hidden',
  },
  joint: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    overflow: 'visible',
  },
  head: {
    position: 'absolute',
    backgroundColor: NEAR,
  },
  cable: {
    position: 'absolute',
    left: -0.5,
    top: 0,
    width: 1,
    backgroundColor: theme.colors.muted,
  },
  footPlate: {
    position: 'absolute',
    backgroundColor: ACCENT,
    borderRadius: 1,
  },
  cue: {
    color: theme.colors.muted,
    fontSize: 12,
    lineHeight: 17,
    marginTop: theme.spacing.sm,
  },
});
