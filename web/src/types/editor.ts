import type { BlendMode } from "./blend";
import type { CropParamsData } from "./crop";
import type { CurvesParamsData } from "./curves";
import type { CutoutParamsData, CutoutSourceBounds } from "./cutout";
import type { NormalizedRect } from "./layers";
import type { StylizeParamsData } from "./stylize";
import type { TextureParamsData } from "./texture";

export type InspectorTab =
  | "adjustments"
  | "curves"
  | "effects"
  | "crop"
  | "cutout";

export interface EditParamsData {
  /** Midtone-weighted linear brightness offset in [-0.15, 0.15] (0.0 = neutral) */
  brightness: number;
  /** Photographic stops (EV) in [-3.0, 3.0] (0.0 = neutral) */
  exposureEv: number;
  /** Uniform saturation multiplier in [0.0, 2.0] (1.0 = neutral, 0.0 = grayscale) */
  saturation: number;
  /** Selective muted-color vibrance in [-1.0, 1.0] (0.0 = neutral, protects vivid hues & skin tones) */
  vibrance: number;
  /** Shadow lift/crush in [-1.0, 1.0] (0.0 = neutral) */
  shadows: number;
  /** Highlight recovery/boost in [-1.0, 1.0] (0.0 = neutral) */
  highlights: number;
  /** Upper tonal white-point endpoint in [-1.0, 1.0] (0.0 = neutral) */
  whites: number;
  /** Lower tonal black-point endpoint in [-1.0, 1.0] (0.0 = neutral) */
  blacks: number;
  /** Film-negative sRGB channel inversion (New = 255 - Old) */
  invert: boolean;
}

export const NEUTRAL_EDIT_PARAMS: Readonly<EditParamsData> = Object.freeze({
  brightness: 0,
  exposureEv: 0,
  saturation: 1,
  vibrance: 0,
  shadows: 0,
  highlights: 0,
  whites: 0,
  blacks: 0,
  invert: false,
});

export function isNeutralParams(p: EditParamsData): boolean {
  const eps = 1e-4;
  return (
    !p.invert &&
    Math.abs(p.brightness) < eps &&
    Math.abs(p.exposureEv) < eps &&
    Math.abs(p.saturation - 1) < eps &&
    Math.abs(p.vibrance) < eps &&
    Math.abs(p.shadows) < eps &&
    Math.abs(p.highlights) < eps &&
    Math.abs(p.whites) < eps &&
    Math.abs(p.blacks) < eps
  );
}

export interface ImageMetadata {
  fileName: string;
  mimeType: string;
  fileSize: number;
  fullWidth: number;
  fullHeight: number;
  previewWidth: number;
  previewHeight: number;
}

export interface FramePayload {
  buffer: ArrayBuffer;
  width: number;
  height: number;
  renderMs: number;
}

export interface PreviewCurvesStatsPayload {
  /** Packed Uint32Array(1024): [R(256), G(256), B(256), Luma(256)] */
  histogramBuffer: ArrayBuffer;
  /** Downsampled pre-curve RGB8 probe buffer (probeWidth * probeHeight * 3) */
  probeBuffer: ArrayBuffer;
  probeWidth: number;
  probeHeight: number;
}

export type ExportFormat = "image/png" | "image/jpeg" | "image/webp";

export interface ExportOptions {
  format: ExportFormat;
  /** Lossy encoder quality in [0.1, 1.0] (used for JPEG & WebP) */
  quality: number;
  fileName: string;
}

export interface EncodeLayerStateInput {
  layerId: string;
  visible: boolean;
  isBackground: boolean;
  opacity: number;
  blendMode: BlendMode;
  centerX: number;
  centerY: number;
  scale: number;
  params: EditParamsData;
  curves: CurvesParamsData;
  texture: TextureParamsData;
  stylize: StylizeParamsData;
  crop: CropParamsData;
  cutout: CutoutParamsData;
  cutoutBounds: CutoutSourceBounds | null;
}

export interface EncodedLayerStateItem {
  layerId: string;
  stateBuffer: ArrayBuffer;
}

export interface RestoredLayerStatePayload {
  visible: boolean;
  isBackground: boolean;
  opacity: number;
  blendMode: BlendMode;
  centerX: number;
  centerY: number;
  scale: number;
  params: EditParamsData;
  curves: CurvesParamsData;
  texture: TextureParamsData;
  stylize: StylizeParamsData;
  crop: CropParamsData;
  cutout: CutoutParamsData;
  cutoutBounds: CutoutSourceBounds | null;
}

export interface CompositeExportLayerSpec {
  layerId: string;
  params: EditParamsData;
  curves: CurvesParamsData;
  texture: TextureParamsData;
  stylize: StylizeParamsData;
  crop: CropParamsData;
  cutout: CutoutParamsData;
  rect: NormalizedRect;
  opacity: number;
  blendMode: BlendMode;
}

export type WorkerRequest =
  | {
      type: "INIT_LAYER";
      requestId: number;
      layerId: string;
      clearExisting: boolean;
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
      maxPreviewDim: number;
    }
  | {
      type: "REMOVE_LAYER";
      layerId: string;
    }
  | {
      type: "CLEAR_ALL_LAYERS";
    }
  | {
      type: "RENDER_PREVIEW";
      layerId: string;
      params: EditParamsData;
      curves: CurvesParamsData;
      texture: TextureParamsData;
      stylize: StylizeParamsData;
      crop: CropParamsData;
      cutout: CutoutParamsData;
      suppressSubjectTrim: boolean;
    }
  | {
      type: "RENDER_FULL";
      requestId: number;
      layerId: string;
      params: EditParamsData;
      curves: CurvesParamsData;
      texture: TextureParamsData;
      stylize: StylizeParamsData;
      crop: CropParamsData;
      cutout: CutoutParamsData;
    }
  | {
      type: "RENDER_COMPOSITE_FULL";
      requestId: number;
      outputWidth: number;
      outputHeight: number;
      flattenWhite: boolean;
      layers: CompositeExportLayerSpec[];
    }
  | {
      type: "ENCODE_SESSION_LAYERS";
      requestId: number;
      layers: EncodeLayerStateInput[];
    }
  | {
      type: "PACK_LAYER_ASSET";
      requestId: number;
      fileName: string;
      mimeType: string;
      fullWidth: number;
      fullHeight: number;
      encodedBuffer: ArrayBuffer;
    }
  | {
      type: "UNPACK_LAYER_ASSET";
      requestId: number;
      containerBuffer: ArrayBuffer;
    }
  | {
      type: "RESTORE_LAYER_FROM_WASM";
      requestId: number;
      layerId: string;
      clearExisting: boolean;
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
      maxPreviewDim: number;
      stateBuffer: ArrayBuffer;
      suppressCropFraming: boolean;
    };

export type WorkerResponse =
  | {
      type: "IMAGE_READY";
      requestId: number;
      layerId: string;
      fullWidth: number;
      fullHeight: number;
      previewWidth: number;
      previewHeight: number;
      initialFrame: FramePayload;
      curvesStats: PreviewCurvesStatsPayload;
    }
  | {
      type: "PREVIEW_FRAME";
      layerId: string;
      frame: FramePayload;
      curvesStats: PreviewCurvesStatsPayload;
      cutoutBounds: CutoutSourceBounds | null;
    }
  | {
      type: "FULL_FRAME";
      requestId: number;
      layerId: string;
      frame: FramePayload;
    }
  | {
      type: "COMPOSITE_FULL_FRAME";
      requestId: number;
      frame: FramePayload;
    }
  | {
      type: "SESSION_LAYERS_ENCODED";
      requestId: number;
      layers: EncodedLayerStateItem[];
    }
  | {
      type: "LAYER_ASSET_PACKED";
      requestId: number;
      containerBuffer: ArrayBuffer;
    }
  | {
      type: "LAYER_ASSET_UNPACKED";
      requestId: number;
      fileName: string;
      mimeType: string;
      fullWidth: number;
      fullHeight: number;
      encodedBuffer: ArrayBuffer;
    }
  | {
      type: "LAYER_RESTORED";
      requestId: number;
      layerId: string;
      fullWidth: number;
      fullHeight: number;
      previewWidth: number;
      previewHeight: number;
      originalFrame: FramePayload;
      editedFrame: FramePayload;
      curvesStats: PreviewCurvesStatsPayload;
      decodedState: RestoredLayerStatePayload;
    }
  | {
      type: "WORKER_ERROR";
      requestId?: number;
      message: string;
    };
