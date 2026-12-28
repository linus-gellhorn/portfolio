import { PUFF_COUNT } from "./shaders";

/**
 * World layout: the lettering stands at z = 0 and is 4 units wide. The camera
 * starts in front of it, looking down -z, and ends just behind the "O".
 */
const UNITS_PER_WORLD = 256;
export const LOGO = { width: 1024, height: 443 };
export const TITLE = {
  halfWidth: LOGO.width / UNITS_PER_WORLD / 2,
  halfHeight: LOGO.height / UNITS_PER_WORLD / 2,
  depth: 0.06,
};

const toWorld = ([x, y]: number[]) => ({
  x: (x - LOGO.width / 2) / UNITS_PER_WORLD,
  y: (LOGO.height / 2 - y) / UNITS_PER_WORLD,
});
/** The hole in the "O" of GELLHORN, traced from the artwork. */
const HOLE = toWorld([690.5, 320]);
// prettier-ignore
const HOLE_OUTLINE = [
  [712.8,322],
  [713,325.8],
  [711.8,329.4],
  [710.8,333.1],
  [709.8,337.1],
  [707.9,340.9],
  [705.6,344.9],
  [702.4,348.3],
  [698.9,352.4],
  [694.5,356.8],
  [689,358.8],
  [683.2,358.8],
  [677.2,358.4],
  [671.2,357],
  [666.2,353.3],
  [662.7,348.3],
  [663.1,340.8],
  [666.1,333.7],
  [667.1,329.1],
  [667.5,325.4],
  [668,322],
  [668,318.7],
  [668.6,315.4],
  [668.7,311.7],
  [669.6,307.9],
  [670.1,303.1],
  [671.7,298.1],
  [673.6,291.7],
  [676.7,284.2],
  [682.5,281],
  [689,281],
  [695.1,283.2],
  [700.4,287],
  [704.4,291.7],
  [707.8,296.1],
  [709.9,301.1],
  [711.5,305.7],
  [712.4,310.1],
  [712.8,314.3],
  [713.4,318.1],
].map(toWorld);
/** Area of the artwork (x, y, size) kept as a close-up for the fly-through. */
export const DETAIL = { x: 610, y: 240, size: 160 };

/** How far behind the lettering the flight ends. */
const OVERSHOOT = 0.3;
/** Distance from the end of the flight to the page content. */
const CONTENT_DISTANCE = 1.1;

const clamp01 = (n: number) => Math.min(Math.max(n, 0), 1);
export const smooth = (from: number, to: number, n: number) => {
  const t = clamp01((n - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export interface View {
  tanX: number;
  tanY: number;
  /** Starting distance, chosen so the name fits any screen shape. */
  start: number;
}

export function createView(width: number, height: number): View {
  const aspect = width / height;
  const tanY = Math.tan(((aspect < 1 ? 60 : 50) * Math.PI) / 360);
  const tanX = tanY * aspect;
  const fill = aspect < 1 ? 0.92 : 0.7;
  return {
    tanX,
    tanY,
    start: Math.max(1.82 / (fill * tanX), 0.7 / (0.52 * tanY)),
  };
}

export interface Camera {
  x: number;
  y: number;
  z: number;
}

export function cameraAt(
  view: View,
  progress: number,
  pointer: { x: number; y: number }
): Camera {
  const z = (view.start + OVERSHOOT) * Math.pow(1 - progress, 2.1) - OVERSHOOT;
  // Line up with the "O" well before reaching it.
  const aim = smooth(0, 0.62, progress);
  const sway = 0.045 * view.start * (1 - smooth(0.1, 0.6, progress));
  return {
    x: HOLE.x * aim + pointer.x * sway,
    y: HOLE.y * aim + pointer.y * sway * 0.6,
    z,
  };
}

/** Where the page content sits on screen, as seen through the "O". */
export function contentAt(view: View, camera: Camera) {
  const distance = camera.z + OVERSHOOT + CONTENT_DISTANCE;
  const back = camera.z + TITLE.depth;
  const project = (offset: number, depth: number, tan: number) =>
    offset / (depth * tan) / 2;
  return {
    scale: CONTENT_DISTANCE / distance,
    // Offsets from the centre, as a fraction of the screen.
    x: project(HOLE.x - camera.x, distance, view.tanX),
    y: -project(HOLE.y - camera.y, distance, view.tanY),
    /** Outline to look through (0 to 1), or null once past the letter. */
    opening:
      back > 0.03
        ? HOLE_OUTLINE.map((point) => ({
            x: 0.5 + project(point.x - camera.x, back, view.tanX),
            y: 0.5 - project(point.y - camera.y, back, view.tanY),
          }))
        : null,
  };
}

interface CloudSpec {
  /** Resting place on the opening screen, -1 to 1 from the centre. */
  at: [number, number];
  /** Where it hides the name before the clouds part. */
  from?: [number, number];
  /** Distance as a multiple of the lettering's: below 1 is in front. */
  depth: number;
  size: number;
  shape: number;
  flip?: boolean;
}

const CLOUDS: CloudSpec[] = [
  // In front of the name. These part when the page opens.
  { at: [-0.92, -0.82], from: [-0.42, -0.3], depth: 0.5, size: 0.62, shape: 0 },
  { at: [0.95, -0.85], from: [0.4, -0.35], depth: 0.56, size: 0.66, shape: 1 },
  { at: [-1.02, 0.74], from: [-0.45, 0.3], depth: 0.64, size: 0.5, shape: 2 },
  {
    at: [1.04, 0.72],
    from: [0.4, 0.32],
    depth: 0.46,
    size: 0.5,
    shape: 0,
    flip: true,
  },
  { at: [0.02, -1.02], from: [0, -0.05], depth: 0.8, size: 0.56, shape: 2 },
  // Behind it.
  { at: [-0.34, 0.6], depth: 1.9, size: 0.3, shape: 1 },
  { at: [0.42, 0.78], depth: 2.4, size: 0.24, shape: 2, flip: true },
  { at: [-0.8, -0.1], depth: 2.1, size: 0.34, shape: 2, flip: true },
  { at: [0.85, 0.08], depth: 1.8, size: 0.32, shape: 0 },
  { at: [-0.35, -0.72], depth: 1.7, size: 0.55, shape: 1, flip: true },
  { at: [0.5, -0.66], depth: 1.6, size: 0.5, shape: 0 },
  // Far enough away to still be in view after the flight.
  { at: [-0.72, 0.3], depth: 4, size: 0.2, shape: 0 },
  { at: [0.8, -0.24], depth: 4.4, size: 0.22, shape: 1 },
  { at: [0.68, 0.5], depth: 5.5, size: 0.13, shape: 2 },
];

export interface Cloud {
  x: number;
  y: number;
  z: number;
  scale: number;
  shape: number;
  flip: number;
  haze: number;
  inFront: boolean;
}

/** Farthest first, ready for blending. */
export function cloudsAt(view: View, parted: number, time: number): Cloud[] {
  // Keep clouds a sensible size on tall, narrow screens.
  const span = Math.max(view.tanX, view.tanY * 0.75);
  return CLOUDS.map((spec, i) => {
    const distance = spec.depth * view.start;
    const open = spec.from ? parted : 1;
    const [fromX, fromY] = spec.from ?? spec.at;
    const drift = Math.sin(time * 0.11 + i * 1.9) * 0.025;
    const bob = Math.sin(time * 0.17 + i * 2.7) * 0.012;
    return {
      x: (mix(fromX, spec.at[0], open) + drift) * distance * view.tanX,
      y: (mix(fromY, spec.at[1], open) + bob) * distance * view.tanY,
      z: view.start - distance,
      scale: spec.size * distance * span * mix(1.35, 1, open),
      shape: spec.shape,
      flip: spec.flip ? -1 : 1,
      haze: Math.min(Math.max(spec.depth - 1, 0) * 0.28, 0.45),
      inFront: spec.depth < 1,
    };
  }).sort((a, b) => a.z - b.z);
}

/** Spheres (x, y, z, radius) that make up a cloud: tall middle, low ends. */
export function createPuffs(seed: number): Float32Array {
  let state = seed * 7919 + 17;
  const random = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  const puffs = new Float32Array(PUFF_COUNT * 4);
  for (let i = 0; i < PUFF_COUNT; i++) {
    const along = (i / (PUFF_COUNT - 1)) * 2 - 1;
    const bulk = Math.sqrt(1 - along * along * 0.85);
    const radius = (0.13 + random() * 0.09) * (0.55 + bulk * 0.6);
    puffs.set(
      [
        along * 0.72 + (random() - 0.5) * 0.12,
        -0.2 + random() * 0.42 * bulk * bulk,
        (random() - 0.5) * 0.46 * bulk,
        radius,
      ],
      i * 4
    );
  }
  return puffs;
}
