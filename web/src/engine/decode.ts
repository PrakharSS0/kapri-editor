export interface DecodedImagePixels {
  rgbaBuffer: ArrayBuffer;
  width: number;
  height: number;
}

const SUPPORTED_EXTENSIONS = /\.(jpe?g|png|webp|avif|bmp|gif)$/i;

/**
 * Decode an uploaded image file natively using browser `createImageBitmap`,
 * honoring EXIF orientation tags and extracting straight non-premultiplied RGBA8 bytes.
 */
export async function decodeImageFile(file: File): Promise<DecodedImagePixels> {
  if (!file.type.startsWith("image/") && !SUPPORTED_EXTENSIONS.test(file.name)) {
    throw new Error(
      `Unsupported file format "${file.name}". Please upload a JPEG, PNG, WebP, or AVIF image.`
    );
  }

  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
    premultiplyAlpha: "none",
    colorSpaceConversion: "default",
  });

  try {
    const { width, height } = bitmap;
    if (width <= 0 || height <= 0) {
      throw new Error("Decoded image has invalid zero dimensions.");
    }

    if (typeof OffscreenCanvas !== "undefined") {
      const offscreen = new OffscreenCanvas(width, height);
      const ctx = offscreen.getContext("2d", { willReadFrequently: true });
      if (!ctx) {
        throw new Error("Failed to acquire 2D context on OffscreenCanvas.");
      }
      ctx.drawImage(bitmap, 0, 0);
      const imageData = ctx.getImageData(0, 0, width, height);
      return {
        rgbaBuffer: imageData.data.buffer,
        width,
        height,
      };
    }

    // Fallback for environments without OffscreenCanvas
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Failed to acquire 2D context for image decoding.");
    }
    ctx.drawImage(bitmap, 0, 0);
    const imageData = ctx.getImageData(0, 0, width, height);
    return {
      rgbaBuffer: imageData.data.buffer,
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}

/**
 * Generates a high-dynamic-range synthetic sunset & color-checker scene (2400x1600)
 * so users can test Exposure, Highlight recovery, Shadow lift, and Saturation immediately.
 */
export async function createSamplePhotoFile(): Promise<File> {
  const width = 2400;
  const height = 1600;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to create 2D canvas for sample photo.");
  }

  // Golden-hour sky gradient (rich highlights + midtones)
  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.72);
  sky.addColorStop(0, "#0f172a");
  sky.addColorStop(0.32, "#3b2667");
  sky.addColorStop(0.68, "#ea580c");
  sky.addColorStop(1, "#fde68a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // Glowing sun disc (tests highlight roll-off & recovery)
  const sunX = width * 0.64;
  const sunY = height * 0.46;
  const sunGlow = ctx.createRadialGradient(sunX, sunY, 20, sunX, sunY, 440);
  sunGlow.addColorStop(0, "#ffffff");
  sunGlow.addColorStop(0.22, "#fef08a");
  sunGlow.addColorStop(0.55, "rgba(251, 146, 60, 0.45)");
  sunGlow.addColorStop(1, "rgba(251, 146, 60, 0)");
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, width, height);

  // Layered mountain silhouettes (tests shadow lift without hue shift)
  const layers = [
    { baseY: 0.62, amp: 130, freq: 0.0022, phase: 0.5, color: "#312e81" },
    { baseY: 0.71, amp: 105, freq: 0.0031, phase: 1.9, color: "#1e1b4b" },
    { baseY: 0.81, amp: 75, freq: 0.0044, phase: 3.4, color: "#090d16" },
  ];

  for (const layer of layers) {
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 12) {
      const y =
        height * layer.baseY -
        Math.sin(x * layer.freq + layer.phase) * layer.amp -
        Math.cos(x * layer.freq * 2.3) * (layer.amp * 0.35);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = layer.color;
    ctx.fill();
  }

  // Subtle color reference swatches in bottom-right corner (tests saturation & chroma accuracy)
  const swatches = ["#ef4444", "#f59e0b", "#22c55e", "#06b6d4", "#3b82f6", "#ec4899"];
  const swatchSize = 54;
  const pad = 14;
  const startX = width - (swatchSize + pad) * swatches.length - 48;
  const startY = height - swatchSize - 48;

  ctx.fillStyle = "rgba(9, 9, 11, 0.65)";
  ctx.beginPath();
  ctx.roundRect(
    startX - 18,
    startY - 18,
    (swatchSize + pad) * swatches.length - pad + 36,
    swatchSize + 36,
    14
  );
  ctx.fill();

  swatches.forEach((hex, idx) => {
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.roundRect(startX + idx * (swatchSize + pad), startY, swatchSize, swatchSize, 8);
    ctx.fill();
  });

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Failed to encode sample image."))),
      "image/png"
    );
  });

  return new File([blob], "kapri-sunset-hdr-sample.png", { type: "image/png" });
}
