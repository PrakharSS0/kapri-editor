import type { StylizeParamsData } from "../types/stylize";

export interface RasterImageLike {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CompressionStats {
  /** Baseline uncompressed full-resolution 24-bit RGB (or 32-bit RGBA) byte size */
  originalBytes: number;
  /** Estimated lossless compressed byte size at full export resolution */
  compressedBytes: number;
  /** Bytes saved (`originalBytes - compressedBytes`) */
  savedBytes: number;
  /** Percentage of space reduced in [0..100] */
  savedPercent: number;
  /** Short active effect label ("Dither", "Halftone", "Dither + Halftone", or "Pixel Scale") */
  modeLabel: string;
  /** Technical encoding summary (e.g. "8 colors · 4-bit PNG", "8-bit Grayscale") */
  detailLabel: string;
}

export interface OptimizedPngResult {
  bytes: Uint8Array;
  headerBytes: number;
  idatBytes: number;
  detailLabel: string;
  hasAlpha: boolean;
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function computePngChunkCrc(typeAscii: Uint8Array, data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < typeAscii.length; i++) {
    crc = CRC32_TABLE[(crc ^ typeAscii[i]) & 0xff] ^ (crc >>> 8);
  }
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    typeBytes[i] = type.charCodeAt(i) & 0xff;
  }
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crc = computePngChunkCrc(typeBytes, data);
  view.setUint32(8 + data.length, crc, false);
  return out;
}

function concatUint8Arrays(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) {
    total += p.length;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    merged.set(p, offset);
    offset += p.length;
  }
  return merged;
}

async function compressZlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") {
    return raw;
  }
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const safeChunk = new Uint8Array(raw.length);
  safeChunk.set(raw);
  void writer.write(safeChunk);
  void writer.close();

  const compressedBuf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(compressedBuf);
}

/**
 * Formats a byte count into human-readable B / KB / MB units.
 */
export function formatByteSize(bytes: number): string {
  const safe = Math.max(0, Math.round(bytes));
  if (safe < 1000) {
    return `${safe} B`;
  }
  const kb = safe / 1000;
  if (kb < 100) {
    return `${kb.toFixed(1)} KB`;
  }
  if (kb < 1000) {
    return `${Math.round(kb)} KB`;
  }
  const mb = safe / 1_000_000;
  if (mb < 10) {
    return `${mb.toFixed(2)} MB`;
  }
  return `${mb.toFixed(1)} MB`;
}

/**
 * Applies adaptive per-row PNG filtering (`0 = None` vs `2 = Up`) over packed byte rows
 * of length `rowBytes`. Dramatically shrinks chunky `pixelScale > 1` blocks and solid regions
 * while remaining 100% compliant with ISO PNG Type 3 (Indexed) scanline filtering.
 */
function buildAdaptiveNoneOrUpScanlines(
  rawRows: Uint8Array,
  rowBytes: number,
  height: number
): Uint8Array {
  const out = new Uint8Array(height * (1 + rowBytes));
  for (let y = 0; y < height; y++) {
    const curOff = y * rowBytes;
    const dstRow = y * (1 + rowBytes);

    if (y === 0) {
      out[dstRow] = 0;
      out.set(rawRows.subarray(curOff, curOff + rowBytes), dstRow + 1);
      continue;
    }

    const prevOff = (y - 1) * rowBytes;
    let noneZeros = 0;
    let upZeros = 0;
    for (let b = 0; b < rowBytes; b++) {
      if (rawRows[curOff + b] === 0) noneZeros++;
      if (rawRows[curOff + b] === rawRows[prevOff + b]) upZeros++;
    }

    if (upZeros > noneZeros) {
      out[dstRow] = 2; // Filter 2: Up
      for (let b = 0; b < rowBytes; b++) {
        out[dstRow + 1 + b] = (rawRows[curOff + b] - rawRows[prevOff + b]) & 0xff;
      }
    } else {
      out[dstRow] = 0; // Filter 0: None
      out.set(rawRows.subarray(curOff, curOff + rowBytes), dstRow + 1);
    }
  }
  return out;
}
function resolveStylizeModeLabel(stylize: StylizeParamsData): string {
  const hasDither = stylize.ditherMode !== "off";
  const hasHalftone = stylize.halftoneMode !== "off";
  if (hasDither && hasHalftone) {
    return "Dither + Halftone";
  }
  if (hasDither) {
    return "Dither";
  }
  if (hasHalftone) {
    return "Halftone";
  }
  return "Pixel Scale";
}

/**
 * Attempts to losslessly encode `imageData` as an ISO-standard Indexed-Palette (`PLTE`,
 * 1/2/4/8-bit) or 8-bit `Sub`-filtered Grayscale PNG when `<= 256` unique colors or
 * pure opaque grayscale pixels are present. Returns `null` for >256-color RGB/RGBA images.
 */
export async function tryEncodeOptimizedPngBytes(
  imageData: RasterImageLike
): Promise<OptimizedPngResult | null> {
  if (typeof CompressionStream === "undefined") {
    return null;
  }

  const { width, height, data } = imageData;
  const pixelCount = width * height;
  if (width <= 0 || height <= 0 || data.length < pixelCount * 4) {
    return null;
  }

  const colorMap = new Map<number, number>();
  const paletteRgba: number[] = [];
  let paletteExceeded = false;
  let isOpaqueGrayscale = true;
  let hasAlpha = false;

  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];
    const a = data[off + 3];

    if (a < 255) {
      hasAlpha = true;
      isOpaqueGrayscale = false;
    } else if (r !== g || g !== b) {
      isOpaqueGrayscale = false;
    }

    if (!paletteExceeded) {
      const key = (((r << 24) | (g << 16) | (b << 8) | a) >>> 0);
      if (!colorMap.has(key)) {
        if (paletteRgba.length >= 256) {
          paletteExceeded = true;
        } else {
          colorMap.set(key, paletteRgba.length);
          paletteRgba.push(key);
        }
      }
    }

    if (paletteExceeded && !isOpaqueGrayscale) {
      return null;
    }
  }

  // 1. Indexed-Color PNG (Type 3) at 1, 2, 4, or 8 bits/pixel
  if (!paletteExceeded && (!isOpaqueGrayscale || paletteRgba.length <= 16)) {
    const colorCount = Math.max(1, paletteRgba.length);
    const bitDepth: 1 | 2 | 4 | 8 =
      colorCount <= 2 ? 1 : colorCount <= 4 ? 2 : colorCount <= 16 ? 4 : 8;

    const rowBytes = Math.ceil((width * bitDepth) / 8);
    const packedRows = new Uint8Array(height * rowBytes);

    for (let y = 0; y < height; y++) {
      let dst = y * rowBytes;
      const rowPxStart = y * width;

      if (bitDepth === 8) {
        for (let x = 0; x < width; x++) {
          const off = (rowPxStart + x) * 4;
          const key =
            (((data[off] << 24) |
              (data[off + 1] << 16) |
              (data[off + 2] << 8) |
              data[off + 3]) >>>
              0);
          packedRows[dst++] = colorMap.get(key) ?? 0;
        }
      } else if (bitDepth === 4) {
        for (let x = 0; x < width; x += 2) {
          const off0 = (rowPxStart + x) * 4;
          const k0 =
            (((data[off0] << 24) |
              (data[off0 + 1] << 16) |
              (data[off0 + 2] << 8) |
              data[off0 + 3]) >>>
              0);
          const i0 = colorMap.get(k0) ?? 0;
          let i1 = 0;
          if (x + 1 < width) {
            const off1 = off0 + 4;
            const k1 =
              (((data[off1] << 24) |
                (data[off1 + 1] << 16) |
                (data[off1 + 2] << 8) |
                data[off1 + 3]) >>>
                0);
            i1 = colorMap.get(k1) ?? 0;
          }
          packedRows[dst++] = ((i0 & 0x0f) << 4) | (i1 & 0x0f);
        }
      } else if (bitDepth === 2) {
        for (let x = 0; x < width; x += 4) {
          let byte = 0;
          for (let s = 0; s < 4; s++) {
            if (x + s < width) {
              const off = (rowPxStart + x + s) * 4;
              const k =
                (((data[off] << 24) |
                  (data[off + 1] << 16) |
                  (data[off + 2] << 8) |
                  data[off + 3]) >>>
                  0);
              const idx = colorMap.get(k) ?? 0;
              byte |= (idx & 0x03) << (6 - s * 2);
            }
          }
          packedRows[dst++] = byte;
        }
      } else {
        for (let x = 0; x < width; x += 8) {
          let byte = 0;
          for (let s = 0; s < 8; s++) {
            if (x + s < width) {
              const off = (rowPxStart + x + s) * 4;
              const k =
                (((data[off] << 24) |
                  (data[off + 1] << 16) |
                  (data[off + 2] << 8) |
                  data[off + 3]) >>>
                  0);
              const idx = colorMap.get(k) ?? 0;
              byte |= (idx & 0x01) << (7 - s);
            }
          }
          packedRows[dst++] = byte;
        }
      }
    }

    const scanlines = buildAdaptiveNoneOrUpScanlines(packedRows, rowBytes, height);

    const ihdr = new Uint8Array(13);
    const ihdrView = new DataView(ihdr.buffer);
    ihdrView.setUint32(0, width, false);
    ihdrView.setUint32(4, height, false);
    ihdr[8] = bitDepth;
    ihdr[9] = 3; // Indexed-color

    const plte = new Uint8Array(colorCount * 3);
    for (let i = 0; i < colorCount; i++) {
      const rgba = paletteRgba[i];
      plte[i * 3] = (rgba >>> 24) & 0xff;
      plte[i * 3 + 1] = (rgba >>> 16) & 0xff;
      plte[i * 3 + 2] = (rgba >>> 8) & 0xff;
    }

    const chunks: Uint8Array[] = [
      PNG_SIGNATURE,
      makePngChunk("IHDR", ihdr),
      makePngChunk("PLTE", plte),
    ];

    if (hasAlpha) {
      const trns = new Uint8Array(colorCount);
      for (let i = 0; i < colorCount; i++) {
        trns[i] = paletteRgba[i] & 0xff;
      }
      chunks.push(makePngChunk("tRNS", trns));
    }

    const headerOnlyLen = chunks.reduce((acc, c) => acc + c.length, 0) + 24; // + IDAT(12) + IEND(12)
    const zlibData = await compressZlibDeflate(scanlines);
    chunks.push(makePngChunk("IDAT", zlibData));
    chunks.push(makePngChunk("IEND", new Uint8Array(0)));

    const colorWord = colorCount === 1 ? "1 color" : `${colorCount} colors`;
    return {
      bytes: concatUint8Arrays(chunks),
      headerBytes: headerOnlyLen,
      idatBytes: zlibData.length,
      detailLabel: `${colorWord} · ${bitDepth}-bit PNG`,
      hasAlpha,
    };
  }

  // 2. Opaque 8-bit Grayscale PNG (Type 0) with horizontal Sub predictor (e.g. Monochrome Halftone)
  if (isOpaqueGrayscale) {
    const scanlines = new Uint8Array(height * (1 + width));
    for (let y = 0; y < height; y++) {
      const rowOutStart = y * (1 + width);
      scanlines[rowOutStart] = 1; // Filter 1 (Sub) turns paper/ink runs into zeros
      let prev = 0;
      let dst = rowOutStart + 1;
      const rowPxStart = y * width;
      for (let x = 0; x < width; x++) {
        const val = data[(rowPxStart + x) * 4];
        scanlines[dst++] = (val - prev) & 0xff;
        prev = val;
      }
    }

    const ihdr = new Uint8Array(13);
    const ihdrView = new DataView(ihdr.buffer);
    ihdrView.setUint32(0, width, false);
    ihdrView.setUint32(4, height, false);
    ihdr[8] = 8;
    ihdr[9] = 0; // Grayscale

    const zlibData = await compressZlibDeflate(scanlines);
    const chunks: Uint8Array[] = [
      PNG_SIGNATURE,
      makePngChunk("IHDR", ihdr),
      makePngChunk("IDAT", zlibData),
      makePngChunk("IEND", new Uint8Array(0)),
    ];

    return {
      bytes: concatUint8Arrays(chunks),
      headerBytes: 8 + 25 + 12 + 12,
      idatBytes: zlibData.length,
      detailLabel: "8-bit Grayscale PNG",
      hasAlpha: false,
    };
  }

  return null;
}

/**
 * Encodes `imageData` into an optimized Indexed-Palette or Grayscale `image/png` Blob
 * when eligible, or returns `null` so callers can fall back to standard truecolor Canvas PNG.
 */
export async function tryEncodeOptimizedPngBlob(
  imageData: RasterImageLike
): Promise<Blob | null> {
  const encoded = await tryEncodeOptimizedPngBytes(imageData);
  if (!encoded) {
    return null;
  }
  const ab = new ArrayBuffer(encoded.bytes.byteLength);
  new Uint8Array(ab).set(encoded.bytes);
  return new Blob([ab], { type: "image/png" });
}

/**
 * Measures how much space Dithering, Halftone, and/or Pixel Scale saved relative to
 * the full-resolution uncompressed 24-bit RGB (or 32-bit RGBA) raster baseline.
 */
export async function estimateStylizeCompression(
  preview: RasterImageLike,
  stylize: StylizeParamsData,
  fullOutWidth: number,
  fullOutHeight: number
): Promise<CompressionStats> {
  const pw = Math.max(1, preview.width);
  const ph = Math.max(1, preview.height);
  const fw = Math.max(1, Math.round(fullOutWidth));
  const fh = Math.max(1, Math.round(fullOutHeight));
  const areaRatio = (fw * fh) / (pw * ph);
  // When Pixel Scale > 1, full-res export scales block size proportionally (eff_scale = pixel_scale * res_scale),
  // keeping unique chunky blocks constant while duplicate Up-filtered zero rows grow sub-linearly.
  const idatScale =
    stylize.pixelScale > 1 ? Math.max(1, Math.pow(areaRatio, 0.25)) : areaRatio;
  const modeLabel = resolveStylizeModeLabel(stylize);

  const optPng = await tryEncodeOptimizedPngBytes(preview);
  if (optPng) {
    const channels = optPng.hasAlpha ? 4 : 3;
    const originalBytes = fw * fh * channels;
    const scaledCompressed = Math.round(
      optPng.headerBytes + optPng.idatBytes * idatScale
    );
    const compressedBytes = Math.min(originalBytes, Math.max(64, scaledCompressed));
    const savedBytes = Math.max(0, originalBytes - compressedBytes);
    const savedPercent = originalBytes > 0 ? (savedBytes / originalBytes) * 100 : 0;

    return {
      originalBytes,
      compressedBytes,
      savedBytes,
      savedPercent,
      modeLabel,
      detailLabel: optPng.detailLabel,
    };
  }

  // Fallback for >256-color stylized output (e.g. CMYK Comic Halftone or standalone Pixel Scale):
  // Measure PNG Sub-filtered RGB/RGBA scanlines compressed with zlib DEFLATE.
  const { data } = preview;
  const pixelCount = pw * ph;
  let hasAlpha = false;
  for (let i = 3; i < pixelCount * 4; i += 4) {
    if (data[i] < 255) {
      hasAlpha = true;
      break;
    }
  }

  const channels = hasAlpha ? 4 : 3;
  const rowBytes = pw * channels;
  const scanlines = new Uint8Array(ph * (1 + rowBytes));

  for (let y = 0; y < ph; y++) {
    const rowStart = y * (1 + rowBytes);
    scanlines[rowStart] = 1; // PNG Sub filter
    let dst = rowStart + 1;
    let prevR = 0;
    let prevG = 0;
    let prevB = 0;
    let prevA = 0;
    const rowPxStart = y * pw;

    for (let x = 0; x < pw; x++) {
      const off = (rowPxStart + x) * 4;
      const r = data[off];
      const g = data[off + 1];
      const b = data[off + 2];
      scanlines[dst++] = (r - prevR) & 0xff;
      scanlines[dst++] = (g - prevG) & 0xff;
      scanlines[dst++] = (b - prevB) & 0xff;
      prevR = r;
      prevG = g;
      prevB = b;
      if (hasAlpha) {
        const a = data[off + 3];
        scanlines[dst++] = (a - prevA) & 0xff;
        prevA = a;
      }
    }
  }

  const zlibData = await compressZlibDeflate(scanlines);
  const originalBytes = fw * fh * channels;
  const scaledCompressed = Math.round(57 + zlibData.length * idatScale);
  const compressedBytes = Math.min(originalBytes, Math.max(64, scaledCompressed));
  const savedBytes = Math.max(0, originalBytes - compressedBytes);
  const savedPercent = originalBytes > 0 ? (savedBytes / originalBytes) * 100 : 0;
  const detailLabel =
    stylize.halftoneMode === "cmyk" ? "CMYK Halftone PNG" : "Lossless PNG";

  return {
    originalBytes,
    compressedBytes,
    savedBytes,
    savedPercent,
    modeLabel,
    detailLabel,
  };
}
