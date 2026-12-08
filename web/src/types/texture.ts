export interface TextureParamsData {
  /** Edge-acutance sharpening amount in [0.0, 1.0] (0.0 = off) */
  sharpness: number;
  /** Unsharp mask Gaussian radius in [0.5, 3.0] px (1.0 = default) */
  sharpenRadius: number;
  /** High-frequency micro-detail emphasis in [0.0, 1.0] (0.25 = default) */
  sharpenDetail: number;
  /** Edge-gradient threshold protecting smooth areas in [0.0, 1.0] (0.0 = off) */
  sharpenMasking: number;
  /** Midtone local contrast in [-1.0, 1.0] (0.0 = neutral, + = punch, - = mist) */
  clarity: number;
  /** Vignette polarity & strength in [-1.0, 1.0] (-1.0 = white edges, +1.0 = black edges) */
  vignetteAmount: number;
  /** Inner clear-zone radius scale in [0.0, 1.0] (0.50 = default) */
  vignetteMidpoint: number;
  /** Transition feather smoothness in [0.0, 1.0] (0.60 = default) */
  vignetteFeather: number;
  /** Geometry shape in [-1.0, 1.0] (-1.0 = rectangular, 0.0 = oval, +1.0 = circular) */
  vignetteRoundness: number;
}

export const NEUTRAL_TEXTURE_PARAMS: Readonly<TextureParamsData> = Object.freeze({
  sharpness: 0,
  sharpenRadius: 1,
  sharpenDetail: 0.25,
  sharpenMasking: 0,
  clarity: 0,
  vignetteAmount: 0,
  vignetteMidpoint: 0.5,
  vignetteFeather: 0.6,
  vignetteRoundness: 0,
});

export function isNeutralTextureParams(t: TextureParamsData): boolean {
  const eps = 1e-4;
  return (
    Math.abs(t.sharpness) < eps &&
    Math.abs(t.clarity) < eps &&
    Math.abs(t.vignetteAmount) < eps
  );
}
