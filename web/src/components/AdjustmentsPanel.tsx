import { RangeSlider } from "./RangeSlider";
import { TextureSection } from "./TextureSection";
import {
  NEUTRAL_EDIT_PARAMS,
  type EditParamsData,
} from "../types/editor";
import type { TextureParamsData } from "../types/texture";

interface AdjustmentsPanelProps {
  params: EditParamsData;
  texture: TextureParamsData;
  hasEdits: boolean;
  disabled: boolean;
  onChange: <K extends keyof EditParamsData>(
    key: K,
    value: EditParamsData[K]
  ) => void;
  onResetParam: (key: keyof EditParamsData) => void;
  onChangeTexture: <K extends keyof TextureParamsData>(
    key: K,
    value: TextureParamsData[K]
  ) => void;
  onResetTexture: (key: keyof TextureParamsData) => void;
  onResetSection: () => void;
}

type NumericParamKey = Exclude<keyof EditParamsData, "invert">;

interface SliderConfig {
  key: NumericParamKey;
  label: string;
  min: number;
  max: number;
  step: number;
  neutral: number;
  formatValue: (val: number) => string;
  hint: string;
}

const TONE_SLIDERS: SliderConfig[] = [
  {
    key: "exposureEv",
    label: "Exposure",
    min: -3.0,
    max: 3.0,
    step: 0.02,
    neutral: NEUTRAL_EDIT_PARAMS.exposureEv,
    formatValue: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} EV`,
    hint: "Photographic stops (2^EV) in linear RGB",
  },
  {
    key: "brightness",
    label: "Brightness",
    min: -0.15,
    max: 0.15,
    step: 0.003,
    neutral: NEUTRAL_EDIT_PARAMS.brightness,
    formatValue: (v) => {
      const scaled = Math.round((v / 0.15) * 100);
      return `${scaled > 0 ? "+" : ""}${scaled}`;
    },
    hint: "Midtone brightness shift preserving black and white endpoints",
  },
  {
    key: "highlights",
    label: "Highlights",
    min: -1.0,
    max: 1.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.highlights,
    formatValue: (v) => {
      const scaled = Math.round(v * 100);
      return `${scaled > 0 ? "+" : ""}${scaled}`;
    },
    hint: "Recover bright headroom or boost highlights",
  },
  {
    key: "shadows",
    label: "Shadows",
    min: -1.0,
    max: 1.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.shadows,
    formatValue: (v) => {
      const scaled = Math.round(v * 100);
      return `${scaled > 0 ? "+" : ""}${scaled}`;
    },
    hint: "Lift dark regions or deepen shadow contrast",
  },
  {
    key: "whites",
    label: "Whites",
    min: -1.0,
    max: 1.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.whites,
    formatValue: (v) => {
      const scaled = Math.round(v * 100);
      return `${scaled > 0 ? "+" : ""}${scaled}`;
    },
    hint: "Adjust upper white point",
  },
  {
    key: "blacks",
    label: "Blacks",
    min: -1.0,
    max: 1.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.blacks,
    formatValue: (v) => {
      const scaled = Math.round(v * 100);
      return `${scaled > 0 ? "+" : ""}${scaled}`;
    },
    hint: "Adjust lower black point",
  },
];

const COLOR_SLIDERS: SliderConfig[] = [
  {
    key: "vibrance",
    label: "Vibrance",
    min: -1.0,
    max: 1.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.vibrance,
    formatValue: (v) => {
      const scaled = Math.round(v * 100);
      return `${scaled > 0 ? "+" : ""}${scaled}`;
    },
    hint: "Boost muted colors while protecting saturated tones",
  },
  {
    key: "saturation",
    label: "Saturation",
    min: 0.0,
    max: 2.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.saturation,
    formatValue: (v) => `${Math.round(v * 100)}%`,
    hint: "Uniform color intensity across all pixels",
  },
];

export function AdjustmentsPanel({
  params,
  texture,
  hasEdits,
  disabled,
  onChange,
  onResetParam,
  onChangeTexture,
  onResetTexture,
  onResetSection,
}: AdjustmentsPanelProps) {
  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-9 px-3.5 border-b border-ink-800 flex items-center justify-between shrink-0">
        <span className="text-xs font-medium text-ink-300">Adjustments</span>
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
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Light &amp; Tone
          </h3>
          <div>
            {TONE_SLIDERS.map((cfg) => (
              <RangeSlider
                key={cfg.key}
                label={cfg.label}
                min={cfg.min}
                max={cfg.max}
                step={cfg.step}
                neutral={cfg.neutral}
                formatValue={cfg.formatValue}
                hint={cfg.hint}
                value={params[cfg.key]}
                disabled={disabled}
                onChange={(val) => onChange(cfg.key, val)}
                onReset={() => onResetParam(cfg.key)}
              />
            ))}
          </div>
        </section>

        <section className="pt-3.5 border-t border-ink-800">
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Color
          </h3>
          <div>
            {COLOR_SLIDERS.map((cfg) => (
              <RangeSlider
                key={cfg.key}
                label={cfg.label}
                min={cfg.min}
                max={cfg.max}
                step={cfg.step}
                neutral={cfg.neutral}
                formatValue={cfg.formatValue}
                hint={cfg.hint}
                value={params[cfg.key]}
                disabled={disabled}
                onChange={(val) => onChange(cfg.key, val)}
                onReset={() => onResetParam(cfg.key)}
              />
            ))}

            <div className="pt-2.5 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink-200">
                Invert Colors
              </span>

              <button
                type="button"
                role="switch"
                aria-checked={params.invert}
                aria-label="Invert Colors"
                disabled={disabled}
                onClick={() => onChange("invert", !params.invert)}
                className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  params.invert ? "retro-btn-active font-semibold" : "retro-btn"
                }`}
              >
                {params.invert ? "On" : "Off"}
              </button>
            </div>
          </div>
        </section>

        <TextureSection
          texture={texture}
          disabled={disabled}
          onChange={onChangeTexture}
          onReset={onResetTexture}
        />
      </div>
    </div>
  );
}
