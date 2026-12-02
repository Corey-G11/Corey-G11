/**
 * Exercise motion library.
 *
 * Every exercise is drawn as a 2D stick figure in a 100×100 design box and
 * described by a pose function `pose(t)` for t in [0, 1] (start → end of the
 * rep). Poses use world angles in degrees with screen conventions:
 *
 *   0 = pointing down, 90 = left, 180 = up, -90 (270) = right
 *
 * (a positive angle rotates a downward segment clockwise on screen). Side-view
 * figures face right.
 *
 * Authoring with world angles plus inverse kinematics keeps feet planted and
 * hands on the bar; `sampleMotion` turns each pose function into keyframes of
 * *relative* joint angles that the renderer can drive with a single Animated
 * value. This module is pure (no React Native imports) so it can be tested
 * and previewed in Node.
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Limb {
  /** Upper arm / thigh world angle. */
  upper: number;
  /** Forearm / shin world angle. */
  lower: number;
  /** Foot world angle (legs only). Defaults to -90 (flat, toes forward). */
  end?: number;
}

export interface Pose {
  /** Pelvis position in design units. */
  root: Pt;
  /** World angle from pelvis to neck. 180 = upright. */
  torso: number;
  /** World angle from neck to head. Defaults to the torso angle. */
  head?: number;
  nearArm: Limb;
  farArm: Limb;
  nearLeg: Limb;
  farLeg: Limb;
}

export type Implement = 'plate' | 'dumbbell' | 'handle' | 'roller';

export type Prop =
  | { kind: 'beam'; a: Pt; b: Pt; w: number }
  | { kind: 'circle'; c: Pt; r: number };

export interface Motion {
  key: string;
  /** One-line form cue shown under the animation. */
  cue: string;
  view: 'side' | 'front';
  /** Seconds for one direction of the rep (start → end). */
  duration: number;
  /** Seconds to pause at each end of the rep. */
  hold: number;
  pose: (t: number) => Pose;
  hand?: Implement;
  ankle?: Implement;
  pelvis?: Implement;
  /** Draw a plate under the near foot (leg press platform). */
  footPlate?: boolean;
  /** Cable pulley the hands are attached to. */
  cable?: Pt;
  props: Prop[];
}

/* ------------------------------------------------------------------ */
/* Skeleton                                                            */
/* ------------------------------------------------------------------ */

export const BONES = {
  torso: 24,
  shoulderDrop: 2,
  neck: 3,
  headR: 5.5,
  upperArm: 13,
  forearm: 12,
  thigh: 18,
  shin: 18,
  foot: 7,
} as const;

const GROUND = 94;
/** Ankle height when the foot is flat on the floor. */
const ANKLE_Y = GROUND - 1.5;

/** Side view draws the far limbs slightly offset so both are visible. */
export const OFFSETS = {
  side: { shoulderNear: 0, shoulderFar: 1.5, hipNear: 0, hipFar: -1.5 },
  front: { shoulderNear: 6, shoulderFar: -6, hipNear: -3.5, hipFar: 3.5 },
} as const;

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Unit vector for a world angle. */
export function dir(deg: number): Pt {
  return { x: -Math.sin(rad(deg)), y: Math.cos(rad(deg)) };
}

/** World angle pointing from `a` to `b`. */
export function aim(a: Pt, b: Pt): number {
  return (Math.atan2(-(b.x - a.x), b.y - a.y) * 180) / Math.PI;
}

const add = (p: Pt, v: Pt, s = 1): Pt => ({ x: p.x + v.x * s, y: p.y + v.y * s });
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerpPt = (a: Pt, b: Pt, t: number): Pt => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });

/**
 * Two-bone inverse kinematics. Returns world angles for a limb reaching from
 * `from` to `to`. `bend` picks which way the middle joint points: +1 bends it
 * clockwise of the from→to line, -1 counter-clockwise.
 */
export function ik(from: Pt, to: Pt, a: number, b: number, bend: 1 | -1): { upper: number; lower: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const d = Math.min(Math.hypot(dx, dy), a + b - 0.01);
  const phi = aim(from, to);
  const cos = (a * a + d * d - b * b) / (2 * a * d);
  const alpha = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
  const upper = phi + bend * alpha;
  const mid = add(from, dir(upper), a);
  return { upper, lower: aim(mid, to) };
}

/** Near-side shoulder position for a side-view root and torso angle. */
function shoulderAt(root: Pt, torso: number): Pt {
  return add(root, dir(torso), BONES.torso - BONES.shoulderDrop);
}

/** Arm IK; for an overhead reach, bend +1 points the elbow forward. */
function armTo(shoulder: Pt, hand: Pt, bend: 1 | -1 = 1): Limb {
  return ik(shoulder, hand, BONES.upperArm, BONES.forearm, bend);
}

/** Leg IK: knee forward (toward the direction the figure faces). */
function legTo(hip: Pt, ankle: Pt, foot = -90): Limb {
  return { ...ik(hip, ankle, BONES.thigh, BONES.shin, -1), end: foot };
}

export interface Skeleton {
  pelvis: Pt;
  neck: Pt;
  head: Pt;
  arms: { shoulder: Pt; elbow: Pt; hand: Pt }[];
  legs: { hip: Pt; knee: Pt; ankle: Pt; toe: Pt }[];
}

/** Forward kinematics: joint positions for a pose (index 0 = near, 1 = far). */
export function fk(p: Pose, view: Motion['view'] = 'side'): Skeleton {
  const o = OFFSETS[view];
  const td = dir(p.torso);
  // Torso-local +x axis (perpendicular to the torso bone) in world space.
  const tx = { x: td.y, y: -td.x };
  const neck = add(p.root, td, BONES.torso);
  const head = add(neck, dir(p.head ?? p.torso), BONES.neck + BONES.headR);
  const shoulderBase = add(p.root, td, BONES.torso - BONES.shoulderDrop);

  const arm = (l: Limb, off: number) => {
    const shoulder = add(shoulderBase, tx, off);
    const elbow = add(shoulder, dir(l.upper), BONES.upperArm);
    const hand = add(elbow, dir(l.lower), BONES.forearm);
    return { shoulder, elbow, hand };
  };
  const leg = (l: Limb, off: number) => {
    const hip = { x: p.root.x + off, y: p.root.y };
    const knee = add(hip, dir(l.upper), BONES.thigh);
    const ankle = add(knee, dir(l.lower), BONES.shin);
    const toe = add(ankle, dir(l.end ?? -90), BONES.foot);
    return { hip, knee, ankle, toe };
  };

  return {
    pelvis: p.root,
    neck,
    head,
    arms: [arm(p.nearArm, o.shoulderNear), arm(p.farArm, o.shoulderFar)],
    legs: [leg(p.nearLeg, o.hipNear), leg(p.farLeg, o.hipFar)],
  };
}

/** Shift a pose so the given near-side point lands on `target`. */
function pin(p: Pose, pick: (s: Skeleton) => Pt, target: Pt, view: Motion['view'] = 'side'): Pose {
  const at = pick(fk(p, view));
  return { ...p, root: { x: p.root.x + target.x - at.x, y: p.root.y + target.y - at.y } };
}

const same = (l: Limb): [Limb, Limb] => [l, { ...l }];

/** Arms angles expressed relative to the torso (so they ride along with it). */
const armRel = (torso: number, upper: number, lower: number): Limb => ({
  upper: torso + upper,
  lower: torso + lower,
});

/** Common floor line. */
const FLOOR: Prop = { kind: 'beam', a: { x: 4, y: GROUND + 1 }, b: { x: 96, y: GROUND + 1 }, w: 1 };

/** Bench: top beam plus two legs to the floor. */
function bench(x1: number, x2: number, top: number): Prop[] {
  return [
    { kind: 'beam', a: { x: x1, y: top }, b: { x: x2, y: top }, w: 4 },
    { kind: 'beam', a: { x: x1 + 4, y: top }, b: { x: x1 + 4, y: GROUND }, w: 2 },
    { kind: 'beam', a: { x: x2 - 4, y: top }, b: { x: x2 - 4, y: GROUND }, w: 2 },
  ];
}

/** Standing pose builder with both feet planted under the pelvis. */
function standing(
  ankleX: number,
  pelvisOffset: Pt,
  torso: number,
  arm: Limb,
  extra: Partial<Pose> = {},
): Pose {
  const ankle = { x: ankleX, y: ANKLE_Y };
  const root = add(ankle, pelvisOffset);
  const leg = legTo(root, ankle);
  const [nearArm, farArm] = same(arm);
  const [nearLeg, farLeg] = same(leg);
  return { root, torso, nearArm, farArm, nearLeg, farLeg, ...extra };
}

/* ------------------------------------------------------------------ */
/* Motions                                                             */
/* ------------------------------------------------------------------ */

const STAND: Pt = { x: -1, y: -35.6 };

const benchPress: Motion = {
  key: 'bench_press',
  cue: 'Lower the bar to mid-chest, then press back to lockout.',
  view: 'side',
  duration: 1.3,
  hold: 0.25,
  hand: 'plate',
  pose: (t) => {
    const root = { x: 60, y: 69 };
    const sh = shoulderAt(root, 90);
    // Straight bar path from lockout over the shoulder down to mid-chest.
    const arm = armTo(sh, lerpPt(add(sh, { x: 1, y: -24.6 }), add(sh, { x: 5, y: -6 }), t));
    const leg = legTo(root, { x: 80, y: ANKLE_Y });
    return { root, torso: 90, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [FLOOR, ...bench(26, 66, 73)],
};

const inclinePress: Motion = {
  key: 'incline_press',
  cue: 'On a 30–45° incline, lower the dumbbells to upper chest, press up.',
  view: 'side',
  duration: 1.3,
  hold: 0.25,
  hand: 'dumbbell',
  pose: (t) => {
    const root = { x: 60, y: 72 };
    const sh = shoulderAt(root, 130);
    const arm = armTo(sh, lerpPt(add(sh, { x: 3, y: -24.6 }), add(sh, { x: 6, y: -5 }), t));
    const leg = legTo(root, { x: 80, y: ANKLE_Y });
    return { root, torso: 130, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [
    FLOOR,
    // Backrest along the torso, set just behind it.
    { kind: 'beam', a: { x: 61, y: 77 }, b: { x: 40, y: 59.5 }, w: 4 },
    { kind: 'beam', a: { x: 60, y: 76.5 }, b: { x: 72, y: 76.5 }, w: 4 },
    { kind: 'beam', a: { x: 62, y: 77 }, b: { x: 62, y: GROUND }, w: 2 },
    { kind: 'beam', a: { x: 44, y: 63 }, b: { x: 44, y: GROUND }, w: 2 },
  ],
};

const shoulderPress: Motion = {
  key: 'shoulder_press',
  cue: 'Press the bar from your collarbone straight overhead; ribs down.',
  view: 'side',
  duration: 1.2,
  hold: 0.25,
  hand: 'plate',
  pose: (t) => {
    const torso = lerp(182, 178, t);
    const base = standing(50, STAND, torso, { upper: 0, lower: 0 });
    const sh = shoulderAt(base.root, torso);
    // Bar travels from the collarbone straight up to lockout overhead.
    const arm = armTo(sh, lerpPt(add(sh, { x: 5, y: -3 }), add(sh, { x: 0.5, y: -24.6 }), t));
    return { ...base, nearArm: arm, farArm: { ...arm } };
  },
  props: [FLOOR],
};

const lateralRaise: Motion = {
  key: 'lateral_raise',
  cue: 'Raise the dumbbells out to the sides to shoulder height, soft elbows.',
  view: 'front',
  duration: 1.1,
  hold: 0.3,
  hand: 'dumbbell',
  pose: (t) => {
    const root = { x: 50, y: ANKLE_Y - 35.9 };
    const up = lerp(10, 88, t);
    return {
      root,
      torso: 180,
      // Near arm is on screen-left in the front view.
      nearArm: { upper: up, lower: up + lerp(4, 8, t) },
      farArm: { upper: -up, lower: -up - lerp(4, 8, t) },
      nearLeg: { upper: 2, lower: 2, end: 0 },
      farLeg: { upper: -2, lower: -2, end: 0 },
    };
  },
  props: [FLOOR],
};

const tricepPushdown: Motion = {
  key: 'tricep_pushdown',
  cue: 'Elbows pinned to your sides — push the handle down to full lockout.',
  view: 'side',
  duration: 1.0,
  hold: 0.25,
  hand: 'handle',
  cable: { x: 76, y: 8 },
  pose: (t) =>
    standing(46, STAND, 192, { upper: -8, lower: lerp(-130, -8, t) }),
  props: [
    FLOOR,
    { kind: 'beam', a: { x: 82, y: 6 }, b: { x: 82, y: GROUND }, w: 3 },
    { kind: 'beam', a: { x: 76, y: 6 }, b: { x: 82, y: 6 }, w: 2 },
    { kind: 'circle', c: { x: 76, y: 8 }, r: 2.5 },
  ],
};

const bicepCurl: Motion = {
  key: 'bicep_curl',
  cue: 'Keep elbows still and curl the dumbbells up to your shoulders.',
  view: 'side',
  duration: 1.1,
  hold: 0.25,
  hand: 'dumbbell',
  pose: (t) => standing(50, STAND, 180, { upper: lerp(-2, -10, t), lower: lerp(-4, -155, t) }),
  props: [FLOOR],
};

const pullUp: Motion = {
  key: 'pull_up',
  cue: 'From a dead hang, pull your chest to the bar, then lower under control.',
  view: 'side',
  duration: 1.2,
  hold: 0.3,
  pose: (t) => {
    const grip = { x: 54, y: 18 };
    const torso = lerp(178, 170, t);
    // The shoulders rise from a dead hang until the chest meets the bar.
    const sh = lerpPt({ x: grip.x - 2, y: grip.y + 24.4 }, { x: grip.x - 7, y: grip.y + 6 }, t);
    const root = add(sh, dir(torso), -(BONES.torso - BONES.shoulderDrop));
    const arm = armTo(sh, grip);
    const leg: Limb = { upper: lerp(-8, -18, t), lower: lerp(55, 65, t), end: lerp(-30, -20, t) };
    return { root, torso, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [
    FLOOR,
    { kind: 'beam', a: { x: 30, y: 18 }, b: { x: 76, y: 18 }, w: 2.5 },
    { kind: 'beam', a: { x: 76, y: 18 }, b: { x: 76, y: GROUND }, w: 2.5 },
  ],
};

const barbellRow: Motion = {
  key: 'barbell_row',
  cue: 'Hinge to ~45°, flat back — row the bar to your lower ribs.',
  view: 'side',
  duration: 1.0,
  hold: 0.25,
  hand: 'plate',
  pose: (t) =>
    standing(50, { x: -8, y: -33 }, 245, { upper: lerp(-2, 98, t), lower: lerp(0, 8, t) }),
  props: [FLOOR],
};

const latPulldown: Motion = {
  key: 'lat_pulldown',
  cue: 'Pull the bar to your upper chest, driving elbows down and back.',
  view: 'side',
  duration: 1.1,
  hold: 0.25,
  hand: 'handle',
  cable: { x: 51, y: 5 },
  pose: (t) => {
    const root = { x: 44, y: 74 };
    const torso = 172;
    const sh = shoulderAt(root, torso);
    // Bar comes straight down in front of the face; elbows drive down and back.
    const arm = armTo(sh, lerpPt(add(sh, { x: 7, y: -23.5 }), add(sh, { x: 8, y: -3 }), t), -1);
    const leg: Limb = { upper: -90, lower: 0, end: -90 };
    return { root, torso, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [
    FLOOR,
    { kind: 'beam', a: { x: 32, y: 77.5 }, b: { x: 54, y: 77.5 }, w: 4 },
    { kind: 'beam', a: { x: 43, y: 78 }, b: { x: 43, y: GROUND }, w: 2.5 },
    { kind: 'circle', c: { x: 58, y: 68.5 }, r: 3 },
    { kind: 'beam', a: { x: 24, y: 4 }, b: { x: 53, y: 4 }, w: 2.5 },
    { kind: 'beam', a: { x: 24, y: 4 }, b: { x: 24, y: GROUND }, w: 3 },
    { kind: 'circle', c: { x: 51, y: 5 }, r: 2.5 },
  ],
};

const facePull: Motion = {
  key: 'face_pull',
  cue: 'Pull the rope toward your forehead, elbows high, squeeze the rear delts.',
  view: 'side',
  duration: 1.0,
  hold: 0.3,
  hand: 'handle',
  cable: { x: 90, y: 33 },
  pose: (t) => {
    const torso = lerp(180, 176, t);
    const base = standing(40, STAND, torso, { upper: 0, lower: 0 });
    const sh = shoulderAt(base.root, torso);
    // Rope travels from arm's length straight back to the forehead, elbows high.
    const arm = armTo(sh, lerpPt(add(sh, { x: 24.6, y: -1 }), add(sh, { x: 6, y: -12 }), t), -1);
    return { ...base, nearArm: arm, farArm: { ...arm } };
  },
  props: [
    FLOOR,
    { kind: 'beam', a: { x: 93, y: 10 }, b: { x: 93, y: GROUND }, w: 3 },
    { kind: 'circle', c: { x: 90, y: 33 }, r: 2.5 },
  ],
};

const backSquat: Motion = {
  key: 'back_squat',
  cue: 'Bar on your upper back; sit down and back until thighs are parallel.',
  view: 'side',
  duration: 1.4,
  hold: 0.25,
  hand: 'plate',
  pose: (t) => {
    const torso = lerp(182, 222, t);
    const pelvis = lerpPt(STAND, { x: -17, y: -20 }, t);
    return standing(52, pelvis, torso, armRel(torso, -145, -22));
  },
  props: [FLOOR],
};

const romanianDeadlift: Motion = {
  key: 'romanian_deadlift',
  cue: 'Soft knees, push your hips back and slide the bar down your thighs.',
  view: 'side',
  duration: 1.4,
  hold: 0.25,
  hand: 'plate',
  pose: (t) =>
    standing(50, lerpPt(STAND, { x: -10, y: -34 }, t), lerp(182, 258, t), { upper: 0, lower: 0 }),
  props: [FLOOR],
};

const legPress: Motion = {
  key: 'leg_press',
  cue: 'Lower the sled until knees reach ~90°, then drive through your heels.',
  view: 'side',
  duration: 1.3,
  hold: 0.25,
  footPlate: true,
  pose: (t) => {
    const root = { x: 38, y: 72 };
    const s = lerp(34.5, 20, t);
    const ankle = add(root, { x: 0.707, y: -0.707 }, s);
    // Knees fold toward the chest (the side away from the floor).
    const leg: Limb = { ...ik(root, ankle, BONES.thigh, BONES.shin, -1), end: 135 };
    const arm: Limb = { upper: 10, lower: -40 };
    return { root, torso: 128, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [
    FLOOR,
    // Reclined back pad and seat.
    { kind: 'beam', a: { x: 40, y: 76 }, b: { x: 23, y: 62 }, w: 4 },
    { kind: 'beam', a: { x: 34, y: 76 }, b: { x: 48, y: 76 }, w: 4 },
    { kind: 'beam', a: { x: 38, y: 77 }, b: { x: 38, y: GROUND }, w: 2.5 },
    // Sled rail.
    { kind: 'beam', a: { x: 60, y: 56 }, b: { x: 90, y: 26 }, w: 1.5 },
  ],
};

const legCurl: Motion = {
  key: 'leg_curl',
  cue: 'Lying face down, curl the pad toward your glutes, hips stay down.',
  view: 'side',
  duration: 1.1,
  hold: 0.25,
  ankle: 'roller',
  pose: (t) => {
    const root = { x: 40, y: 67 };
    const shin = lerp(94, 200, t);
    const leg: Limb = { upper: 92, lower: shin, end: shin - 90 };
    const arm: Limb = { upper: 0, lower: -80 };
    return { root, torso: 268, head: 262, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [FLOOR, ...bench(16, 76, 71)],
};

const calfRaise: Motion = {
  key: 'calf_raise',
  cue: 'Rise onto the balls of your feet as high as you can, pause, lower slowly.',
  view: 'side',
  duration: 0.9,
  hold: 0.35,
  hand: 'dumbbell',
  pose: (t) => {
    const foot = lerp(-90, -42, t);
    const leg: Limb = { upper: 0, lower: 0, end: foot };
    const arm: Limb = { upper: 0, lower: 0 };
    const p: Pose = {
      root: { x: 0, y: 0 },
      torso: 180,
      nearArm: arm,
      farArm: { ...arm },
      nearLeg: leg,
      farLeg: { ...leg },
    };
    return pin(p, (s) => s.legs[0].toe, { x: 54, y: ANKLE_Y });
  },
  props: [FLOOR],
};

const deadlift: Motion = {
  key: 'deadlift',
  cue: 'Bar over mid-foot, flat back — stand up by pushing the floor away.',
  view: 'side',
  duration: 1.4,
  hold: 0.3,
  hand: 'plate',
  pose: (t) => {
    const pelvis = lerpPt({ x: -15, y: -25 }, STAND, t);
    // At the floor the torso leans so the hanging arms put the bar over the
    // mid-foot; at lockout it is upright.
    const root = { x: 50 + pelvis.x, y: ANKLE_Y + pelvis.y };
    let floorTorso = aim(root, { x: 55, y: 86 - BONES.upperArm - BONES.forearm });
    if (floorTorso < 0) floorTorso += 360;
    return standing(50, pelvis, lerp(floorTorso, 181, t), { upper: 0, lower: 0 });
  },
  props: [FLOOR],
};

const hipThrust: Motion = {
  key: 'hip_thrust',
  cue: 'Upper back on the bench, drive hips up until torso and thighs are level.',
  view: 'side',
  duration: 1.1,
  hold: 0.35,
  pelvis: 'plate',
  pose: (t) => {
    const shoulder = { x: 28, y: 69 };
    const ankle = { x: 70, y: ANKLE_Y };
    const root = lerpPt({ x: 44, y: 84 }, { x: 49.5, y: 70 }, t);
    const torso = aim(root, shoulder);
    const leg = legTo(root, ankle);
    const arm: Limb = { upper: torso - 150, lower: torso - 70 };
    return { root, torso, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [FLOOR, ...bench(4, 30, 73)],
};

const bulgarianSplitSquat: Motion = {
  key: 'split_squat',
  cue: 'Rear foot on the bench; drop straight down until the front thigh is parallel.',
  view: 'side',
  duration: 1.3,
  hold: 0.25,
  hand: 'dumbbell',
  pose: (t) => {
    const front = { x: 62, y: ANKLE_Y };
    const rear = { x: 24, y: 72.5 };
    const root = lerpPt({ x: 49, y: 60 }, { x: 45, y: 73 }, t);
    const torso = lerp(186, 196, t);
    const nearLeg = legTo(root, front);
    // Rear knee points down toward the floor.
    const farLeg: Limb = { ...ik(root, rear, BONES.thigh, BONES.shin, -1), end: 100 };
    const arm: Limb = { upper: 0, lower: 0 };
    return { root, torso, nearArm: arm, farArm: { ...arm }, nearLeg, farLeg };
  },
  props: [FLOOR, ...bench(8, 30, 76)],
};

const plank: Motion = {
  key: 'plank',
  cue: 'Hold — elbows under shoulders, one straight line from head to heels.',
  view: 'side',
  duration: 1.8,
  hold: 0.6,
  pose: (t) => {
    const elbow = { x: 72, y: 90.5 };
    const shoulder = { x: 72, y: 90.5 - BONES.upperArm };
    const len = BONES.torso - BONES.shoulderDrop;
    // One straight line from shoulders to heels, toes on the floor.
    const along = dir(aim(shoulder, { x: 16, y: 87.5 }));
    const ankle = add(shoulder, along, len + BONES.thigh + BONES.shin - 0.4);
    // A small breathing lift of the hips; the line stays straight.
    const root = { x: shoulder.x + along.x * len, y: shoulder.y + along.y * len - lerp(0, 1.2, t) };
    const torso = aim(root, shoulder);
    const leg = legTo(root, ankle, 12);
    const arm: Limb = { upper: aim(shoulder, elbow), lower: -90 };
    return { root, torso, nearArm: arm, farArm: { ...arm }, nearLeg: leg, farLeg: { ...leg } };
  },
  props: [FLOOR],
};

const cableCrunch: Motion = {
  key: 'cable_crunch',
  cue: 'Kneeling, hold the rope by your head and crunch your ribs toward your hips.',
  view: 'side',
  duration: 1.1,
  hold: 0.3,
  hand: 'handle',
  cable: { x: 80, y: 6 },
  pose: (t) => {
    const root = { x: 48, y: 72 };
    const torso = lerp(194, 258, t);
    const leg: Limb = { upper: 0, lower: 90, end: 20 };
    return {
      root,
      torso,
      head: torso + lerp(0, 25, t),
      nearArm: armRel(torso, -240, -12),
      farArm: armRel(torso, -240, -12),
      nearLeg: leg,
      farLeg: { ...leg },
    };
  },
  props: [
    FLOOR,
    { kind: 'beam', a: { x: 86, y: 4 }, b: { x: 86, y: GROUND }, w: 3 },
    { kind: 'beam', a: { x: 80, y: 4 }, b: { x: 86, y: 4 }, w: 2 },
    { kind: 'circle', c: { x: 80, y: 6 }, r: 2.5 },
  ],
};

/** Bodyweight squat — used for exercises we have no specific motion for. */
const genericSquat: Motion = {
  ...backSquat,
  key: 'generic',
  cue: 'Controlled reps through a full range of motion.',
  hand: undefined,
  pose: (t) => {
    const torso = lerp(182, 215, t);
    return standing(52, lerpPt(STAND, { x: -17, y: -20 }, t), torso, {
      upper: lerp(0, -90, t),
      lower: lerp(0, -90, t),
    });
  },
};

export const MOTIONS: Record<string, Motion> = Object.fromEntries(
  [
    benchPress,
    inclinePress,
    shoulderPress,
    lateralRaise,
    tricepPushdown,
    bicepCurl,
    pullUp,
    barbellRow,
    latPulldown,
    facePull,
    backSquat,
    romanianDeadlift,
    legPress,
    legCurl,
    calfRaise,
    deadlift,
    hipThrust,
    bulgarianSplitSquat,
    plank,
    cableCrunch,
    genericSquat,
  ].map((m) => [m.key, m]),
);

/* ------------------------------------------------------------------ */
/* Exercise → motion lookup                                            */
/* ------------------------------------------------------------------ */

const normalize = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Exact names from the seeded exercise library. */
const BY_NAME: Record<string, string> = {
  'bench press': 'bench_press',
  'incline db press': 'incline_press',
  'shoulder press': 'shoulder_press',
  'lateral raises': 'lateral_raise',
  'tricep pushdowns': 'tricep_pushdown',
  'pull ups': 'pull_up',
  'barbell row': 'barbell_row',
  'lat pulldown': 'lat_pulldown',
  'bicep curls': 'bicep_curl',
  'face pulls': 'face_pull',
  'back squat': 'back_squat',
  'romanian deadlift': 'romanian_deadlift',
  'leg press': 'leg_press',
  'leg curl': 'leg_curl',
  'calf raises': 'calf_raise',
  deadlift: 'deadlift',
  'hip thrust': 'hip_thrust',
  'bulgarian split squat': 'split_squat',
  plank: 'plank',
  'cable crunch': 'cable_crunch',
};

/** Keyword fallbacks for exercises added later. Order matters. */
const KEYWORDS: [RegExp, string][] = [
  [/\bincline\b.*\bpress\b/, 'incline_press'],
  [/\b(bench|chest press|push ?up)/, 'bench_press'],
  [/\b(overhead|shoulder|military) press\b/, 'shoulder_press'],
  [/\blateral raise/, 'lateral_raise'],
  [/\b(pushdown|tricep|skull)/, 'tricep_pushdown'],
  [/\b(pull ?up|chin ?up)/, 'pull_up'],
  [/\bpulldown\b/, 'lat_pulldown'],
  [/\bface pull/, 'face_pull'],
  [/\brow\b/, 'barbell_row'],
  [/\bleg curl|hamstring curl/, 'leg_curl'],
  [/\bcurl/, 'bicep_curl'],
  [/\b(romanian|rdl|stiff leg)/, 'romanian_deadlift'],
  [/\bdeadlift\b/, 'deadlift'],
  [/\b(split squat|lunge)/, 'split_squat'],
  [/\bleg press\b/, 'leg_press'],
  [/\bsquat\b/, 'back_squat'],
  [/\b(hip thrust|glute bridge)/, 'hip_thrust'],
  [/\bcalf/, 'calf_raise'],
  [/\bplank\b/, 'plank'],
  [/\bcrunch|sit ?up/, 'cable_crunch'],
];

const BY_MUSCLE: Record<string, string> = {
  chest: 'bench_press',
  shoulders: 'shoulder_press',
  triceps: 'tricep_pushdown',
  back: 'barbell_row',
  biceps: 'bicep_curl',
  'rear delts': 'face_pull',
  quads: 'back_squat',
  hamstrings: 'romanian_deadlift',
  calves: 'calf_raise',
  'posterior chain': 'deadlift',
  glutes: 'hip_thrust',
  core: 'plank',
};

/** Finds the motion for an exercise by exact name, keyword, then muscle group. */
export function motionFor(name: string, muscleGroup?: string | null): Motion {
  const n = normalize(name);
  const exact = BY_NAME[n];
  if (exact) return MOTIONS[exact];
  for (const [re, key] of KEYWORDS) {
    if (re.test(n)) return MOTIONS[key];
  }
  const byMuscle = muscleGroup ? BY_MUSCLE[normalize(muscleGroup)] : undefined;
  return MOTIONS[byMuscle ?? 'generic'];
}

/* ------------------------------------------------------------------ */
/* Sampling into renderer keyframes                                    */
/* ------------------------------------------------------------------ */

/** Joint angles relative to their parent bone — what the renderer rotates. */
export interface Frame {
  root: Pt;
  torso: number;
  head: number;
  arms: [ArmFrame, ArmFrame];
  legs: [LegFrame, LegFrame];
  /** Cable angle relative to the forearm and its length (near hand). */
  cable?: { angle: number; length: number };
}
export interface ArmFrame {
  upper: number;
  lower: number;
}
export interface LegFrame {
  upper: number;
  lower: number;
  end: number;
}

const wrap = (deg: number): number => {
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
};

function toFrame(m: Motion, p: Pose): Frame {
  const arm = (l: Limb): ArmFrame => ({
    upper: wrap(l.upper - p.torso),
    lower: wrap(l.lower - l.upper),
  });
  const leg = (l: Limb): LegFrame => ({
    upper: wrap(l.upper),
    lower: wrap(l.lower - l.upper),
    end: wrap((l.end ?? -90) - l.lower),
  });
  const frame: Frame = {
    root: p.root,
    torso: wrap(p.torso),
    head: wrap((p.head ?? p.torso) - p.torso),
    arms: [arm(p.nearArm), arm(p.farArm)],
    legs: [leg(p.nearLeg), leg(p.farLeg)],
  };
  if (m.cable) {
    const hand = fk(p, m.view).arms[0].hand;
    frame.cable = {
      angle: wrap(aim(hand, m.cable) - p.nearArm.lower),
      length: Math.hypot(m.cable.x - hand.x, m.cable.y - hand.y),
    };
  }
  return frame;
}

/** Keeps each angle track continuous so the renderer never spins 360°. */
function unwrapTrack(values: number[]): number[] {
  const out = [values[0]];
  for (let i = 1; i < values.length; i++) {
    let v = values[i];
    while (v - out[i - 1] > 180) v -= 360;
    while (v - out[i - 1] < -180) v += 360;
    out.push(v);
  }
  return out;
}

export interface Track {
  input: number[];
  /** Numeric tracks keyed by joint path, e.g. "arms.0.upper". */
  values: Record<string, number[]>;
}

/** Samples a motion into evenly spaced keyframes (default 9). */
export function sampleMotion(m: Motion, samples = 9): Track {
  const frames: Frame[] = [];
  const input: number[] = [];
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    input.push(t);
    frames.push(toFrame(m, m.pose(t)));
  }
  const pick = (f: (fr: Frame) => number): number[] => frames.map(f);
  const angle = (f: (fr: Frame) => number): number[] => unwrapTrack(pick(f));
  const values: Record<string, number[]> = {
    'root.x': pick((f) => f.root.x),
    'root.y': pick((f) => f.root.y),
    torso: angle((f) => f.torso),
    head: angle((f) => f.head),
  };
  for (const i of [0, 1] as const) {
    values[`arms.${i}.upper`] = angle((f) => f.arms[i].upper);
    values[`arms.${i}.lower`] = angle((f) => f.arms[i].lower);
    values[`legs.${i}.upper`] = angle((f) => f.legs[i].upper);
    values[`legs.${i}.lower`] = angle((f) => f.legs[i].lower);
    values[`legs.${i}.end`] = angle((f) => f.legs[i].end);
  }
  if (m.cable) {
    values['cable.angle'] = angle((f) => f.cable?.angle ?? 0);
    values['cable.length'] = pick((f) => f.cable?.length ?? 0);
  }
  return { input, values };
}

/** Linear interpolation of a sampled track at t — mirrors Animated.interpolate. */
export function valueAt(track: Track, key: string, t: number): number {
  const { input } = track;
  const vals = track.values[key];
  if (t <= input[0]) return vals[0];
  for (let i = 1; i < input.length; i++) {
    if (t <= input[i]) {
      const u = (t - input[i - 1]) / (input[i] - input[i - 1]);
      return lerp(vals[i - 1], vals[i], u);
    }
  }
  return vals[vals.length - 1];
}
