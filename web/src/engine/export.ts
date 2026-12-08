import type { ExportFormat, ExportOptions, FramePayload } from "../types/editor";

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

async function encodeImageDataToBlob(
  imageData: ImageData,
  format: ExportFormat,
  quality: number
): Promise<Blob> {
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
