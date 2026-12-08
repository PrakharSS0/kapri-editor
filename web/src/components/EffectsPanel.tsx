import { CircleDot, Grid2x2 } from "lucide-react";
import { RangeSlider } from "./RangeSlider";
import {
  NEUTRAL_STYLIZE_PARAMS,
  type ColorSelectionMode,
  type DitherMode,
  type HalftoneMode,
  type StylizeParamsData,
} from "../types/stylize";

interface EffectsPanelProps {
  stylize: StylizeParamsData;
  hasEdits: boolean;
  disabled: boolean;
  onChange: <K extends keyof StylizeParamsData>(
    key: K,
    value: StylizeParamsData[K]
  ) => void;
  onResetParam: (key: keyof StylizeParamsData) => void;
  onResetSection: () => void;
}

const DITHER_MODES: {
  id: DitherMode;
  label: string;
  description: string;
}[] = [
  {
    id: "off",
    label: "Off",
    description: "Full continuous sRGB tones without spatial quantization",
  },
  {
    id: "bayer-4x4",
    label: "Bayer 4×4",
    description: "Compact 4×4 ordered threshold matrix for retro game palettes",
  },
  {
    id: "bayer-ordered",
    label: "Bayer-ordered",
    description: "Fine 8×8 Bayer threshold screen for smoother crosshatch gradients",
  },
  {
    id: "knoll",
    label: "Knoll",
    description: "Thomas Knoll pattern dithering across 64 luminance-sorted candidates",
  },
  {
    id: "floyd-steinberg",
    label: "Floyd–Steinberg",
    description: "100% forward error diffusion (7/16, 3/16, 5/16, 1/16) for smooth gradients",
  },
  {
    id: "atkinson",
    label: "Atkinson",
    description: "75% error diffusion (1/8 to 6 neighbors) for crisp classic Macintosh contrast",
  },
  {
    id: "jarvis-judice-ninke",
    label: "Jarvis–Judice–Ninke",
    description: "Wide 12-neighbor error diffusion (÷48) for soft, organic grain",
  },
  {
    id: "dizzy",
    label: "Dizzy",
    description: "Shuffled pixel traversal diffusing locally to unvisited neighbors (blue-noise feel)",
  },
];

const COLOR_SELECTION_MODES: {
  id: ColorSelectionMode;
  label: string;
  description: string;
}[] = [
  {
    id: "k-means",
    label: "K-means",
    description: "Balanced, perceptually distinct colors",
  },
  {
    id: "median-cut",
    label: "Median cut",
    description: "Favors the largest color areas",
  },
  {
    id: "popularity",
    label: "Popularity",
    description: "The image's exact most common colors",
  },
];

const HALFTONE_MODES: {
  id: HalftoneMode;
  label: string;
  description: string;
}[] = [
  {
    id: "off",
    label: "Off",
    description: "Original pixel grid without print dot screening",
  },
  {
    id: "monochrome",
    label: "Monochrome",
    description: "Rotated black-ink newspaper dot screen over white paper",
  },
  {
    id: "cmyk",
    label: "CMYK Comic",
    description: "Anti-moiré rosettes: C 15° · M 75° · Y 0° · K 45°",
  },
];

export function EffectsPanel({
  stylize,
  hasEdits,
  disabled,
  onChange,
  onResetParam,
  onResetSection,
}: EffectsPanelProps) {
  const activeDitherInfo =
    DITHER_MODES.find((m) => m.id === stylize.ditherMode) ?? DITHER_MODES[0];
  const activeHalftoneInfo =
    HALFTONE_MODES.find((m) => m.id === stylize.halftoneMode) ?? HALFTONE_MODES[0];

  const isDitherActive = stylize.ditherMode !== "off";
  const isOrderedOrKnoll =
    stylize.ditherMode === "bayer-4x4" ||
    stylize.ditherMode === "bayer-ordered" ||
    stylize.ditherMode === "knoll";
  const isPixelScaleActive = stylize.pixelScale > 1;
  const isHalftoneActive = stylize.halftoneMode !== "off";

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Sub-header Bar */}
      <div className="h-10 px-4 border-b border-zinc-800/70 flex items-center justify-between shrink-0">
        <span className="text-[11px] font-medium text-zinc-400">
          sRGB Dithering, Palette & Halftone
        </span>
        <button
          type="button"
          disabled={disabled || !hasEdits}
          onClick={onResetSection}
          className="text-[11px] font-medium text-zinc-400 hover:text-amber-400 transition-colors disabled:opacity-40 cursor-pointer"
        >
          Reset Effects
        </button>
      </div>

      {/* Scrollable Controls Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {/* 1. Spatial Dithering & Pixel Scale Section */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <Grid2x2 className="w-3.5 h-3.5 text-zinc-400" />
              <span>Dithering</span>
              {(isDitherActive || isPixelScaleActive) && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {DITHER_MODES.map((mode) => {
              const selected = stylize.ditherMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange("ditherMode", mode.id)}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate ${
                    selected
                      ? "bg-amber-500/15 border-amber-500/50 text-amber-300"
                      : "bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
                  }`}
                  title={mode.label}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>

          <p className="mt-2 text-[11px] text-zinc-500 leading-snug">
            {activeDitherInfo.description}
          </p>

          {isDitherActive && (
            <div className="mt-3 pt-3 border-t border-zinc-900 space-y-3">
              {/* Color Selection Method */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px] font-medium text-zinc-300">
                    Color Selection
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    How colors are picked from the image
                  </span>
                </div>

                {/* Picked Image Palette vs Monochrome Toggle */}
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-zinc-900 border border-zinc-800/80 mb-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChange("ditherMonochrome", false)}
                    className={`py-1 px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      !stylize.ditherMonochrome
                        ? "bg-zinc-800 text-amber-300"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Picked Palette
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChange("ditherMonochrome", true)}
                    className={`py-1 px-2 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                      stylize.ditherMonochrome
                        ? "bg-zinc-800 text-amber-300"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Monochrome
                  </button>
                </div>

                {!stylize.ditherMonochrome && (
                  <div className="space-y-1.5">
                    {COLOR_SELECTION_MODES.map((method) => {
                      const selected = stylize.colorSelection === method.id;
                      return (
                        <button
                          key={method.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => onChange("colorSelection", method.id)}
                          className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            selected
                              ? "bg-amber-500/10 border-amber-500/50"
                              : "bg-zinc-900/50 border-zinc-800/80 hover:border-zinc-700"
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span
                              className={`text-xs font-medium ${
                                selected ? "text-amber-300" : "text-zinc-200"
                              }`}
                            >
                              {method.label}
                            </span>
                            {selected && (
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                            )}
                          </div>
                          <p className="mt-0.5 text-[10px] text-zinc-500 leading-snug">
                            {method.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="divide-y divide-zinc-900/70">
                <RangeSlider
                  label="Number of Colors"
                  value={stylize.numColors}
                  min={2}
                  max={64}
                  step={1}
                  neutral={NEUTRAL_STYLIZE_PARAMS.numColors}
                  formatValue={(v) => `${Math.round(v)} colors`}
                  hint="Where the image is made only from picked colors"
                  disabled={disabled}
                  onChange={(val) => onChange("numColors", Math.round(val))}
                  onReset={() => onResetParam("numColors")}
                />

                {isOrderedOrKnoll && (
                  <RangeSlider
                    label="Spread"
                    value={stylize.ditherSpread}
                    min={0}
                    max={2}
                    step={0.05}
                    neutral={NEUTRAL_STYLIZE_PARAMS.ditherSpread}
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    hint="Ordered Bayer / Knoll pattern spread amplitude before palette quantization"
                    disabled={disabled}
                    onChange={(val) => onChange("ditherSpread", val)}
                    onReset={() => onResetParam("ditherSpread")}
                  />
                )}
              </div>
            </div>
          )}

          {/* Pixel Scale (works standalone or combined with any dithering mode) */}
          <div className="mt-2 pt-2 border-t border-zinc-900">
            <RangeSlider
              label="Pixel Scale"
              value={stylize.pixelScale}
              min={1}
              max={16}
              step={1}
              neutral={NEUTRAL_STYLIZE_PARAMS.pixelScale}
              formatValue={(v) => `${Math.round(v)}×`}
              hint="Make the pixels bigger for a chunkier look (Pixelation)"
              caption="1× sharp · 2×–16× chunky pixels"
              disabled={disabled}
              onChange={(val) => onChange("pixelScale", Math.round(val))}
              onReset={() => onResetParam("pixelScale")}
            />
          </div>
        </section>

        {/* 2. Print Halftone Section */}
        <section className="pt-2 border-t border-zinc-900">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <CircleDot className="w-3.5 h-3.5 text-zinc-400" />
              <span>Print Halftone</span>
              {isHalftoneActive && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {HALFTONE_MODES.map((mode) => {
              const selected = stylize.halftoneMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange("halftoneMode", mode.id)}
                  className={`py-1.5 px-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    selected
                      ? "bg-amber-500/15 border-amber-500/50 text-amber-300"
                      : "bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>

          <p className="mt-2 text-[11px] text-zinc-500 leading-snug">
            {activeHalftoneInfo.description}
          </p>

          {isHalftoneActive && (
            <div className="mt-2 pt-2 border-t border-zinc-900 divide-y divide-zinc-900/70">
              <RangeSlider
                label="Dot Size"
                value={stylize.halftoneCellSize}
                min={2}
                max={32}
                step={0.5}
                neutral={NEUTRAL_STYLIZE_PARAMS.halftoneCellSize}
                formatValue={(v) => `${v.toFixed(1)} px`}
                hint="Halftone dot grid cell pitch (scales proportionally on full-res export)"
                disabled={disabled}
                onChange={(val) => onChange("halftoneCellSize", val)}
                onReset={() => onResetParam("halftoneCellSize")}
              />
              <RangeSlider
                label="Screen Angle"
                value={stylize.halftoneAngle}
                min={0}
                max={90}
                step={1}
                neutral={NEUTRAL_STYLIZE_PARAMS.halftoneAngle}
                formatValue={(v) => `${Math.round(v)}°`}
                hint="Primary dot screen rotation angle (45° = classic newspaper print)"
                disabled={disabled}
                onChange={(val) => onChange("halftoneAngle", val)}
                onReset={() => onResetParam("halftoneAngle")}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
