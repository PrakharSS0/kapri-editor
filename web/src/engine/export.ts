import { tryEncodeOptimizedPngBlob } from "./compression";
import type { ExportFormat, ExportOptions, FramePayload } from "../types/editor";
import type { NormalizedRect } from "../types/layers";

export interface CompositeLayerFrame {
  frame: FramePayload;
  rect: NormalizedRect;
  opacity: number;
}

const EXTENSION_BY_FORMAT: Record<ExportFormat, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function stripFileExtension(fileName: string): string {
  const cleaned = fileName.trim();
  if (!cleaned) return "kapri-export";
  const lastDot = cleaned.lastIndexOf(".");
  return lastDot > 0 ? cleaned.slice(0, lastDot) : cleaned;
}

export function buildExportFileName(baseName: string, format: ExportFormat): string {
  const stem = stripFileExtension(baseName);
  const ext = EXTENSION_BY_FORMAT[format];
  return `${stem}.${ext}`;
}

function triggerBlobDownload(blob: Blob, options: ExportOptions): void {
  const finalName = buildExportFileName(options.fileName, options.format);
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = finalName;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } finally {
    // Allow browser download manager to initiate stream before revoking object URL
    setTimeout(() => URL.revokeObjectURL(url), 5_000);
  }
}

/**
 * Encodes a full-resolution `RGBA8` frame from the WASM engine into PNG, JPEG, or WebP
 * and triggers a browser file download.
 */
export async function exportFullResFrame(
  frame: FramePayload,
  options: ExportOptions
): Promise<void> {
  const { width, height, buffer } = frame;
  const clamped = new Uint8ClampedArray(buffer);
  const imageData = new ImageData(clamped, width, height);

  const blob = await encodeImageDataToBlob(imageData, options.format, options.quality);
  triggerBlobDownload(blob, options);
}

/**
 * Composites an ordered (bottom-to-top) stack of full-resolution WASM layer frames
 * onto an output canvas of `(outputWidth, outputHeight)` and triggers a browser download.
 */
export async function exportCompositedLayers(
  layers: CompositeLayerFrame[],
  outputWidth: number,
  outputHeight: number,
  options: ExportOptions
): Promise<void> {
  const width = Math.max(1, Math.round(outputWidth));
  const height = Math.max(1, Math.round(outputHeight));
  const clampedQuality = Math.min(1, Math.max(0.1, options.quality));

  if (typeof OffscreenCanvas !== "undefined") {
    const compCanvas = new OffscreenCanvas(width, height);
    const compCtx = compCanvas.getContext("2d");
    if (!compCtx) {
      throw new Error("Could not create 2D context for composite export.");
    }
    compCtx.imageSmoothingEnabled = true;
    compCtx.imageSmoothingQuality = "high";

    if (options.format === "image/jpeg") {
      compCtx.fillStyle = "#ffffff";
      compCtx.fillRect(0, 0, width, height);
    }

    for (const { frame, rect, opacity } of layers) {
      const clampedAlpha = Math.min(1, Math.max(0, opacity));
      if (clampedAlpha <= 0) continue;

      const layerCanvas = new OffscreenCanvas(frame.width, frame.height);
      const layerCtx = layerCanvas.getContext("2d");
      if (!layerCtx) {
        throw new Error("Could not create 2D context for layer export.");
      }
      const imgData = new ImageData(
        new Uint8ClampedArray(frame.buffer),
        frame.width,
        frame.height
      );
      layerCtx.putImageData(imgData, 0, 0);
      compCtx.globalAlpha = clampedAlpha;
      compCtx.drawImage(
        layerCanvas,
        rect.left * width,
        rect.top * height,
        rect.width * width,
        rect.height * height
      );
    }
    compCtx.globalAlpha = 1;

    if (options.format === "image/png") {
      const compImgData = compCtx.getImageData(0, 0, width, height);
      const optPng = await tryEncodeOptimizedPngBlob(compImgData);
      if (optPng) {
        triggerBlobDownload(optPng, options);
        return;
      }
    }

    const blob = await compCanvas.convertToBlob(
      options.format === "image/png"
        ? { type: options.format }
        : { type: options.format, quality: clampedQuality }
    );
    triggerBlobDownload(blob, options);
    return;
  }

  const compCanvas = document.createElement("canvas");
  compCanvas.width = width;
  compCanvas.height = height;
  const compCtx = compCanvas.getContext("2d");
  if (!compCtx) {
    throw new Error("Could not create 2D canvas context for composite export.");
  }
  compCtx.imageSmoothingEnabled = true;
  compCtx.imageSmoothingQuality = "high";

  if (options.format === "image/jpeg") {
    compCtx.fillStyle = "#ffffff";
    compCtx.fillRect(0, 0, width, height);
  }

  for (const { frame, rect, opacity } of layers) {
    const clampedAlpha = Math.min(1, Math.max(0, opacity));
    if (clampedAlpha <= 0) continue;

    const layerCanvas = document.createElement("canvas");
    layerCanvas.width = frame.width;
    layerCanvas.height = frame.height;
    const layerCtx = layerCanvas.getContext("2d");
    if (!layerCtx) {
      throw new Error("Could not create 2D layer canvas context for export.");
    }
    const imgData = new ImageData(
      new Uint8ClampedArray(frame.buffer),
      frame.width,
      frame.height
    );
    layerCtx.putImageData(imgData, 0, 0);
    compCtx.globalAlpha = clampedAlpha;
    compCtx.drawImage(
      layerCanvas,
      rect.left * width,
      rect.top * height,
      rect.width * width,
      rect.height * height
    );
  }
  compCtx.globalAlpha = 1;

  if (options.format === "image/png") {
    const compImgData = compCtx.getImageData(0, 0, width, height);
    const optPng = await tryEncodeOptimizedPngBlob(compImgData);
    if (optPng) {
      triggerBlobDownload(optPng, options);
      return;
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    compCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Browser failed to encode exported image."))),
      options.format,
      options.format === "image/png" ? undefined : clampedQuality
    );
  });
  triggerBlobDownload(blob, options);
}

async function encodeImageDataToBlob(
  imageData: ImageData,
  format: ExportFormat,
  quality: number
): Promise<Blob> {
  if (format === "image/png") {
    const optimized = await tryEncodeOptimizedPngBlob(imageData);
    if (optimized) {
      return optimized;
    }
  }

  const { width, height } = imageData;
  const clampedQuality = Math.min(1, Math.max(0.1, quality));

  if (typeof OffscreenCanvas !== "undefined") {
    const pixelCanvas = new OffscreenCanvas(width, height);
    const pixelCtx = pixelCanvas.getContext("2d");
    if (!pixelCtx) {
      throw new Error("Could not create 2D context for export encoding.");
    }
    pixelCtx.putImageData(imageData, 0, 0);

    // Composite onto an opaque dark background for JPEG (which lacks an alpha channel)
    if (format === "image/jpeg") {
      const composite = new OffscreenCanvas(width, height);
      const compCtx = composite.getContext("2d");
      if (!compCtx) {
        throw new Error("Could not create composite 2D context for JPEG export.");
      }
      compCtx.fillStyle = "#ffffff";
      compCtx.fillRect(0, 0, width, height);
      compCtx.drawImage(pixelCanvas, 0, 0);
      return composite.convertToBlob({ type: format, quality: clampedQuality });
    }

    return pixelCanvas.convertToBlob(
      format === "image/png" ? { type: format } : { type: format, quality: clampedQuality }
    );
  }

  // Standard HTMLCanvasElement fallback
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not create 2D canvas context for export.");
  }

  if (format === "image/jpeg") {
    const temp = document.createElement("canvas");
    temp.width = width;
    temp.height = height;
    const tempCtx = temp.getContext("2d");
    if (!tempCtx) {
      throw new Error("Could not create temporary canvas context for JPEG export.");
    }
    tempCtx.putImageData(imageData, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(temp, 0, 0);
  } else {
    ctx.putImageData(imageData, 0, 0);
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Browser failed to encode exported image."))),
      format,
      format === "image/png" ? undefined : clampedQuality
    );
  });
}
