import type { CropParamsData, NormalizedPoint } from "./crop";

export type CutoutSourceMode =
  | "none"
  | "color-auto"
  | "color-contiguous"
  | "color-global"
  | "brush";

export type CutoutViewMode = "composite" | "ruby" | "matte";

export type CutoutCanvasTool = "none" | "restore" | "erase" | "eyedropper";

export interface CutoutBrushStroke {
  mode: "restore" | "erase";
  /** Brush radius normalized to `max(srcWidth, srcHeight)` in [0.001, 0.25] */
  radiusNorm: number;
  /** Brush edge hardness in [0.0, 1.0] (1 = crisp, 0 = soft radial falloff) */
  hardness: number;
  /** Ordered stroke vertices in normalized [0.0, 1.0] source-image coordinates */
  points: readonly NormalizedPoint[];
}

export interface CutoutSourceBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CutoutParamsData {
  enabled: boolean;
  sourceMode: CutoutSourceMode;
  /** false = Keep Subject (remove background); true = Keep Background (remove subject) */
  invert: boolean;
  /** Perceptual CIELAB Delta-E tolerance in [1, 100] */
  colorTolerance: number;
  /** Perceptual CIELAB Delta-E soft ramp width in [0, 50] */
  colorSoftness: number;
  /** Sobel edge-barrier strength in [0, 1] for contiguous backdrop flood */
  edgeStop: number;
  /** Eyedropper seed X in normalized [0, 1] source coordinates */
  seedX: number;
  /** Eyedropper seed Y in normalized [0, 1] source coordinates */
  seedY: number;
  /** Sampled sRGB hex color swatch for UI feedback */
  seedColorHex: string | null;
  hasSeed: boolean;
  /** Sub-pixel matte choke (< 0) or expand (> 0) in [-1, 1] */
  edgeShift: number;
  /** Smooth edge feathering in [0, 1] */
  feather: number;
  /** Linear-RGB foreground color halo decontamination in [0, 1] */
  defringe: number;
  /** When true, trims the layer/export bounding box tightly around the non-transparent cutout */
  trimToSubject: boolean;
  /** Preview visualization mode (always forced to "composite" on full-res export) */
  viewMode: CutoutViewMode;
  /** Non-destructive Restore (+) / Erase (-) brush strokes */
  strokes: readonly CutoutBrushStroke[];
}

export const NEUTRAL_CUTOUT_PARAMS: Readonly<CutoutParamsData> = Object.freeze({
  enabled: false,
  sourceMode: "none",
  invert: false,
  colorTolerance: 24,
  colorSoftness: 8,
  edgeStop: 0.45,
  seedX: 0.05,
  seedY: 0.05,
  seedColorHex: null,
  hasSeed: false,
  edgeShift: 0,
  feather: 0.08,
  defringe: 0.65,
  trimToSubject: false,
  viewMode: "composite",
  strokes: Object.freeze([]),
});

export function cloneCutoutParams(c: CutoutParamsData): CutoutParamsData {
  return {
    ...c,
    strokes: c.strokes.map((s) => ({
      mode: s.mode,
      radiusNorm: s.radiusNorm,
      hardness: s.hardness,
      points: s.points.map((pt) => ({ x: pt.x, y: pt.y })),
    })),
  };
}

export function hasActiveCutout(c: CutoutParamsData): boolean {
  if (!c.enabled) return false;
  if (c.sourceMode === "none") return c.strokes.length > 0;
  if (c.sourceMode === "brush" && !c.invert && c.strokes.length === 0) {
    return false;
  }
  return true;
}

export function isNeutralCutoutParams(c: CutoutParamsData): boolean {
  return !hasActiveCutout(c) && c.strokes.length === 0;
}

export function cutoutSourceToCode(mode: CutoutSourceMode): number {
  switch (mode) {
    case "none":
      return 0;
    case "color-auto":
      return 2;
    case "color-contiguous":
      return 3;
    case "color-global":
      return 4;
    case "brush":
      return 5;
  }
}

export function codeToCutoutSource(code: number): CutoutSourceMode {
  switch (code) {
    case 2:
      return "color-auto";
    case 3:
      return "color-contiguous";
    case 4:
      return "color-global";
    case 5:
      return "brush";
    default:
      return "none";
  }
}

export function cutoutViewToCode(view: CutoutViewMode): number {
  switch (view) {
    case "ruby":
      return 1;
    case "matte":
      return 2;
    default:
      return 0;
  }
}

export function codeToCutoutView(code: number): CutoutViewMode {
  switch (code) {
    case 1:
      return "ruby";
    case 2:
      return "matte";
    default:
      return "composite";
  }
}

export function packBrushStrokesFlat(
  strokes: readonly CutoutBrushStroke[]
): Float32Array {
  let totalFloats = 0;
  for (const s of strokes) {
    if (s.points.length > 0) {
      totalFloats += 4 + s.points.length * 2;
    }
  }
  const out = new Float32Array(totalFloats);
  let offset = 0;
  for (const s of strokes) {
    if (s.points.length === 0) continue;
    out[offset++] = s.mode === "restore" ? 1 : 0;
    out[offset++] = s.radiusNorm;
    out[offset++] = s.hardness;
    out[offset++] = s.points.length;
    for (const pt of s.points) {
      out[offset++] = pt.x;
      out[offset++] = pt.y;
    }
  }
  return out;
}

export function unpackBrushStrokesFlat(
  packed: Float32Array
): CutoutBrushStroke[] {
  const strokes: CutoutBrushStroke[] = [];
  let idx = 0;
  while (idx + 4 <= packed.length) {
    const modeVal = packed[idx];
    const radiusNorm = Math.min(0.25, Math.max(0.001, packed[idx + 1] || 0.025));
    const hardness = Math.min(1, Math.max(0, packed[idx + 2] ?? 0.5));
    const count = Math.max(0, Math.round(packed[idx + 3] || 0));
    idx += 4;
    if (count < 1 || idx + count * 2 > packed.length) {
      break;
    }
    const points: NormalizedPoint[] = new Array(count);
    for (let i = 0; i < count; i++) {
      points[i] = {
        x: Math.min(1, Math.max(0, packed[idx + i * 2])),
        y: Math.min(1, Math.max(0, packed[idx + i * 2 + 1])),
      };
    }
    idx += count * 2;
    strokes.push({
      mode: modeVal >= 0.5 ? "restore" : "erase",
      radiusNorm,
      hardness,
      points,
    });
  }
  return strokes;
}

function buildLayerAffineCoeffs(
  crop: Pick<
    CropParamsData,
    "rotationDeg" | "translateX" | "translateY" | "translateZ"
  >,
  srcWidth: number,
  srcHeight: number
) {
  const w = Math.max(1, srcWidth);
  const h = Math.max(1, srcHeight);
  const cx = (w - 1) * 0.5;
  const cy = (h - 1) * 0.5;
  const scale = Math.pow(2, Math.min(1, Math.max(-1, crop.translateZ || 0)));
  const rad = (-(crop.rotationDeg || 0) * Math.PI) / 180;
  const rawSin = Math.sin(rad);
  const rawCos = Math.cos(rad);
  const sinA = Math.abs(rawSin) < 1e-12 ? 0 : rawSin;
  const cosA = Math.abs(rawCos) < 1e-12 ? 0 : rawCos;

  const alpha = scale * cosA;
  const beta = scale * sinA;
  const rotTx = (1 - alpha) * cx - beta * cy;
  const rotTy = beta * cx + (1 - alpha) * cy;
  const tx = rotTx + (crop.translateX || 0) * w;
  const ty = rotTy + (crop.translateY || 0) * h;

  return { w, h, scale, alpha, beta, tx, ty };
}

/**
 * Inverse-maps a pointer `(u, v) in [0, 1]^2` on the uncropped post-affine layer frame
 * back into normalized `[0, 1]^2` source-image coordinates, matching `CropParams::build_forward_affine_matrix`.
 */
export function mapPostAffineToSourcePoint(
  u: number,
  v: number,
  crop: Pick<
    CropParamsData,
    "rotationDeg" | "translateX" | "translateY" | "translateZ"
  >,
  srcWidth: number,
  srcHeight: number
): NormalizedPoint | null {
  const { w, h, alpha, beta, tx, ty } = buildLayerAffineCoeffs(
    crop,
    srcWidth,
    srcHeight
  );
  const det = alpha * alpha + beta * beta;
  if (det <= 1e-9) return null;

  const gx = u * w - tx;
  const gy = v * h - ty;
  const sx = (alpha * gx - beta * gy) / det;
  const sy = (beta * gx + alpha * gy) / det;

  const nu = sx / w;
  const nv = sy / h;
  if (nu < -0.15 || nu > 1.15 || nv < -0.15 || nv > 1.15) {
    return null;
  }
  return {
    x: Math.min(1, Math.max(0, nu)),
    y: Math.min(1, Math.max(0, nv)),
  };
}

/**
 * Forward-maps source-space `[0, 1]` subject bounds through the layer's active rotation,
 * zoom, and planar translation into post-affine normalized `[x, y, w, h]` trim bounds.
 */
export function mapSourceBoundsToPostAffine(
  bounds: CutoutSourceBounds,
  crop: Pick<
    CropParamsData,
    "rotationDeg" | "translateX" | "translateY" | "translateZ"
  >,
  srcWidth: number,
  srcHeight: number
): CutoutSourceBounds {
  const eps = 1e-5;
  if (
    Math.abs(crop.rotationDeg) < eps &&
    Math.abs(crop.translateX) < eps &&
    Math.abs(crop.translateY) < eps &&
    Math.abs(crop.translateZ) < eps
  ) {
    return bounds;
  }

  const { w, h, alpha, beta, tx, ty } = buildLayerAffineCoeffs(
    crop,
    srcWidth,
    srcHeight
  );
  const corners = [
    [bounds.x * w, bounds.y * h],
    [(bounds.x + bounds.w) * w, bounds.y * h],
    [bounds.x * w, (bounds.y + bounds.h) * h],
    [(bounds.x + bounds.w) * w, (bounds.y + bounds.h) * h],
  ];

  let minU = 1;
  let maxU = 0;
  let minV = 1;
  let maxV = 0;
  for (const [sx, sy] of corners) {
    const u = Math.min(1, Math.max(0, (alpha * sx + beta * sy + tx) / w));
    const v = Math.min(1, Math.max(0, (-beta * sx + alpha * sy + ty) / h));
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const x = Math.min(0.99, Math.max(0, minU));
  const y = Math.min(0.99, Math.max(0, minV));
  const bw = Math.min(1 - x, Math.max(0.01, maxU - x));
  const bh = Math.min(1 - y, Math.max(0.01, maxV - y));
  return { x, y, w: bw, h: bh };
}
