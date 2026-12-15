/// <reference lib="webworker" />

import init, {
  CropParams,
  CurvesParams,
  EditParams,
  LayerCompositor,
  PhotoEditorEngine,
  StylizeParams,
  TextureParams,
  decode_layer_state,
  encode_layer_state,
  pack_image_asset,
  unpack_image_asset,
  type InitOutput,
} from "../wasm/pkg/kapri_wasm.js";
import wasmUrl from "../wasm/pkg/kapri_wasm_bg.wasm?url";
import { blendModeToCode, codeToBlendMode } from "../types/blend";
import type { CropParamsData, NormalizedPoint } from "../types/crop";
import {
  flattenCurvePoints,
  unflattenCurvePoints,
  type CurvesParamsData,
} from "../types/curves";
import {
  codeToColorSelection,
  codeToDitherMode,
  codeToHalftoneMode,
  colorSelectionToCode,
  ditherModeToCode,
  halftoneModeToCode,
  type StylizeParamsData,
} from "../types/stylize";
import type { TextureParamsData } from "../types/texture";
import type {
  EditParamsData,
  EncodedLayerStateItem,
  FramePayload,
  PreviewCurvesStatsPayload,
  RestoredLayerStatePayload,
  WorkerRequest,
  WorkerResponse,
} from "../types/editor";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

let wasmInstance: InitOutput | null = null;
let wasmInitPromise: Promise<InitOutput> | null = null;
let workerCompositor: LayerCompositor | null = null;
const engines = new Map<string, PhotoEditorEngine>();

function getWorkerCompositor(): LayerCompositor {
  if (!workerCompositor) {
    workerCompositor = new LayerCompositor();
  }
  return workerCompositor;
}

function ensureWasmInitialized(): Promise<InitOutput> {
  if (wasmInstance) {
    return Promise.resolve(wasmInstance);
  }
  if (!wasmInitPromise) {
    wasmInitPromise = init({ module_or_path: wasmUrl }).then((output) => {
      wasmInstance = output;
      return output;
    });
  }
  return wasmInitPromise;
}

function buildWasmEditParams(params: EditParamsData): EditParams {
  return new EditParams(
    params.brightness,
    params.exposureEv,
    params.saturation,
    params.vibrance,
    params.shadows,
    params.highlights,
    params.whites,
    params.blacks,
    params.invert
  );
}

function buildWasmCurvesParams(curves: CurvesParamsData): CurvesParams {
  return new CurvesParams(
    flattenCurvePoints(curves.rgb),
    flattenCurvePoints(curves.r),
    flattenCurvePoints(curves.g),
    flattenCurvePoints(curves.b)
  );
}

function buildWasmTextureParams(texture: TextureParamsData): TextureParams {
  return new TextureParams(
    texture.sharpness,
    texture.sharpenRadius,
    texture.sharpenDetail,
    texture.sharpenMasking,
    texture.clarity,
    texture.vignetteAmount,
    texture.vignetteMidpoint,
    texture.vignetteFeather,
    texture.vignetteRoundness
  );
}

function buildWasmStylizeParams(stylize: StylizeParamsData): StylizeParams {
  return new StylizeParams(
    ditherModeToCode(stylize.ditherMode),
    colorSelectionToCode(stylize.colorSelection),
    stylize.ditherMonochrome,
    stylize.numColors,
    stylize.ditherSpread,
    stylize.pixelScale,
    halftoneModeToCode(stylize.halftoneMode),
    stylize.halftoneCellSize,
    stylize.halftoneAngle
  );
}

function buildWasmCropParams(crop: CropParamsData): CropParams {
  const wasmCrop = new CropParams(
    crop.cropX,
    crop.cropY,
    crop.cropW,
    crop.cropH,
    crop.rotationDeg,
    crop.translateX,
    crop.translateY,
    crop.translateZ
  );
  if (crop.freeCropClosed && crop.freeCropPoints.length >= 3) {
    const flat = new Float32Array(crop.freeCropPoints.length * 2);
    for (let i = 0; i < crop.freeCropPoints.length; i++) {
      flat[i * 2] = crop.freeCropPoints[i].x;
      flat[i * 2 + 1] = crop.freeCropPoints[i].y;
    }
    wasmCrop.set_free_crop_polygon(
      flat,
      crop.freeCropMode === "outside",
      crop.freeCropTrimBounds
    );
  }
  return wasmCrop;
}

function copyFrameFromWasmMemory(
  memory: WebAssembly.Memory,
  ptr: number,
  byteLen: number,
  width: number,
  height: number,
  renderMs: number
): FramePayload {
  // Always construct view immediately after WASM execution in case memory.grow() detached old buffers
  const liveView = new Uint8ClampedArray(memory.buffer, ptr, byteLen);
  const transferableCopy = new Uint8ClampedArray(liveView);
  return {
    buffer: transferableCopy.buffer,
    width,
    height,
    renderMs,
  };
}

function copyCurvesStatsFromWasmMemory(
  memory: WebAssembly.Memory,
  eng: PhotoEditorEngine
): PreviewCurvesStatsPayload {
  const histPtr = eng.preview_histogram_ptr();
  const histLen = eng.preview_histogram_len();
  const histCopy =
    histPtr !== 0 && histLen > 0
      ? new Uint32Array(new Uint32Array(memory.buffer, histPtr, histLen))
      : new Uint32Array(1024);

  const probePtr = eng.preview_probe_rgb_ptr();
  const probeLen = eng.preview_probe_rgb_len();
  const probeCopy =
    probePtr !== 0 && probeLen > 0
      ? new Uint8Array(new Uint8Array(memory.buffer, probePtr, probeLen))
      : new Uint8Array(0);

  return {
    histogramBuffer: histCopy.buffer,
    probeBuffer: probeCopy.buffer,
    probeWidth: eng.preview_probe_width(),
    probeHeight: eng.preview_probe_height(),
  };
}

function toOwnedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  return bytes.slice().buffer;
}

function flattenPolygonPoints(points: readonly NormalizedPoint[]): Float32Array {
  const flat = new Float32Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    flat[i * 2] = points[i].x;
    flat[i * 2 + 1] = points[i].y;
  }
  return flat;
}

function unflattenPolygonPoints(flat: Float32Array): NormalizedPoint[] {
  const count = Math.floor(flat.length / 2);
  const pts: NormalizedPoint[] = new Array(count);
  for (let i = 0; i < count; i++) {
    pts[i] = { x: flat[i * 2], y: flat[i * 2 + 1] };
  }
  return pts;
}

function postWorkerMessage(msg: WorkerResponse, transfer: Transferable[] = []): void {
  workerScope.postMessage(msg, transfer);
}

async function handleRequest(msg: WorkerRequest): Promise<void> {
  try {
    const wasm = await ensureWasmInitialized();

    switch (msg.type) {
      case "INIT_LAYER": {
        const t0 = performance.now();

        if (msg.clearExisting) {
          for (const eng of engines.values()) {
            eng.free();
          }
          engines.clear();
        } else {
          const existing = engines.get(msg.layerId);
          if (existing) {
            existing.free();
            engines.delete(msg.layerId);
          }
        }

        const rgbaBytes = new Uint8Array(msg.rgbaBuffer);
        const eng = new PhotoEditorEngine(
          rgbaBytes,
          msg.width,
          msg.height,
          msg.maxPreviewDim
        );
        engines.set(msg.layerId, eng);

        const elapsed = performance.now() - t0;
        const initialFrame = copyFrameFromWasmMemory(
          wasm.memory,
          eng.preview_rgba_ptr(),
          eng.preview_rgba_len(),
          eng.preview_out_width(),
          eng.preview_out_height(),
          elapsed
        );
        const curvesStats = copyCurvesStatsFromWasmMemory(wasm.memory, eng);

        postWorkerMessage(
          {
            type: "IMAGE_READY",
            requestId: msg.requestId,
            layerId: msg.layerId,
            fullWidth: eng.full_width(),
            fullHeight: eng.full_height(),
            previewWidth: eng.preview_width(),
            previewHeight: eng.preview_height(),
            initialFrame,
            curvesStats,
          },
          [
            initialFrame.buffer,
            curvesStats.histogramBuffer,
            curvesStats.probeBuffer,
          ]
        );
        return;
      }

      case "REMOVE_LAYER": {
        const existing = engines.get(msg.layerId);
        if (existing) {
          existing.free();
          engines.delete(msg.layerId);
        }
        return;
      }

      case "CLEAR_ALL_LAYERS": {
        for (const eng of engines.values()) {
          eng.free();
        }
        engines.clear();
        return;
      }

      case "ENCODE_SESSION_LAYERS": {
        const encodedLayers: EncodedLayerStateItem[] = [];
        const transferList: Transferable[] = [];

        for (const layer of msg.layers) {
          const wasmEdit = buildWasmEditParams(layer.params);
          const wasmCurves = buildWasmCurvesParams(layer.curves);
          const wasmTexture = buildWasmTextureParams(layer.texture);
          const wasmStylize = buildWasmStylizeParams(layer.stylize);
          const wasmCrop = buildWasmCropParams(layer.crop);
          const rawPoly = flattenPolygonPoints(layer.crop.freeCropPoints);
          let encodedBytes: Uint8Array;
          try {
            encodedBytes = encode_layer_state(
              layer.visible,
              layer.isBackground,
              layer.opacity,
              blendModeToCode(layer.blendMode),
              layer.centerX,
              layer.centerY,
              layer.scale,
              wasmEdit,
              wasmCurves,
              wasmTexture,
              wasmStylize,
              wasmCrop,
              rawPoly,
              layer.crop.freeCropClosed,
              layer.crop.freeCropMode === "outside",
              layer.crop.freeCropTrimBounds
            );
          } finally {
            wasmEdit.free();
            wasmCurves.free();
            wasmTexture.free();
            wasmStylize.free();
            wasmCrop.free();
          }

          const stateBuffer = toOwnedArrayBuffer(encodedBytes);
          encodedLayers.push({ layerId: layer.layerId, stateBuffer });
          transferList.push(stateBuffer);
        }

        postWorkerMessage(
          {
            type: "SESSION_LAYERS_ENCODED",
            requestId: msg.requestId,
            layers: encodedLayers,
          },
          transferList
        );
        return;
      }

      case "PACK_LAYER_ASSET": {
        const packed = pack_image_asset(
          msg.fileName,
          msg.mimeType,
          msg.fullWidth,
          msg.fullHeight,
          new Uint8Array(msg.encodedBuffer)
        );
        const containerBuffer = toOwnedArrayBuffer(packed);
        postWorkerMessage(
          {
            type: "LAYER_ASSET_PACKED",
            requestId: msg.requestId,
            containerBuffer,
          },
          [containerBuffer]
        );
        return;
      }

      case "UNPACK_LAYER_ASSET": {
        const unpacked = unpack_image_asset(new Uint8Array(msg.containerBuffer));
        let fileName: string;
        let mimeType: string;
        let fullWidth: number;
        let fullHeight: number;
        let encodedBuffer: ArrayBuffer;
        try {
          fileName = unpacked.file_name();
          mimeType = unpacked.mime_type();
          fullWidth = unpacked.full_width();
          fullHeight = unpacked.full_height();
          encodedBuffer = toOwnedArrayBuffer(unpacked.take_image_bytes());
        } finally {
          unpacked.free();
        }

        postWorkerMessage(
          {
            type: "LAYER_ASSET_UNPACKED",
            requestId: msg.requestId,
            fileName,
            mimeType,
            fullWidth,
            fullHeight,
            encodedBuffer,
          },
          [encodedBuffer]
        );
        return;
      }

      case "RESTORE_LAYER_FROM_WASM": {
        const t0 = performance.now();
        // Validate and decode KPRI binary state in WASM before mutating loaded engines
        const decoded = decode_layer_state(new Uint8Array(msg.stateBuffer));
        try {
          const wasmEdit = decoded.edit_params();
          const wasmCurves = decoded.curves_params();
          const wasmTexture = decoded.texture_params();
          const wasmStylize = decoded.stylize_params();
          const wasmCrop = decoded.crop_params();

          try {
            const polyFlat = decoded.polygon_points_flat();
            const freeCropPoints = unflattenPolygonPoints(polyFlat);
            const freeCropClosed = decoded.free_crop_closed();
            const freeCropInvert = decoded.free_crop_invert();
            const freeCropTrimBounds = decoded.free_crop_trim_bounds();

            const decodedState: RestoredLayerStatePayload = {
              visible: decoded.visible(),
              isBackground: decoded.is_background(),
              opacity: decoded.opacity(),
              blendMode: codeToBlendMode(decoded.blend_mode()),
              centerX: decoded.center_x(),
              centerY: decoded.center_y(),
              scale: decoded.scale(),
              params: {
                brightness: wasmEdit.brightness,
                exposureEv: wasmEdit.exposure_ev,
                saturation: wasmEdit.saturation,
                vibrance: wasmEdit.vibrance,
                shadows: wasmEdit.shadows,
                highlights: wasmEdit.highlights,
                whites: wasmEdit.whites,
                blacks: wasmEdit.blacks,
                invert: wasmEdit.invert,
              },
              curves: {
                rgb: unflattenCurvePoints(wasmCurves.master_points_flat()),
                r: unflattenCurvePoints(wasmCurves.red_points_flat()),
                g: unflattenCurvePoints(wasmCurves.green_points_flat()),
                b: unflattenCurvePoints(wasmCurves.blue_points_flat()),
              },
              texture: {
                sharpness: wasmTexture.sharpness,
                sharpenRadius: wasmTexture.sharpen_radius,
                sharpenDetail: wasmTexture.sharpen_detail,
                sharpenMasking: wasmTexture.sharpen_masking,
                clarity: wasmTexture.clarity,
                vignetteAmount: wasmTexture.vignette_amount,
                vignetteMidpoint: wasmTexture.vignette_midpoint,
                vignetteFeather: wasmTexture.vignette_feather,
                vignetteRoundness: wasmTexture.vignette_roundness,
              },
              stylize: {
                ditherMode: codeToDitherMode(wasmStylize.dither_mode),
                colorSelection: codeToColorSelection(wasmStylize.color_selection),
                ditherMonochrome: wasmStylize.dither_monochrome,
                numColors: wasmStylize.num_colors,
                ditherSpread: wasmStylize.dither_spread,
                pixelScale: wasmStylize.pixel_scale,
                halftoneMode: codeToHalftoneMode(wasmStylize.halftone_mode),
                halftoneCellSize: wasmStylize.halftone_cell_size,
                halftoneAngle: wasmStylize.halftone_angle,
              },
              crop: {
                cropX: wasmCrop.crop_x,
                cropY: wasmCrop.crop_y,
                cropW: wasmCrop.crop_w,
                cropH: wasmCrop.crop_h,
                rotationDeg: wasmCrop.rotation_deg,
                translateX: wasmCrop.translate_x,
                translateY: wasmCrop.translate_y,
                translateZ: wasmCrop.translate_z,
                freeCropPoints,
                freeCropClosed,
                freeCropMode: freeCropInvert ? "outside" : "inside",
                freeCropTrimBounds,
              },
            };

            if (msg.clearExisting) {
              for (const eng of engines.values()) {
                eng.free();
              }
              engines.clear();
            } else {
              const existing = engines.get(msg.layerId);
              if (existing) {
                existing.free();
                engines.delete(msg.layerId);
              }
            }

            const eng = new PhotoEditorEngine(
              new Uint8Array(msg.rgbaBuffer),
              msg.width,
              msg.height,
              msg.maxPreviewDim
            );
            engines.set(msg.layerId, eng);

            const initElapsed = performance.now() - t0;
            const originalFrame = copyFrameFromWasmMemory(
              wasm.memory,
              eng.preview_rgba_ptr(),
              eng.preview_rgba_len(),
              eng.preview_width(),
              eng.preview_height(),
              initElapsed
            );

            let suppressedCrop: CropParams | null = null;
            let editedFrame: FramePayload;
            try {
              let effectiveCrop = wasmCrop;
              if (msg.suppressCropFraming) {
                suppressedCrop = new CropParams(
                  0,
                  0,
                  1,
                  1,
                  wasmCrop.rotation_deg,
                  wasmCrop.translate_x,
                  wasmCrop.translate_y,
                  wasmCrop.translate_z
                );
                if (freeCropClosed && freeCropPoints.length >= 3) {
                  suppressedCrop.set_free_crop_polygon(polyFlat, freeCropInvert, false);
                }
                effectiveCrop = suppressedCrop;
              }

              const needsRender =
                !wasmEdit.is_neutral() ||
                !wasmCurves.is_neutral() ||
                !wasmTexture.is_neutral() ||
                !wasmStylize.is_neutral() ||
                !effectiveCrop.is_neutral();

              if (needsRender) {
                const renderStart = performance.now();
                eng.render_preview(
                  wasmEdit,
                  wasmCurves,
                  wasmTexture,
                  wasmStylize,
                  effectiveCrop
                );
                const renderElapsed = performance.now() - renderStart;
                editedFrame = copyFrameFromWasmMemory(
                  wasm.memory,
                  eng.preview_rgba_ptr(),
                  eng.preview_rgba_len(),
                  eng.preview_out_width(),
                  eng.preview_out_height(),
                  renderElapsed
                );
              } else {
                editedFrame = {
                  buffer: originalFrame.buffer.slice(0),
                  width: originalFrame.width,
                  height: originalFrame.height,
                  renderMs: initElapsed,
                };
              }
            } finally {
              suppressedCrop?.free();
            }

            const curvesStats = copyCurvesStatsFromWasmMemory(wasm.memory, eng);

            postWorkerMessage(
              {
                type: "LAYER_RESTORED",
                requestId: msg.requestId,
                layerId: msg.layerId,
                fullWidth: eng.full_width(),
                fullHeight: eng.full_height(),
                previewWidth: eng.preview_width(),
                previewHeight: eng.preview_height(),
                originalFrame,
                editedFrame,
                curvesStats,
                decodedState,
              },
              [
                originalFrame.buffer,
                editedFrame.buffer,
                curvesStats.histogramBuffer,
                curvesStats.probeBuffer,
              ]
            );
          } finally {
            wasmEdit.free();
            wasmCurves.free();
            wasmTexture.free();
            wasmStylize.free();
            wasmCrop.free();
          }
        } finally {
          decoded.free();
        }
        return;
      }

      case "RENDER_PREVIEW": {
        const eng = engines.get(msg.layerId);
        if (!eng) {
          return;
        }
        const t0 = performance.now();
        const wasmEdit = buildWasmEditParams(msg.params);
        const wasmCurves = buildWasmCurvesParams(msg.curves);
        const wasmTexture = buildWasmTextureParams(msg.texture);
        const wasmStylize = buildWasmStylizeParams(msg.stylize);
        const wasmCrop = buildWasmCropParams(msg.crop);
        try {
          eng.render_preview(wasmEdit, wasmCurves, wasmTexture, wasmStylize, wasmCrop);
        } finally {
          wasmEdit.free();
          wasmCurves.free();
          wasmTexture.free();
          wasmStylize.free();
          wasmCrop.free();
        }
        const elapsed = performance.now() - t0;

        const frame = copyFrameFromWasmMemory(
          wasm.memory,
          eng.preview_rgba_ptr(),
          eng.preview_rgba_len(),
          eng.preview_out_width(),
          eng.preview_out_height(),
          elapsed
        );
        const curvesStats = copyCurvesStatsFromWasmMemory(wasm.memory, eng);

        postWorkerMessage(
          { type: "PREVIEW_FRAME", layerId: msg.layerId, frame, curvesStats },
          [frame.buffer, curvesStats.histogramBuffer, curvesStats.probeBuffer]
        );
        return;
      }

      case "RENDER_FULL": {
        const eng = engines.get(msg.layerId);
        if (!eng) {
          throw new Error(`Layer "${msg.layerId}" is not loaded in the WASM engine.`);
        }
        const t0 = performance.now();
        const wasmEdit = buildWasmEditParams(msg.params);
        const wasmCurves = buildWasmCurvesParams(msg.curves);
        const wasmTexture = buildWasmTextureParams(msg.texture);
        const wasmStylize = buildWasmStylizeParams(msg.stylize);
        const wasmCrop = buildWasmCropParams(msg.crop);
        try {
          eng.render_full(wasmEdit, wasmCurves, wasmTexture, wasmStylize, wasmCrop);
        } finally {
          wasmEdit.free();
          wasmCurves.free();
          wasmTexture.free();
          wasmStylize.free();
          wasmCrop.free();
        }
        const elapsed = performance.now() - t0;

        const frame = copyFrameFromWasmMemory(
          wasm.memory,
          eng.full_rgba_ptr(),
          eng.full_rgba_len(),
          eng.full_out_width(),
          eng.full_out_height(),
          elapsed
        );

        postWorkerMessage(
          {
            type: "FULL_FRAME",
            requestId: msg.requestId,
            layerId: msg.layerId,
            frame,
          },
          [frame.buffer]
        );
        return;
      }

      case "RENDER_COMPOSITE_FULL": {
        const t0 = performance.now();
        const outW = Math.max(1, Math.round(msg.outputWidth));
        const outH = Math.max(1, Math.round(msg.outputHeight));
        const compositor = getWorkerCompositor();
        compositor.begin_frame(outW, outH);

        for (const item of msg.layers) {
          const clampedOpacity = Math.min(1, Math.max(0, item.opacity));
          if (clampedOpacity <= 0) {
            continue;
          }
          const eng = engines.get(item.layerId);
          if (!eng) {
            throw new Error(`Layer "${item.layerId}" is not loaded in the WASM engine.`);
          }

          const wasmEdit = buildWasmEditParams(item.params);
          const wasmCurves = buildWasmCurvesParams(item.curves);
          const wasmTexture = buildWasmTextureParams(item.texture);
          const wasmStylize = buildWasmStylizeParams(item.stylize);
          const wasmCrop = buildWasmCropParams(item.crop);
          try {
            eng.render_full(wasmEdit, wasmCurves, wasmTexture, wasmStylize, wasmCrop);
          } finally {
            wasmEdit.free();
            wasmCurves.free();
            wasmTexture.free();
            wasmStylize.free();
            wasmCrop.free();
          }

          // Copy rendered full-res layer slice so WASM linear memory borrows never alias
          const layerView = new Uint8Array(
            wasm.memory.buffer,
            eng.full_rgba_ptr(),
            eng.full_rgba_len()
          );
          const layerCopy = new Uint8Array(layerView);
          compositor.composite_layer(
            layerCopy,
            eng.full_out_width(),
            eng.full_out_height(),
            item.rect.left,
            item.rect.top,
            item.rect.width,
            item.rect.height,
            clampedOpacity,
            blendModeToCode(item.blendMode)
          );
        }

        if (msg.flattenWhite) {
          compositor.flatten_onto_solid_rgb(255, 255, 255);
        }

        const elapsed = performance.now() - t0;
        const frame = copyFrameFromWasmMemory(
          wasm.memory,
          compositor.rgba_ptr(),
          compositor.rgba_len(),
          compositor.width(),
          compositor.height(),
          elapsed
        );

        postWorkerMessage(
          {
            type: "COMPOSITE_FULL_FRAME",
            requestId: msg.requestId,
            frame,
          },
          [frame.buffer]
        );
        return;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const requestId = "requestId" in msg ? msg.requestId : undefined;
    postWorkerMessage({
      type: "WORKER_ERROR",
      requestId,
      message,
    });
  }
}

// Serialize incoming worker messages to prevent async interleaving during WASM initialization
let taskQueue: Promise<void> = Promise.resolve();

workerScope.onmessage = (event: MessageEvent<WorkerRequest>) => {
  taskQueue = taskQueue.then(() => handleRequest(event.data));
};
