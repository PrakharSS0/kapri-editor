export type BlendMode =
  | "normal"
  | "darken"
  | "multiply"
  | "color-burn"
  | "linear-burn"
  | "subtract"
  | "lighten"
  | "screen"
  | "color-dodge"
  | "glow-dodge"
  | "add"
  | "add-glow"
  | "overlay"
  | "soft-light"
  | "hard-light"
  | "difference"
  | "vivid-light"
  | "linear-light"
  | "pin-light"
  | "hard-mix"
  | "exclusion"
  | "darker-color"
  | "lighter-color"
  | "divide"
  | "hue"
  | "saturation"
  | "color"
  | "brightness";

export type BlendModeCategory =
  | "normal"
  | "darken"
  | "lighten"
  | "contrast"
  | "comparative"
  | "component";

export interface BlendModeOption {
  id: BlendMode;
  code: number;
  label: string;
  category: BlendModeCategory;
  description: string;
}

export interface BlendModeGroup {
  id: BlendModeCategory;
  label: string;
  modes: readonly BlendModeOption[];
}

export const DEFAULT_BLEND_MODE: BlendMode = "normal";

/**
 * Complete Clip Studio Paint layer blending modes in official Layer Palette order,
 * grouped by tonal/compositing behavior (`Normal`, `Darken`, `Lighten & Glow`,
 * `Contrast`, `Comparative`, and `Component`).
 */
export const BLEND_MODE_GROUPS: readonly BlendModeGroup[] = Object.freeze([
  {
    id: "normal",
    label: "Standard",
    modes: [
      {
        id: "normal",
        code: 0,
        label: "Normal",
        category: "normal",
        description: "Standard alpha compositing directly over underlying layers",
      },
    ],
  },
  {
    id: "darken",
    label: "Darken & Shadow",
    modes: [
      {
        id: "darken",
        code: 1,
        label: "Darken",
        category: "darken",
        description: "Compares base and blend RGB channels and keeps the darker tone",
      },
      {
        id: "multiply",
        code: 2,
        label: "Multiply",
        category: "darken",
        description: "Multiplies colors to deepen tones — ideal for cel & soft shadows",
      },
      {
        id: "color-burn",
        code: 3,
        label: "Color Burn",
        category: "darken",
        description: "Darkens base tones with heightened contrast and rich shadow saturation",
      },
      {
        id: "linear-burn",
        code: 4,
        label: "Linear Burn",
        category: "darken",
        description: "Decreases brightness linearly for deeper shadows than Multiply",
      },
      {
        id: "subtract",
        code: 5,
        label: "Subtract",
        category: "darken",
        description: "Subtracts blend RGB values from the base layer for bold dark accents",
      },
    ],
  },
  {
    id: "lighten",
    label: "Lighten & Glow",
    modes: [
      {
        id: "lighten",
        code: 6,
        label: "Lighten",
        category: "lighten",
        description: "Compares base and blend RGB channels and keeps the brighter tone",
      },
      {
        id: "screen",
        code: 7,
        label: "Screen",
        category: "lighten",
        description: "Inverts, multiplies, and re-inverts for airy highlights and haze",
      },
      {
        id: "color-dodge",
        code: 8,
        label: "Color Dodge",
        category: "lighten",
        description: "Brightens base colors and sharpens specular midtone highlights",
      },
      {
        id: "glow-dodge",
        code: 9,
        label: "Glow Dodge",
        category: "lighten",
        description: "Clip Studio vivid glow dodge — intensifies translucent highlight edges",
      },
      {
        id: "add",
        code: 10,
        label: "Add",
        category: "lighten",
        description: "Adds base and blend RGB values linearly for bright illumination",
      },
      {
        id: "add-glow",
        code: 11,
        label: "Add (Glow)",
        category: "lighten",
        description: "Clip Studio luminous addition — strong glow even at lower opacity",
      },
    ],
  },
  {
    id: "contrast",
    label: "Contrast & Lighting",
    modes: [
      {
        id: "overlay",
        code: 12,
        label: "Overlay",
        category: "contrast",
        description: "Multiplies darks and screens lights based on underlying brightness",
      },
      {
        id: "soft-light",
        code: 13,
        label: "Soft Light",
        category: "contrast",
        description: "Gentle diffused lighting — subtle ambient warmth, shadows, and color wash",
      },
      {
        id: "hard-light",
        code: 14,
        label: "Hard Light",
        category: "contrast",
        description: "Punchy directional lighting driven by the blend layer's brightness",
      },
      {
        id: "vivid-light",
        code: 16,
        label: "Vivid Light",
        category: "contrast",
        description: "Combines Color Burn and Color Dodge for hyper-saturated contrast",
      },
      {
        id: "linear-light",
        code: 17,
        label: "Linear Light",
        category: "contrast",
        description: "Combines Linear Burn and Linear Dodge around 50% neutral gray",
      },
      {
        id: "pin-light",
        code: 18,
        label: "Pin Light",
        category: "contrast",
        description: "Selectively replaces darks or lights depending on 50% gray threshold",
      },
      {
        id: "hard-mix",
        code: 19,
        label: "Hard Mix",
        category: "contrast",
        description: "Posterizes channels to extreme primary RGB/CMY, black, and white",
      },
    ],
  },
  {
    id: "comparative",
    label: "Comparative",
    modes: [
      {
        id: "difference",
        code: 15,
        label: "Difference",
        category: "comparative",
        description: "Absolute difference between layers — white inverts, black is neutral",
      },
      {
        id: "exclusion",
        code: 20,
        label: "Exclusion",
        category: "comparative",
        description: "Softer, lower-contrast inversion than Difference across midtones",
      },
      {
        id: "darker-color",
        code: 21,
        label: "Darker Color",
        category: "comparative",
        description: "Keeps the entire RGB pixel with lower overall perceptual luminance",
      },
      {
        id: "lighter-color",
        code: 22,
        label: "Lighter Color",
        category: "comparative",
        description: "Keeps the entire RGB pixel with higher overall perceptual luminance",
      },
      {
        id: "divide",
        code: 23,
        label: "Divide",
        category: "comparative",
        description: "Divides base color by blend color for bright color-cast removal or tint",
      },
    ],
  },
  {
    id: "component",
    label: "Color Component",
    modes: [
      {
        id: "hue",
        code: 24,
        label: "Hue",
        category: "component",
        description: "Applies the blend layer's hue while keeping base saturation & brightness",
      },
      {
        id: "saturation",
        code: 25,
        label: "Saturation",
        category: "component",
        description: "Applies the blend layer's chroma while keeping base hue & brightness",
      },
      {
        id: "color",
        code: 26,
        label: "Color",
        category: "component",
        description: "Applies blend hue & saturation over base luminosity — great for colorizing",
      },
      {
        id: "brightness",
        code: 27,
        label: "Brightness",
        category: "component",
        description: "Applies blend luminosity while preserving the base layer's hue & saturation",
      },
    ],
  },
]);

export const BLEND_MODE_OPTIONS: readonly BlendModeOption[] = Object.freeze(
  BLEND_MODE_GROUPS.flatMap((g) => g.modes)
);

const OPTION_BY_ID = new Map<BlendMode, BlendModeOption>(
  BLEND_MODE_OPTIONS.map((opt) => [opt.id, opt])
);

const OPTION_BY_CODE = new Map<number, BlendModeOption>(
  BLEND_MODE_OPTIONS.map((opt) => [opt.code, opt])
);

export function getBlendModeOption(mode: BlendMode): BlendModeOption {
  return OPTION_BY_ID.get(mode) ?? BLEND_MODE_OPTIONS[0];
}

export function blendModeToCode(mode: BlendMode): number {
  return OPTION_BY_ID.get(mode)?.code ?? 0;
}

export function codeToBlendMode(code: number): BlendMode {
  return OPTION_BY_CODE.get(code)?.id ?? "normal";
}
