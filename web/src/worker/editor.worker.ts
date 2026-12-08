/// <reference lib="webworker" />

import init, {
  CropParams,
  EditParams,
  PhotoEditorEngine,
  TextureParams,
  type InitOutput,
} from "../wasm/pkg/kapri_wasm.js";
import wasmUrl from "../wasm/pkg/kapri_wasm_bg.wasm?url";
import type { CropParamsData } from "../types/crop";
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
let engine: PhotoEditorEngine | null = null;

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

function buildWasmCropParams(crop: CropParamsData): CropParams {
  return new CropParams(
    crop.cropX,
    crop.cropY,
    crop.cropW,
    crop.cropH,
    crop.rotationDeg,
    crop.translateX,
    crop.translateY,
    crop.translateZ
  );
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
      case "INIT_IMAGE": {
        const t0 = performance.now();

        if (engine) {
          engine.free();
          engine = null;
        }

        const rgbaBytes = new Uint8Array(msg.rgbaBuffer);
        engine = new PhotoEditorEngine(
          rgbaBytes,
          msg.width,
          msg.height,
          msg.maxPreviewDim
        );

        const elapsed = performance.now() - t0;
        const initialFrame = copyFrameFromWasmMemory(
          wasm.memory,
          engine.preview_rgba_ptr(),
          engine.preview_rgba_len(),
          engine.preview_out_width(),
          engine.preview_out_height(),
          elapsed
        );

        postWorkerMessage(
          {
            type: "IMAGE_READY",
            requestId: msg.requestId,
            fullWidth: engine.full_width(),
            fullHeight: engine.full_height(),
            previewWidth: engine.preview_width(),
            previewHeight: engine.preview_height(),
            initialFrame,
          },
          [initialFrame.buffer]
        );
        return;
      }

      case "RENDER_PREVIEW": {
        if (!engine) {
          return;
        }
        const t0 = performance.now();
        const wasmEdit = buildWasmEditParams(msg.params);
        const wasmTexture = buildWasmTextureParams(msg.texture);
        const wasmCrop = buildWasmCropParams(msg.crop);
        try {
          engine.render_preview(wasmEdit, wasmTexture, wasmCrop);
        } finally {
          wasmEdit.free();
          wasmTexture.free();
          wasmCrop.free();
        }
        const elapsed = performance.now() - t0;

        const frame = copyFrameFromWasmMemory(
          wasm.memory,
          engine.preview_rgba_ptr(),
          engine.preview_rgba_len(),
          engine.preview_out_width(),
          engine.preview_out_height(),
          elapsed
        );

        postWorkerMessage({ type: "PREVIEW_FRAME", frame }, [frame.buffer]);
        return;
      }

      case "RENDER_FULL": {
        if (!engine) {
          throw new Error("No image is currently loaded in the WASM engine.");
        }
        const t0 = performance.now();
        const wasmEdit = buildWasmEditParams(msg.params);
        const wasmTexture = buildWasmTextureParams(msg.texture);
        const wasmCrop = buildWasmCropParams(msg.crop);
        try {
          engine.render_full(wasmEdit, wasmTexture, wasmCrop);
        } finally {
          wasmEdit.free();
          wasmTexture.free();
          wasmCrop.free();
        }
        const elapsed = performance.now() - t0;

        const frame = copyFrameFromWasmMemory(
          wasm.memory,
          engine.full_rgba_ptr(),
          engine.full_rgba_len(),
          engine.full_out_width(),
          engine.full_out_height(),
          elapsed
        );

        postWorkerMessage(
          {
            type: "FULL_FRAME",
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
