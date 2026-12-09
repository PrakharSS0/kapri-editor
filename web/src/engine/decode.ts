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
