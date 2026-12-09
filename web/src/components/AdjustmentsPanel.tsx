import { Contrast, Palette, Sun } from "lucide-react";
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
    hint: "Photographic stops (2^EV) in physically linear RGB",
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
    hint: "Gentle midtone brightness shift protecting black and white endpoints",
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
    hint: "Recover bright headroom or boost specular highlights",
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
    hint: "Lift dark regions or deepen shadow contrast while preserving hue",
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
    hint: "Anchor the brightest tonal endpoint (+ pops highlights, − tames bright spots)",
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
    hint: "Set the darkest shadow floor (− deepens rich blacks, + creates soft faded lift)",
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
    hint: "Selectively boosts muted colors while protecting vivid hues and skin tones",
  },
  {
    key: "saturation",
    label: "Saturation",
    min: 0.0,
    max: 2.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.saturation,
    formatValue: (v) => `${Math.round(v * 100)}%`,
    hint: "Uniformly scales color intensity across every pixel (0% = monochrome)",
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
      <div className="h-10 px-4 border-b border-ink-800/70 flex items-center justify-between shrink-0">
        <span className="text-[11px] font-medium text-ink-400">
          Linear-RGB Tone, Color & Texture
        </span>
        <button
          type="button"
          disabled={disabled || !hasEdits}
          onClick={onResetSection}
          className="text-[11px] font-medium text-ink-400 hover:text-accent-400 transition-colors disabled:opacity-40 cursor-pointer"
        >
          Reset Adjustments
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        <section>
          <div className="flex items-center gap-1.5 mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
            <Sun className="w-3.5 h-3.5 text-ink-400" />
            <span>Light & Tone</span>
          </div>
          <div className="divide-y divide-ink-900/70">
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

        <section>
          <div className="flex items-center gap-1.5 mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-500">
            <Palette className="w-3.5 h-3.5 text-ink-400" />
            <span>Color & Chroma</span>
          </div>
          <div className="divide-y divide-ink-900/70">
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

            <div className="pt-3 pb-1">
              <div
                className={`flex items-center justify-between gap-3 p-2.5 rounded-xl border transition-colors ${
                  params.invert
                    ? "bg-accent-500/10 border-accent-500/40"
                    : "bg-ink-900/40 border-ink-800/80 hover:border-ink-700/80"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Contrast
                      className={`w-3.5 h-3.5 shrink-0 ${
                        params.invert ? "text-accent-400" : "text-ink-400"
                      }`}
                    />
                    <span className="text-xs font-medium text-ink-200">
                      Invert Colors
                    </span>
                    {params.invert && (
                      <span className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0" />
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={params.invert}
                  aria-label="Invert Colors"
                  disabled={disabled}
                  onClick={() => onChange("invert", !params.invert)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    params.invert
                      ? "bg-accent-500 border-accent-400"
                      : "bg-ink-800 border-ink-700"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                      params.invert
                        ? "translate-x-4 bg-ink-950"
                        : "translate-x-0.5 bg-ink-300"
                    }`}
                  />
                </button>
              </div>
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
