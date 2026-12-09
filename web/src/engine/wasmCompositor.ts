import init, { LayerCompositor, type InitOutput } from "../wasm/pkg/kapri_wasm.js";
import wasmUrl from "../wasm/pkg/kapri_wasm_bg.wasm?url";
import { blendModeToCode, type BlendMode } from "../types/blend";
import type { NormalizedRect } from "../types/layers";

export interface PreviewCompositeInputLayer {
  imageData: ImageData;
  width: number;
  height: number;
  rect: NormalizedRect;
  opacity: number;
  blendMode: BlendMode;
}

let wasmInitOutput: InitOutput | null = null;
let wasmInitPromise: Promise<InitOutput> | null = null;
let sharedCompositor: LayerCompositor | null = null;

/**
 * Eagerly initialize the lightweight `kapri-wasm` compositor on the main thread
 * so interactive layer drags, opacity slider updates, and blend-mode hover previews
 * execute synchronously in Rust WebAssembly without async Worker frame lag.
 */
export function ensureMainThreadWasmCompositor(): Promise<InitOutput> {
  if (wasmInitOutput && sharedCompositor) {
    return Promise.resolve(wasmInitOutput);
  }
  if (!wasmInitPromise) {
    wasmInitPromise = init({ module_or_path: wasmUrl })
      .then((out) => {
        wasmInitOutput = out;
        if (!sharedCompositor) {
          sharedCompositor = new LayerCompositor();
        }
        return out;
      })
      .catch((err) => {
        wasmInitPromise = null;
        throw err;
      });
  }
  return wasmInitPromise;
}

export function isMainThreadWasmCompositorReady(): boolean {
  return wasmInitOutput !== null && sharedCompositor !== null;
}

/**
 * Composite an ordered stack (bottom-to-top) of layer `ImageData` frames directly
 * inside Rust WebAssembly linear memory into `targetImageData`.
 *
 * Returns `true` when WASM compositing succeeded synchronously, or `false` if the
 * WASM module is still initializing on first boot.
 */
export function compositePreviewLayersWasm(
  layers: readonly PreviewCompositeInputLayer[],
  targetImageData: ImageData
): boolean {
  if (!wasmInitOutput || !sharedCompositor) {
    return false;
  }

  const { width, height } = targetImageData;
  if (width <= 0 || height <= 0) {
    return false;
  }

  sharedCompositor.begin_frame(width, height);

  for (const layer of layers) {
    if (layer.opacity <= 0 || layer.width <= 0 || layer.height <= 0) {
      continue;
    }
    const srcBytes = new Uint8Array(
      layer.imageData.data.buffer,
      layer.imageData.data.byteOffset,
      layer.imageData.data.byteLength
    );
    sharedCompositor.composite_layer(
      srcBytes,
      layer.width,
      layer.height,
      layer.rect.left,
      layer.rect.top,
      layer.rect.width,
      layer.rect.height,
      layer.opacity,
      blendModeToCode(layer.blendMode)
    );
  }

  // Always construct view AFTER WASM calls in case memory.grow() detached previous ArrayBuffers
  const outView = new Uint8ClampedArray(
    wasmInitOutput.memory.buffer,
    sharedCompositor.rgba_ptr(),
    sharedCompositor.rgba_len()
  );
  targetImageData.data.set(outView);
  return true;
}
