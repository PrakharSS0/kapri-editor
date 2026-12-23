export type CropPresetId =
  | "free"
  | "1:1"
  | "16:9"
  | "9:16"
  | "5:4"
  | "4:5"
  | "2:3"
  | "imax"
  | "custom";

export interface CropPresetOption {
  id: Exclude<CropPresetId, "custom">;
  label: string;
  sublabel: string;
  /** Target pixel aspect ratio (width / height), or null for unconstrained Free crop */
  ratio: number | null;
}

export const CROP_PRESETS: readonly CropPresetOption[] = [
  { id: "free", label: "Free", sublabel: "Unconstrained", ratio: null },
  { id: "1:1", label: "1:1", sublabel: "Square", ratio: 1 },
  { id: "16:9", label: "16:9", sublabel: "Widescreen", ratio: 16 / 9 },
  { id: "9:16", label: "9:16", sublabel: "Vertical", ratio: 9 / 16 },
  { id: "5:4", label: "5:4", sublabel: "Classic", ratio: 5 / 4 },
  { id: "4:5", label: "4:5", sublabel: "Portrait", ratio: 4 / 5 },
  { id: "2:3", label: "2:3", sublabel: "35mm", ratio: 2 / 3 },
  { id: "imax", label: "IMAX", sublabel: "1.43:1", ratio: 1.43 },
] as const;

export type CropToolMode = "box" | "pen";

export type FreeCropMode = "inside" | "outside";

export interface NormalizedPoint {
  /** Normalized horizontal coordinate in [0.0, 1.0] across the layer's uncropped frame */
  x: number;
  /** Normalized vertical coordinate in [0.0, 1.0] across the layer's uncropped frame */
  y: number;
}

export type CropTransformKey =
  | "rotationDeg"
  | "translateX"
  | "translateY"
  | "translateZ";

export interface CropParamsData {
  /** Normalized left edge in [0.0, 1.0) */
  cropX: number;
  /** Normalized top edge in [0.0, 1.0) */
  cropY: number;
  /** Normalized crop width in (0.0, 1.0] */
  cropW: number;
  /** Normalized crop height in (0.0, 1.0] */
  cropH: number;
  /** Clockwise rotation angle in degrees around the image center [-180, 180] */
  rotationDeg: number;
  /** Horizontal planar translation as a fraction of image width [-1.0, 1.0] */
  translateX: number;
  /** Vertical planar translation as a fraction of image height [-1.0, 1.0] */
  translateY: number;
  /** Z-axis translation controlling zoom in/out [-1.0, 1.0] (0 = 1.00x, + = zoom in) */
  translateZ: number;
  /** Ordered vertices of the freeform pen polygon in normalized [0.0, 1.0] layer coordinates */
  freeCropPoints: readonly NormalizedPoint[];
  /** True once the user closes the pen shape (requires >= 3 vertices) */
  freeCropClosed: boolean;
  /** "inside" = original (keep inside polygon); "outside" = inverted (keep outside polygon) */
  freeCropMode: FreeCropMode;
  /**
   * When true ("Crop to Shape") and `freeCropMode === "inside"`, trims output dimensions
   * tightly to the closed polygon's bounding box. When false ("Mask in Place"), preserves
   * the full crop rectangle dimensions while masking alpha in place.
   */
  freeCropTrimBounds: boolean;
  /**
   * Optional post-affine normalized `[x, y, w, h]` subject trim bounds injected when
   * Cutout "Trim Bounds to Subject" is active.
   */
  subjectTrimBounds?: { x: number; y: number; w: number; h: number } | null;
}

const MIN_CROP_FRACTION = 0.01;

export const NEUTRAL_CROP_PARAMS: Readonly<CropParamsData> = Object.freeze({
  cropX: 0,
  cropY: 0,
  cropW: 1,
  cropH: 1,
  rotationDeg: 0,
  translateX: 0,
  translateY: 0,
  translateZ: 0,
  freeCropPoints: Object.freeze([]),
  freeCropClosed: false,
  freeCropMode: "inside",
  freeCropTrimBounds: true,
  subjectTrimBounds: null,
});

export function cloneCropParams(c: CropParamsData): CropParamsData {
  return {
    ...c,
    freeCropPoints: c.freeCropPoints.map((pt) => ({ x: pt.x, y: pt.y })),
    subjectTrimBounds: c.subjectTrimBounds ? { ...c.subjectTrimBounds } : null,
  };
}

export function hasActiveFreeCrop(c: CropParamsData): boolean {
  return c.freeCropClosed && c.freeCropPoints.length >= 3;
}

export function hasRectCropBox(c: CropParamsData): boolean {
  const eps = 1e-4;
  return (
    Math.abs(c.cropX) > eps ||
    Math.abs(c.cropY) > eps ||
    Math.abs(c.cropW - 1) > eps ||
    Math.abs(c.cropH - 1) > eps
  );
}

/**
 * Mirrors `CropParams::effective_crop_box` in Rust: returns the rectangular crop box,
 * intersected with the free-crop polygon's bounding box when `freeCropTrimBounds` is active
 * in `"inside"` mode.
 */
export function resolveEffectiveCropBox(
  c: CropParamsData
): Pick<CropParamsData, "cropX" | "cropY" | "cropW" | "cropH"> {
  const finiteOr = (val: number, fallback: number) =>
    Number.isFinite(val) ? val : fallback;
  const clamp = (val: number, lo: number, hi: number) =>
    Math.min(hi, Math.max(lo, val));

  let left = clamp(finiteOr(c.cropX, 0), 0, 1 - MIN_CROP_FRACTION);
  let top = clamp(finiteOr(c.cropY, 0), 0, 1 - MIN_CROP_FRACTION);
  const baseW = clamp(finiteOr(c.cropW, 1), MIN_CROP_FRACTION, 1 - left);
  const baseH = clamp(finiteOr(c.cropH, 1), MIN_CROP_FRACTION, 1 - top);
  let right = left + baseW;
  let bottom = top + baseH;

  if (
    hasActiveFreeCrop(c) &&
    c.freeCropMode !== "outside" &&
    c.freeCropTrimBounds
  ) {
    let minX = 1;
    let maxX = 0;
    let minY = 1;
    let maxY = 0;
    for (const pt of c.freeCropPoints) {
      const cx = clamp(finiteOr(pt.x, 0), 0, 1);
      const cy = clamp(finiteOr(pt.y, 0), 0, 1);
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
    left = Math.max(left, minX);
    top = Math.max(top, minY);
    right = Math.min(right, maxX);
    bottom = Math.min(bottom, maxY);
  }

  if (c.subjectTrimBounds) {
    const sx = clamp(finiteOr(c.subjectTrimBounds.x, 0), 0, 1);
    const sy = clamp(finiteOr(c.subjectTrimBounds.y, 0), 0, 1);
    const sw = clamp(finiteOr(c.subjectTrimBounds.w, 1), 0, 1 - sx);
    const sh = clamp(finiteOr(c.subjectTrimBounds.h, 1), 0, 1 - sy);
    left = Math.max(left, sx);
    top = Math.max(top, sy);
    right = Math.min(right, sx + sw);
    bottom = Math.min(bottom, sy + sh);
  }

  const effLeft = clamp(left, 0, 1 - MIN_CROP_FRACTION);
  const effTop = clamp(top, 0, 1 - MIN_CROP_FRACTION);
  const effW = clamp(right - effLeft, MIN_CROP_FRACTION, 1 - effLeft);
  const effH = clamp(bottom - effTop, MIN_CROP_FRACTION, 1 - effTop);

  return { cropX: effLeft, cropY: effTop, cropW: effW, cropH: effH };
}

export function hasActiveCropBox(c: CropParamsData): boolean {
  const eff = resolveEffectiveCropBox(c);
  const eps = 1e-4;
  return (
    Math.abs(eff.cropX) > eps ||
    Math.abs(eff.cropY) > eps ||
    Math.abs(eff.cropW - 1) > eps ||
    Math.abs(eff.cropH - 1) > eps
  );
}

export function isNeutralCropParams(c: CropParamsData): boolean {
  const eps = 1e-4;
  return (
    !hasRectCropBox(c) &&
    !hasActiveFreeCrop(c) &&
    c.freeCropPoints.length === 0 &&
    Math.abs(c.rotationDeg) < eps &&
    Math.abs(c.translateX) < eps &&
    Math.abs(c.translateY) < eps &&
    Math.abs(c.translateZ) < eps
  );
}

/**
 * Computes the maximum centered normalized crop box `[cropX, cropY, cropW, cropH]`
 * matching a target pixel aspect ratio (`pixelWidth / pixelHeight`) for an image of `(imgWidth, imgHeight)`.
 */
export function computeCenteredAspectCrop(
  pixelAspectRatio: number,
  imgWidth: number,
  imgHeight: number
): Pick<CropParamsData, "cropX" | "cropY" | "cropW" | "cropH"> {
  if (imgWidth <= 0 || imgHeight <= 0 || pixelAspectRatio <= 0) {
    return { cropX: 0, cropY: 0, cropW: 1, cropH: 1 };
  }

  // Since pixelW = cropW * imgWidth and pixelH = cropH * imgHeight:
  // (cropW * imgWidth) / (cropH * imgHeight) = pixelAspectRatio
  // => cropW / cropH = pixelAspectRatio * (imgHeight / imgWidth)
  const normRatio = pixelAspectRatio * (imgHeight / imgWidth);

  if (normRatio >= 1) {
    const cropW = 1;
    const cropH = Math.min(1, Math.max(0.02, 1 / normRatio));
    return {
      cropX: 0,
      cropY: (1 - cropH) * 0.5,
      cropW,
      cropH,
    };
  }

  const cropH = 1;
  const cropW = Math.min(1, Math.max(0.02, normRatio));
  return {
    cropX: (1 - cropW) * 0.5,
    cropY: 0,
    cropW,
    cropH,
  };
}

/**
 * Mirrors `CropParams::resolve_pixel_rect` in Rust so UI dimension readouts match WASM output.
 */
export function resolvePixelCropDimensions(
  crop: CropParamsData,
  srcWidth: number,
  srcHeight: number
): { x: number; y: number; width: number; height: number } {
  const w = Math.max(1, srcWidth);
  const h = Math.max(1, srcHeight);

  if (!hasActiveCropBox(crop)) {
    return { x: 0, y: 0, width: w, height: h };
  }

  const eff = resolveEffectiveCropBox(crop);
  const x = Math.min(w - 1, Math.max(0, Math.round(eff.cropX * w)));
  const y = Math.min(h - 1, Math.max(0, Math.round(eff.cropY * h)));
  const maxW = w - x;
  const maxH = h - y;

  const width = Math.min(maxW, Math.max(1, Math.round(eff.cropW * w)));
  const height = Math.min(maxH, Math.max(1, Math.round(eff.cropH * h)));

  return { x, y, width, height };
}

export type CustomRatioParseResult =
  | { ok: true; ratio: number; label: string }
  | { ok: false; error: string };

const TWO_PART_RATIO_RE = /^\s*([+-]?\d*(?:\.\d+)?)\s*[:/x×]\s*([+-]?\d*(?:\.\d+)?)\s*$/i;
const SINGLE_NUMBER_RATIO_RE = /^\s*([+-]?\d*(?:\.\d+)?)\s*$/;

/**
 * Parses user-entered aspect ratios such as `"1:2"`, `"21:9"`, `"2.39:1"`, `"3/2"`, or `"1.85"`.
 */
export function parseCustomAspectRatio(rawInput: string): CustomRatioParseResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a ratio like 1:2 or 21:9." };
  }

  let ratio: number;
  let label: string;

  const twoPart = TWO_PART_RATIO_RE.exec(trimmed);
  if (twoPart && twoPart[1] !== "" && twoPart[2] !== "") {
    const w = Number(twoPart[1]);
    const h = Number(twoPart[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      return { ok: false, error: "Both width and height must be positive numbers." };
    }
    ratio = w / h;
    label = `${w}:${h}`;
  } else {
    const single = SINGLE_NUMBER_RATIO_RE.exec(trimmed);
    if (!single || single[1] === "") {
      return { ok: false, error: "Use W:H format (e.g. 1:2, 21:9, or 2.39:1)." };
    }
    const r = Number(single[1]);
    if (!Number.isFinite(r) || r <= 0) {
      return { ok: false, error: "Ratio must be a positive number." };
    }
    ratio = r;
    label = `${r}:1`;
  }

  if (ratio < 0.05 || ratio > 20) {
    return { ok: false, error: "Ratio must be between 1:20 and 20:1." };
  }

  return { ok: true, ratio, label };
}
