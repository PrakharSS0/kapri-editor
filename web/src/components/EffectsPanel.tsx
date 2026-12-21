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
}[] = [
  { id: "off", label: "Off" },
  { id: "bayer-4x4", label: "Bayer 4×4" },
  { id: "bayer-ordered", label: "Bayer 8×8" },
  { id: "knoll", label: "Knoll" },
  { id: "floyd-steinberg", label: "Floyd–Steinberg" },
  { id: "atkinson", label: "Atkinson" },
  { id: "jarvis-judice-ninke", label: "Jarvis–Judice–Ninke" },
  { id: "dizzy", label: "Dizzy" },
];

const COLOR_SELECTION_MODES: {
  id: ColorSelectionMode;
  label: string;
}[] = [
  { id: "k-means", label: "K-means" },
  { id: "median-cut", label: "Median cut" },
  { id: "popularity", label: "Popularity" },
];

const HALFTONE_MODES: {
  id: HalftoneMode;
  label: string;
}[] = [
  { id: "off", label: "Off" },
  { id: "monochrome", label: "Monochrome" },
  { id: "cmyk", label: "CMYK" },
];

export function EffectsPanel({
  stylize,
  hasEdits,
  disabled,
  onChange,
  onResetParam,
  onResetSection,
}: EffectsPanelProps) {
  const isDitherActive = stylize.ditherMode !== "off";
  const isOrderedOrKnoll =
    stylize.ditherMode === "bayer-4x4" ||
    stylize.ditherMode === "bayer-ordered" ||
    stylize.ditherMode === "knoll";
  const isPixelScaleActive = stylize.pixelScale > 1;
  const isHalftoneActive = stylize.halftoneMode !== "off";

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-9 px-3.5 border-b border-ink-800 flex items-center justify-between shrink-0">
        <span className="text-xs font-medium text-ink-300">Effects</span>
        <button
          type="button"
          disabled={disabled || !hasEdits}
          onClick={onResetSection}
          className="retro-btn px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-35"
        >
          Reset
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-4">
        <section>
          <div className="flex items-center gap-1.5 mb-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
              Dithering
            </h3>
            {(isDitherActive || isPixelScaleActive) && (
              <span className="w-1.5 h-1.5 bg-white inline-block" />
            )}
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
                  className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed truncate ${
                    selected ? "retro-btn-active font-semibold" : "retro-btn"
                  }`}
                  title={mode.label}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>

          {isDitherActive && (
            <div className="mt-3 pt-3 border-t border-ink-800 space-y-3">
              <div>
                <div className="mb-1.5 text-xs font-medium text-ink-300">
                  Palette
                </div>

                <div className="grid grid-cols-2 gap-1.5 mb-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChange("ditherMonochrome", false)}
                    className={`py-1.5 px-2 text-xs font-medium cursor-pointer ${
                      !stylize.ditherMonochrome
                        ? "retro-btn-active font-semibold"
                        : "retro-btn"
                    }`}
                  >
                    Image Palette
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChange("ditherMonochrome", true)}
                    className={`py-1.5 px-2 text-xs font-medium cursor-pointer ${
                      stylize.ditherMonochrome
                        ? "retro-btn-active font-semibold"
                        : "retro-btn"
                    }`}
                  >
                    Monochrome
                  </button>
                </div>

                {!stylize.ditherMonochrome && (
                  <div className="grid grid-cols-3 gap-1">
                    {COLOR_SELECTION_MODES.map((method) => {
                      const selected = stylize.colorSelection === method.id;
                      return (
                        <button
                          key={method.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => onChange("colorSelection", method.id)}
                          className={`py-1.5 px-1.5 text-[11px] font-medium cursor-pointer truncate disabled:opacity-40 ${
                            selected
                              ? "retro-btn-active font-semibold"
                              : "retro-btn"
                          }`}
                        >
                          {method.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <RangeSlider
                  label="Colors"
                  value={stylize.numColors}
                  min={2}
                  max={64}
                  step={1}
                  neutral={NEUTRAL_STYLIZE_PARAMS.numColors}
                  formatValue={(v) => `${Math.round(v)}`}
                  hint="Number of quantized palette colors"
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
                    hint="Pattern spread amplitude before quantization"
                    disabled={disabled}
                    onChange={(val) => onChange("ditherSpread", val)}
                    onReset={() => onResetParam("ditherSpread")}
                  />
                )}
              </div>
            </div>
          )}

          <div className="mt-2.5 pt-2.5 border-t border-ink-800">
            <RangeSlider
              label="Pixel Scale"
              value={stylize.pixelScale}
              min={1}
              max={16}
              step={1}
              neutral={NEUTRAL_STYLIZE_PARAMS.pixelScale}
              formatValue={(v) => `${Math.round(v)}×`}
              hint="Pixel block size"
              disabled={disabled}
              onChange={(val) => onChange("pixelScale", Math.round(val))}
              onReset={() => onResetParam("pixelScale")}
            />
          </div>
        </section>

        <section className="pt-3.5 border-t border-ink-800">
          <div className="flex items-center gap-1.5 mb-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
              Halftone
            </h3>
            {isHalftoneActive && (
              <span className="w-1.5 h-1.5 bg-white inline-block" />
            )}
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
                  className={`py-1.5 px-1.5 text-xs font-medium cursor-pointer truncate disabled:opacity-40 disabled:cursor-not-allowed ${
                    selected ? "retro-btn-active font-semibold" : "retro-btn"
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>

          {isHalftoneActive && (
            <div className="mt-2.5 pt-2.5 border-t border-ink-800">
              <RangeSlider
                label="Dot Size"
                value={stylize.halftoneCellSize}
                min={2}
                max={32}
                step={0.5}
                neutral={NEUTRAL_STYLIZE_PARAMS.halftoneCellSize}
                formatValue={(v) => `${v.toFixed(1)} px`}
                hint="Halftone dot grid cell pitch"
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
                hint="Primary dot screen rotation angle"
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
