import { DEFAULT_BLEND_MODE, type BlendMode } from "./blend";
import {
  isNeutralCropParams,
  resolvePixelCropDimensions,
  type CropParamsData,
  type CropPresetId,
} from "./crop";
import {
  isNeutralCurvesParams,
  type CurvesHistogramData,
  type CurvesParamsData,
  type PreCurveProbeData,
} from "./curves";
import {
  hasActiveCutout,
  isNeutralCutoutParams,
  mapSourceBoundsToPostAffine,
  type CutoutParamsData,
  type CutoutSourceBounds,
} from "./cutout";
import { isNeutralParams, type EditParamsData, type ImageMetadata } from "./editor";
import { isNeutralStylizeParams, type StylizeParamsData } from "./stylize";
import { isNeutralTextureParams, type TextureParamsData } from "./texture";

export interface RenderedPreviewImage {
  imageData: ImageData;
  width: number;
  height: number;
}

export interface LayerPlacement {
  /** Normalized horizontal center of the layer's UNCROPPED frame in document space (0.5 = centered) */
  centerX: number;
  /** Normalized vertical center of the layer's UNCROPPED frame in document space (0.5 = centered) */
  centerY: number;
  /** Uniform scale factor relative to document full-res pixels (1.0 = 1:1 full-res pixel ratio) */
  scale: number;
}

export interface NormalizedRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DocumentInfo {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fullWidth: number;
  fullHeight: number;
  previewWidth: number;
  previewHeight: number;
}

export interface LayerState {
  id: string;
  name: string;
  isBackground: boolean;
  visible: boolean;
  /** Layer alpha opacity in [0.0, 1.0] */
  opacity: number;
  /** Clip Studio Paint layer blending mode (default: "normal") */
  blendMode: BlendMode;
  metadata: ImageMetadata;
  placement: LayerPlacement;
  params: EditParamsData;
  curvesParams: CurvesParamsData;
  textureParams: TextureParamsData;
  stylizeParams: StylizeParamsData;
  cropParams: CropParamsData;
  cutoutParams: CutoutParamsData;
  cutoutBounds: CutoutSourceBounds | null;
  cropPreset: CropPresetId;
  customAspectRatio: number | null;
  customAspectLabel: string;
  originalPreview: RenderedPreviewImage;
  editedPreview: RenderedPreviewImage;
  curvesHistogram: CurvesHistogramData | null;
  preCurveProbe: PreCurveProbeData | null;
}

export const DEFAULT_BACKGROUND_PLACEMENT: Readonly<LayerPlacement> = Object.freeze({
  centerX: 0.5,
  centerY: 0.5,
  scale: 1,
});

export function isDefaultPlacement(
  placement: LayerPlacement,
  defaultPlacement: LayerPlacement
): boolean {
  const eps = 1e-4;
  return (
    Math.abs(placement.centerX - defaultPlacement.centerX) < eps &&
    Math.abs(placement.centerY - defaultPlacement.centerY) < eps &&
    Math.abs(placement.scale - defaultPlacement.scale) < eps
  );
}

/**
 * Computes a comfortable centered initial scale for a newly added overlay image
 * so it sits clearly inside the document canvas without obscuring the entire background.
 */
export function computeInitialOverlayPlacement(
  imgW: number,
  imgH: number,
  docW: number,
  docH: number
): LayerPlacement {
  if (imgW <= 0 || imgH <= 0 || docW <= 0 || docH <= 0) {
    return { centerX: 0.5, centerY: 0.5, scale: 1 };
  }

  const maxFitScale = Math.min((docW * 0.55) / imgW, (docH * 0.55) / imgH);
  const minFitScale = Math.min((docW * 0.25) / imgW, (docH * 0.25) / imgH);
  let scale = maxFitScale < 1 ? maxFitScale : 1;

  if (imgW * scale < docW * 0.18 && imgH * scale < docH * 0.18) {
    scale = Math.min(maxFitScale, minFitScale);
  }

  return {
    centerX: 0.5,
    centerY: 0.5,
    scale: Math.max(0.05, scale),
  };
}

/**
 * Normalized bounding rectangle of a layer's uncropped frame in document coordinates.
 */
export function computeLayerUncroppedRect(
  layer: Pick<LayerState, "metadata" | "placement">,
  docFullW: number,
  docFullH: number
): NormalizedRect {
  const safeDocW = Math.max(1, docFullW);
  const safeDocH = Math.max(1, docFullH);
  const width = (layer.metadata.fullWidth * layer.placement.scale) / safeDocW;
  const height = (layer.metadata.fullHeight * layer.placement.scale) / safeDocH;
  const left = layer.placement.centerX - width * 0.5;
  const top = layer.placement.centerY - height * 0.5;

  return { left, top, width, height };
}

export function buildEffectiveCropWithCutoutTrim(
  crop: CropParamsData,
  cutout: CutoutParamsData,
  cutoutBounds: CutoutSourceBounds | null,
  srcWidth: number,
  srcHeight: number
): CropParamsData {
  if (hasActiveCutout(cutout) && cutout.trimToSubject && cutoutBounds) {
    return {
      ...crop,
      subjectTrimBounds: mapSourceBoundsToPostAffine(
        cutoutBounds,
        crop,
        srcWidth,
        srcHeight
      ),
    };
  }
  if (crop.subjectTrimBounds) {
    return { ...crop, subjectTrimBounds: null };
  }
  return crop;
}

/**
 * Normalized bounding rectangle of a layer in document coordinates,
 * accounting for its active crop box (and optional Cutout subject trim) unless `useUncroppedFrame` is true.
 */
export function computeLayerVisibleRect(
  layer: Pick<
    LayerState,
    "metadata" | "placement" | "cropParams" | "cutoutParams" | "cutoutBounds"
  >,
  docFullW: number,
  docFullH: number,
  useUncroppedFrame: boolean
): NormalizedRect {
  const uncropped = computeLayerUncroppedRect(layer, docFullW, docFullH);
  if (useUncroppedFrame) {
    return uncropped;
  }

  const effectiveCrop = buildEffectiveCropWithCutoutTrim(
    layer.cropParams,
    layer.cutoutParams,
    layer.cutoutBounds,
    layer.metadata.fullWidth,
    layer.metadata.fullHeight
  );
  const pxCrop = resolvePixelCropDimensions(
    effectiveCrop,
    layer.metadata.fullWidth,
    layer.metadata.fullHeight
  );
  const srcW = Math.max(1, layer.metadata.fullWidth);
  const srcH = Math.max(1, layer.metadata.fullHeight);

  return {
    left: uncropped.left + (pxCrop.x / srcW) * uncropped.width,
    top: uncropped.top + (pxCrop.y / srcH) * uncropped.height,
    width: (pxCrop.width / srcW) * uncropped.width,
    height: (pxCrop.height / srcH) * uncropped.height,
  };
}

export function hasLayerEdits(
  layer: Pick<
    LayerState,
    | "params"
    | "curvesParams"
    | "textureParams"
    | "stylizeParams"
    | "cropParams"
    | "cutoutParams"
    | "opacity"
    | "blendMode"
  >
): boolean {
  return (
    Math.abs(layer.opacity - 1) > 1e-4 ||
    (layer.blendMode ?? DEFAULT_BLEND_MODE) !== DEFAULT_BLEND_MODE ||
    !isNeutralParams(layer.params) ||
    !isNeutralCurvesParams(layer.curvesParams) ||
    !isNeutralTextureParams(layer.textureParams) ||
    !isNeutralStylizeParams(layer.stylizeParams) ||
    !isNeutralCropParams(layer.cropParams) ||
    !isNeutralCutoutParams(layer.cutoutParams)
  );
}

export interface BackgroundMarginGuides {
  /** Background frame bounds in normalized document coords */
  frame: NormalizedRect;
  leftMarginX: number;
  centerX: number;
  rightMarginX: number;
  topMarginY: number;
  centerY: number;
  bottomMarginY: number;
}

export type HorizontalSnapTarget = "left" | "center" | "right" | null;
export type VerticalSnapTarget = "top" | "center" | "bottom" | null;

export interface MarginSnapResult {
  snappedDx: number;
  snappedDy: number;
  snappedX: HorizontalSnapTarget;
  snappedY: VerticalSnapTarget;
}

/**
 * Computes background margin guides: center lines plus left, right, top, and bottom margins
 * inset slightly away from the background border.
 */
export function computeBackgroundMargins(
  frame: NormalizedRect,
  docFullW: number,
  docFullH: number
): BackgroundMarginGuides {
  const safeDocW = Math.max(1, docFullW);
  const safeDocH = Math.max(1, docFullH);
  const bgPxW = frame.width * safeDocW;
  const bgPxH = frame.height * safeDocH;
  const insetPx = Math.min(bgPxW, bgPxH) * 0.05;
  const insetX = Math.min(frame.width * 0.4, insetPx / safeDocW);
  const insetY = Math.min(frame.height * 0.4, insetPx / safeDocH);

  return {
    frame,
    leftMarginX: frame.left + insetX,
    centerX: frame.left + frame.width * 0.5,
    rightMarginX: frame.left + frame.width - insetX,
    topMarginY: frame.top + insetY,
    centerY: frame.top + frame.height * 0.5,
    bottomMarginY: frame.top + frame.height - insetY,
  };
}

/**
 * Magnetically snaps a translated layer's left/center/right and top/center/bottom edges
 * to the background margin guides whenever within `thresholdX`/`thresholdY`.
 * Evaluated relative to drag start so continuing to drag smoothly breaks free from alignment.
 */
export function snapTranslationToMargins(
  startRect: NormalizedRect,
  rawDx: number,
  rawDy: number,
  margins: BackgroundMarginGuides,
  thresholdX: number,
  thresholdY: number
): MarginSnapResult {
  const rawLeft = startRect.left + rawDx;
  const rawMidX = startRect.left + startRect.width * 0.5 + rawDx;
  const rawRight = startRect.left + startRect.width + rawDx;

  const rawTop = startRect.top + rawDy;
  const rawMidY = startRect.top + startRect.height * 0.5 + rawDy;
  const rawBottom = startRect.top + startRect.height + rawDy;

  const xCandidates: { target: Exclude<HorizontalSnapTarget, null>; delta: number }[] = [
    { target: "left", delta: margins.leftMarginX - rawLeft },
    { target: "center", delta: margins.centerX - rawMidX },
    { target: "right", delta: margins.rightMarginX - rawRight },
  ];

  let bestX: { target: Exclude<HorizontalSnapTarget, null>; delta: number } | null = null;
  for (const cand of xCandidates) {
    if (Math.abs(cand.delta) <= thresholdX) {
      if (!bestX || Math.abs(cand.delta) < Math.abs(bestX.delta)) {
        bestX = cand;
      }
    }
  }

  const yCandidates: { target: Exclude<VerticalSnapTarget, null>; delta: number }[] = [
    { target: "top", delta: margins.topMarginY - rawTop },
    { target: "center", delta: margins.centerY - rawMidY },
    { target: "bottom", delta: margins.bottomMarginY - rawBottom },
  ];

  let bestY: { target: Exclude<VerticalSnapTarget, null>; delta: number } | null = null;
  for (const cand of yCandidates) {
    if (Math.abs(cand.delta) <= thresholdY) {
      if (!bestY || Math.abs(cand.delta) < Math.abs(bestY.delta)) {
        bestY = cand;
      }
    }
  }

  return {
    snappedDx: bestX ? rawDx + bestX.delta : rawDx,
    snappedDy: bestY ? rawDy + bestY.delta : rawDy,
    snappedX: bestX ? bestX.target : null,
    snappedY: bestY ? bestY.target : null,
  };
}
