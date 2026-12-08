export type DitherMode =
  | "off"
  | "bayer-4x4"
  | "bayer-ordered"
  | "knoll"
  | "floyd-steinberg"
  | "atkinson"
  | "jarvis-judice-ninke"
  | "dizzy";

export type ColorSelectionMode = "k-means" | "median-cut" | "popularity";
export type HalftoneMode = "off" | "monochrome" | "cmyk";

export interface StylizeParamsData {
  /** Spatial dithering algorithm ("off" = disabled) */
  ditherMode: DitherMode;
  /** How colors are picked from the image */
  colorSelection: ColorSelectionMode;
  /** True = evenly spaced monochrome shades; False = picked image palette */
  ditherMonochrome: boolean;
  /** Number of picked/quantized palette colors in [2..64] */
  numColors: number;
  /** Ordered Bayer / Knoll pattern spread in [0.0..2.0] */
  ditherSpread: number;
  /** Chunky pixelation block scale in [1..16] (1 = native sharp pixels) */
  pixelScale: number;
  /** Print halftone dot screen mode ("off" = disabled) */
  halftoneMode: HalftoneMode;
  /** Halftone cell pitch in preview pixels [2.0..32.0] */
  halftoneCellSize: number;
  /** Primary screen angle in degrees [0.0..90.0] (45 deg = classic newspaper) */
  halftoneAngle: number;
}

export const NEUTRAL_STYLIZE_PARAMS: Readonly<StylizeParamsData> = Object.freeze({
  ditherMode: "off",
  colorSelection: "k-means",
  ditherMonochrome: false,
  numColors: 8,
  ditherSpread: 1.0,
  pixelScale: 1,
  halftoneMode: "off",
  halftoneCellSize: 8.0,
  halftoneAngle: 45.0,
});

export function isNeutralStylizeParams(s: StylizeParamsData): boolean {
  return s.ditherMode === "off" && s.halftoneMode === "off" && s.pixelScale <= 1;
}

export function ditherModeToCode(mode: DitherMode): number {
  switch (mode) {
    case "off":
      return 0;
    case "bayer-4x4":
      return 1;
    case "bayer-ordered":
      return 2;
    case "knoll":
      return 3;
    case "floyd-steinberg":
      return 4;
    case "atkinson":
      return 5;
    case "jarvis-judice-ninke":
      return 6;
    case "dizzy":
      return 7;
  }
}

export function colorSelectionToCode(method: ColorSelectionMode): number {
  switch (method) {
    case "k-means":
      return 0;
    case "median-cut":
      return 1;
    case "popularity":
      return 2;
  }
}

export function halftoneModeToCode(mode: HalftoneMode): number {
  switch (mode) {
    case "off":
      return 0;
    case "monochrome":
      return 1;
    case "cmyk":
      return 2;
  }
}
