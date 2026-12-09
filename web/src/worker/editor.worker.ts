/// <reference lib="webworker" />

import init, {
  CropParams,
  EditParams,
  PhotoEditorEngine,
  StylizeParams,
  TextureParams,
  type InitOutput,
} from "../wasm/pkg/kapri_wasm.js";
import wasmUrl from "../wasm/pkg/kapri_wasm_bg.wasm?url";
import type { CropParamsData } from "../types/crop";
import {
  colorSelectionToCode,
  ditherModeToCode,
  halftoneModeToCode,
  type StylizeParamsData,
} from "../types/stylize";
import type { TextureParamsData } from "../types/texture";
import type {
  EditParamsData,
  FramePayload,
  WorkerRequest,
  WorkerResponse,
} from "../types/editor";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

let wasmInstance: InitOutput | null = null;
let wasmInitPromise: Promise<InitOutput> | null = null;
const engines = new Map<string, PhotoEditorEngine>();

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
          },
          [initialFrame.buffer]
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

      case "RENDER_PREVIEW": {
        const eng = engines.get(msg.layerId);
        if (!eng) {
          return;
        }
        const t0 = performance.now();
        const wasmEdit = buildWasmEditParams(msg.params);
        const wasmTexture = buildWasmTextureParams(msg.texture);
        const wasmStylize = buildWasmStylizeParams(msg.stylize);
        const wasmCrop = buildWasmCropParams(msg.crop);
        try {
          eng.render_preview(wasmEdit, wasmTexture, wasmStylize, wasmCrop);
        } finally {
          wasmEdit.free();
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

        postWorkerMessage(
          { type: "PREVIEW_FRAME", layerId: msg.layerId, frame },
          [frame.buffer]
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
        const wasmTexture = buildWasmTextureParams(msg.texture);
        const wasmStylize = buildWasmStylizeParams(msg.stylize);
        const wasmCrop = buildWasmCropParams(msg.crop);
        try {
          eng.render_full(wasmEdit, wasmTexture, wasmStylize, wasmCrop);
        } finally {
          wasmEdit.free();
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
