import type { CropParamsData } from "./crop";
import type { TextureParamsData } from "./texture";

export type InspectorTab = "adjustments" | "crop";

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

export type ExportFormat = "image/png" | "image/jpeg" | "image/webp";

export interface ExportOptions {
  format: ExportFormat;
  /** Lossy encoder quality in [0.1, 1.0] (used for JPEG & WebP) */
  quality: number;
  fileName: string;
}

export type WorkerRequest =
  | {
      type: "INIT_IMAGE";
      requestId: number;
      rgbaBuffer: ArrayBuffer;
      width: number;
      height: number;
      maxPreviewDim: number;
    }
  | {
      type: "RENDER_PREVIEW";
      params: EditParamsData;
      texture: TextureParamsData;
      crop: CropParamsData;
    }
  | {
      type: "RENDER_FULL";
      requestId: number;
      params: EditParamsData;
      texture: TextureParamsData;
      crop: CropParamsData;
    };

export type WorkerResponse =
  | {
      type: "IMAGE_READY";
      requestId: number;
      fullWidth: number;
      fullHeight: number;
      previewWidth: number;
      previewHeight: number;
      initialFrame: FramePayload;
    }
  | {
      type: "PREVIEW_FRAME";
      frame: FramePayload;
    }
  | {
      type: "FULL_FRAME";
      requestId: number;
      frame: FramePayload;
    }
  | {
      type: "WORKER_ERROR";
      requestId?: number;
      message: string;
    };
