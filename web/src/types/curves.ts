export type CurveChannel = "rgb" | "r" | "g" | "b";

export interface CurvePoint {
  /** Input tone level in [0.0, 1.0] (0 = pure black, 1 = pure white) */
  x: number;
  /** Output tone level in [0.0, 1.0] (0 = pure black, 1 = pure white) */
  y: number;
}

export interface CurvesParamsData {
  rgb: CurvePoint[];
  r: CurvePoint[];
  g: CurvePoint[];
  b: CurvePoint[];
}

export interface CurvesHistogramData {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
}

export interface PreCurveProbeData {
  rgb: Uint8Array;
  width: number;
  height: number;
}

export interface SampledPreCurveTone {
  /** Normalized layer coordinates in [0.0, 1.0] */
  u: number;
  v: number;
  /** 8-bit pre-curve sRGB values in [0..255] */
  r8: number;
  g8: number;
  b8: number;
  luma8: number;
}

export type CurvePresetId = "linear" | "s-curve" | "soft" | "matte";

export interface CurvePresetConfig {
  id: CurvePresetId;
  label: string;
  hint: string;
  points: readonly CurvePoint[];
}

export const MAX_CURVE_POINTS = 16;
export const MIN_POINT_DX = 1 / 512;
const NEUTRAL_EPS = 1e-4;
const SECANT_EPS = 1e-12;

export const NEUTRAL_CHANNEL_POINTS: readonly CurvePoint[] = Object.freeze([
  Object.freeze({ x: 0, y: 0 }),
  Object.freeze({ x: 1, y: 1 }),
]);

export const NEUTRAL_CURVES_PARAMS: Readonly<CurvesParamsData> = Object.freeze({
  rgb: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  r: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  g: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
  b: [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
});

export const CURVE_PRESETS: readonly CurvePresetConfig[] = Object.freeze([
  {
    id: "linear",
    label: "Linear",
    hint: "Reset composite curve to 45° diagonal",
    points: [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ],
  },
  {
    id: "s-curve",
    label: "S-Curve",
    hint: "Deepen shadows and lift highlights for crisp contrast",
    points: [
      { x: 0, y: 0 },
      { x: 0.25, y: 0.17 },
      { x: 0.75, y: 0.83 },
      { x: 1, y: 1 },
    ],
  },
  {
    id: "soft",
    label: "Soft",
    hint: "Inverted S-curve that lifts shadows and softens highlights",
    points: [
      { x: 0, y: 0 },
      { x: 0.25, y: 0.32 },
      { x: 0.75, y: 0.68 },
      { x: 1, y: 1 },
    ],
  },
  {
    id: "matte",
    label: "Matte",
    hint: "Lifted faded black floor with a soft rolled-off white point",
    points: [
      { x: 0, y: 0.08 },
      { x: 0.25, y: 0.22 },
      { x: 0.75, y: 0.8 },
      { x: 1, y: 0.93 },
    ],
  },
]);

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

export function cloneCurvePoints(pts: readonly CurvePoint[]): CurvePoint[] {
  return pts.map((p) => ({ x: p.x, y: p.y }));
}

export function cloneCurvesParams(curves: CurvesParamsData): CurvesParamsData {
  return {
    rgb: cloneCurvePoints(curves.rgb),
    r: cloneCurvePoints(curves.r),
    g: cloneCurvePoints(curves.g),
    b: cloneCurvePoints(curves.b),
  };
}

export function sanitizeCurvePoints(raw: readonly CurvePoint[]): CurvePoint[] {
  const valid: CurvePoint[] = [];
  for (const pt of raw) {
    if (valid.length >= MAX_CURVE_POINTS) break;
    if (Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      valid.push({ x: clamp01(pt.x), y: clamp01(pt.y) });
    }
  }

  if (valid.length === 0) {
    return cloneCurvePoints(NEUTRAL_CHANNEL_POINTS);
  }

  valid.sort((a, b) => a.x - b.x);

  const dedup: CurvePoint[] = [];
  for (const pt of valid) {
    const last = dedup[dedup.length - 1];
    if (last && Math.abs(pt.x - last.x) < MIN_POINT_DX) {
      last.y = pt.y;
      continue;
    }
    dedup.push(pt);
  }

  if (dedup.length === 1) {
    const y = dedup[0].y;
    return [
      { x: 0, y },
      { x: 1, y },
    ];
  }

  return dedup;
}

export function isNeutralChannelCurve(pts: readonly CurvePoint[]): boolean {
  return (
    pts.length === 2 &&
    Math.abs(pts[0].x) <= NEUTRAL_EPS &&
    Math.abs(pts[0].y) <= NEUTRAL_EPS &&
    Math.abs(pts[1].x - 1) <= NEUTRAL_EPS &&
    Math.abs(pts[1].y - 1) <= NEUTRAL_EPS
  );
}

export function isNeutralCurvesParams(curves: CurvesParamsData): boolean {
  return (
    isNeutralChannelCurve(curves.rgb) &&
    isNeutralChannelCurve(curves.r) &&
    isNeutralChannelCurve(curves.g) &&
    isNeutralChannelCurve(curves.b)
  );
}

export function flattenCurvePoints(pts: readonly CurvePoint[]): Float32Array {
  const flat = new Float32Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) {
    flat[i * 2] = pts[i].x;
    flat[i * 2 + 1] = pts[i].y;
  }
  return flat;
}

export function unflattenCurvePoints(flat: Float32Array): CurvePoint[] {
  const count = Math.floor(flat.length / 2);
  const raw: CurvePoint[] = new Array(count);
  for (let i = 0; i < count; i++) {
    raw[i] = { x: flat[i * 2], y: flat[i * 2 + 1] };
  }
  return sanitizeCurvePoints(raw);
}

/**
 * Compute Fritsch–Carlson monotone cubic Hermite tangents matching `crates/kapri-wasm/src/effects/curves.rs`.
 */
export function computeMonotoneTangents(pts: readonly CurvePoint[]): number[] {
  const n = pts.length;
  const m = new Array<number>(n).fill(0);
  if (n < 2) return m;

  const h = new Array<number>(n - 1);
  const delta = new Array<number>(n - 1);
  for (let k = 0; k < n - 1; k++) {
    const dx = Math.max(MIN_POINT_DX, pts[k + 1].x - pts[k].x);
    h[k] = dx;
    delta[k] = (pts[k + 1].y - pts[k].y) / dx;
  }

  if (n === 2) {
    m[0] = delta[0];
    m[1] = delta[0];
    return m;
  }

  for (let k = 1; k < n - 1; k++) {
    const d0 = delta[k - 1];
    const d1 = delta[k];
    if (d0 * d1 <= 0 || Math.abs(d0) <= SECANT_EPS || Math.abs(d1) <= SECANT_EPS) {
      m[k] = 0;
    } else {
      const w1 = 2 * h[k] + h[k - 1];
      const w2 = h[k] + 2 * h[k - 1];
      m[k] = (w1 + w2) / (w1 / d0 + w2 / d1);
    }
  }

  let m0 = ((2 * h[0] + h[1]) * delta[0] - h[0] * delta[1]) / (h[0] + h[1]);
  if (m0 * delta[0] <= 0) {
    m0 = 0;
  } else if (delta[0] * delta[1] < 0 && Math.abs(m0) > 3 * Math.abs(delta[0])) {
    m0 = 3 * delta[0];
  }
  m[0] = m0;

  const last = n - 1;
  const hLast = h[last - 1];
  const hPrev = h[last - 2];
  const dLast = delta[last - 1];
  const dPrev = delta[last - 2];
  let mn = ((2 * hLast + hPrev) * dLast - hLast * dPrev) / (hLast + hPrev);
  if (mn * dLast <= 0) {
    mn = 0;
  } else if (dLast * dPrev < 0 && Math.abs(mn) > 3 * Math.abs(dLast)) {
    mn = 3 * dLast;
  }
  m[last] = mn;

  for (let k = 0; k < n - 1; k++) {
    const dk = delta[k];
    if (Math.abs(dk) <= SECANT_EPS) {
      m[k] = 0;
      m[k + 1] = 0;
    } else {
      const alpha = m[k] / dk;
      const beta = m[k + 1] / dk;
      const normSq = alpha * alpha + beta * beta;
      if (normSq > 9) {
        const tau = 3 / Math.sqrt(normSq);
        m[k] = tau * alpha * dk;
        m[k + 1] = tau * beta * dk;
      }
    }
  }

  return m;
}

/**
 * Evaluate a sanitized curve at `x` in `[0.0, 1.0]`.
 */
export function evaluateCurveAt(
  pts: readonly CurvePoint[],
  x: number,
  precomputedTangents?: readonly number[]
): number {
  const n = pts.length;
  if (n === 0) return clamp01(x);
  if (n === 1 || x <= pts[0].x) return clamp01(pts[0].y);
  if (x >= pts[n - 1].x) return clamp01(pts[n - 1].y);

  const tangents = precomputedTangents ?? computeMonotoneTangents(pts);
  let k = 0;
  while (k + 1 < n - 1 && x > pts[k + 1].x) {
    k++;
  }

  const x0 = pts[k].x;
  const h = Math.max(MIN_POINT_DX, pts[k + 1].x - x0);
  const t = clamp01((x - x0) / h);
  const t2 = t * t;
  const t3 = t2 * t;

  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const y =
    h00 * pts[k].y +
    h10 * h * tangents[k] +
    h01 * pts[k + 1].y +
    h11 * h * tangents[k + 1];
  return clamp01(y);
}

/**
 * Build an SVG path string in `[0..boxSize]` viewBox space (`y = 0` at top = white `1.0`).
 */
export function buildCurveSvgPath(
  pts: readonly CurvePoint[],
  boxSize = 256,
  samples = 128
): string {
  const clean = pts.length >= 2 ? pts : NEUTRAL_CHANNEL_POINTS;
  const tangents = computeMonotoneTangents(clean);
  const parts: string[] = new Array(samples + 1);
  for (let i = 0; i <= samples; i++) {
    const x = i / samples;
    const y = evaluateCurveAt(clean, x, tangents);
    const sx = (x * boxSize).toFixed(2);
    const sy = ((1 - y) * boxSize).toFixed(2);
    parts[i] = `${i === 0 ? "M" : "L"}${sx},${sy}`;
  }
  return parts.join(" ");
}

export function detectMatchingMasterPreset(
  rgbPts: readonly CurvePoint[]
): CurvePresetId | null {
  const tol = 0.008;
  for (const preset of CURVE_PRESETS) {
    if (rgbPts.length !== preset.points.length) continue;
    let matches = true;
    for (let i = 0; i < rgbPts.length; i++) {
      if (
        Math.abs(rgbPts[i].x - preset.points[i].x) > tol ||
        Math.abs(rgbPts[i].y - preset.points[i].y) > tol
      ) {
        matches = false;
        break;
      }
    }
    if (matches) return preset.id;
  }
  return null;
}

export function unpackPackedHistogram(packed: Uint32Array): CurvesHistogramData | null {
  if (packed.length < 1024) return null;
  return {
    r: packed.slice(0, 256),
    g: packed.slice(256, 512),
    b: packed.slice(512, 768),
    luma: packed.slice(768, 1024),
  };
}

export function samplePreCurveProbe(
  probe: PreCurveProbeData | null,
  u: number,
  v: number
): SampledPreCurveTone | null {
  if (!probe || probe.width <= 0 || probe.height <= 0 || probe.rgb.length < 3) {
    return null;
  }
  const cu = clamp01(u);
  const cv = clamp01(v);
  const px = Math.min(probe.width - 1, Math.floor(cu * probe.width));
  const py = Math.min(probe.height - 1, Math.floor(cv * probe.height));
  const idx = (py * probe.width + px) * 3;
  if (idx + 2 >= probe.rgb.length) return null;

  const r8 = probe.rgb[idx];
  const g8 = probe.rgb[idx + 1];
  const b8 = probe.rgb[idx + 2];
  const luma8 = Math.min(255, (r8 * 54 + g8 * 183 + b8 * 19 + 128) >> 8);
  return { u: cu, v: cv, r8, g8, b8, luma8 };
}

export function getToneForChannel(
  tone: SampledPreCurveTone,
  channel: CurveChannel
): number {
  switch (channel) {
    case "r":
      return tone.r8 / 255;
    case "g":
      return tone.g8 / 255;
    case "b":
      return tone.b8 / 255;
    case "rgb":
    default:
      return tone.luma8 / 255;
  }
}

/**
 * Select an existing nearby control point within `mergeRadius` or insert a new point at `targetX`,
 * returning the updated sorted array and the active point's index for live dragging.
 */
export function upsertCurvePointAtX(
  currentPts: readonly CurvePoint[],
  targetX: number,
  targetY: number,
  mergeRadius = 0.025
): { points: CurvePoint[]; index: number } {
  const clean = sanitizeCurvePoints(currentPts);
  const x = clamp01(targetX);
  const y = clamp01(targetY);

  let nearestIdx = -1;
  let nearestDist = Infinity;
  for (let i = 0; i < clean.length; i++) {
    const dist = Math.abs(clean[i].x - x);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestIdx = i;
    }
  }

  if (nearestIdx !== -1 && (nearestDist <= mergeRadius || clean.length >= MAX_CURVE_POINTS)) {
    const next = cloneCurvePoints(clean);
    // Keep endpoints pinned in X when grabbing near 0 or 1 via eyedropper so black/white range isn't accidentally narrowed
    const minX =
      nearestIdx === 0
        ? 0
        : Math.min(1, clean[nearestIdx - 1].x + MIN_POINT_DX * 2);
    const maxX =
      nearestIdx === clean.length - 1
        ? 1
        : Math.max(0, clean[nearestIdx + 1].x - MIN_POINT_DX * 2);
    if (nearestIdx > 0 && nearestIdx < clean.length - 1) {
      next[nearestIdx].x = Math.min(maxX, Math.max(minX, x));
    }
    next[nearestIdx].y = y;
    return { points: next, index: nearestIdx };
  }

  // Insert a new interior point while respecting MIN_POINT_DX spacing
  let insertIdx = clean.findIndex((pt) => pt.x > x);
  if (insertIdx === -1) insertIdx = clean.length;

  const leftBound = insertIdx > 0 ? clean[insertIdx - 1].x + MIN_POINT_DX * 2 : 0;
  const rightBound =
    insertIdx < clean.length ? clean[insertIdx].x - MIN_POINT_DX * 2 : 1;
  const safeX = Math.min(rightBound, Math.max(leftBound, x));

  const next = cloneCurvePoints(clean);
  next.splice(insertIdx, 0, { x: safeX, y });
  return { points: next, index: insertIdx };
}
