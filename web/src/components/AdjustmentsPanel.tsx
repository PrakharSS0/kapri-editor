import { Sliders, Sun, Palette, RotateCcw } from "lucide-react";
import {
  NEUTRAL_EDIT_PARAMS,
  type EditParamsData,
} from "../types/editor";

interface AdjustmentsPanelProps {
  params: EditParamsData;
  disabled: boolean;
  onChange: <K extends keyof EditParamsData>(
    key: K,
    value: EditParamsData[K]
  ) => void;
  onResetParam: (key: keyof EditParamsData) => void;
  onResetAll: () => void;
}

interface SliderConfig {
  key: keyof EditParamsData;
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
];

const COLOR_SLIDERS: SliderConfig[] = [
  {
    key: "saturation",
    label: "Saturation",
    min: 0.0,
    max: 2.0,
    step: 0.01,
    neutral: NEUTRAL_EDIT_PARAMS.saturation,
    formatValue: (v) => `${Math.round(v * 100)}%`,
    hint: "Interpolate chroma against Rec. 709 linear luminance (0% = monochrome)",
  },
];

function SliderControl({
  config,
  value,
  disabled,
  onChange,
  onReset,
}: {
  config: SliderConfig;
  value: number;
  disabled: boolean;
  onChange: (val: number) => void;
  onReset: () => void;
}) {
  const isModified = Math.abs(value - config.neutral) > 1e-4;
  const pct = ((value - config.min) / (config.max - config.min)) * 100;
  const neutralPct =
    ((config.neutral - config.min) / (config.max - config.min)) * 100;

  const fillLeft = Math.min(pct, neutralPct);
  const fillWidth = Math.abs(pct - neutralPct);

  return (
    <div className="group py-2">
      <div className="flex items-center justify-between mb-1.5">
        <button
          type="button"
          disabled={disabled}
          onDoubleClick={onReset}
          title={`${config.hint} (Double-click to reset)`}
          className="flex items-center gap-1.5 text-xs font-medium text-zinc-300 group-hover:text-zinc-100 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <span>{config.label}</span>
          {isModified && (
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
          )}
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`text-xs font-mono tabular-nums ${
              isModified ? "text-amber-300 font-medium" : "text-zinc-500"
            }`}
          >
            {config.formatValue(value)}
          </span>
          {isModified && (
            <button
              type="button"
              disabled={disabled}
              onClick={onReset}
              title={`Reset ${config.label}`}
              className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        {/* Bidirectional active track fill anchored at neutral midpoint */}
        <div
          className="pointer-events-none absolute h-1.5 rounded-full bg-amber-500/75"
          style={{
            left: `${fillLeft}%`,
            width: `${fillWidth}%`,
          }}
        />
        {/* Neutral tick marker */}
        <div
          className="pointer-events-none absolute w-0.5 h-2.5 bg-zinc-600 rounded-full"
          style={{ left: `${neutralPct}%`, transform: "translateX(-50%)" }}
        />
        <input
          type="range"
          min={config.min}
          max={config.max}
          step={config.step}
          value={value}
          disabled={disabled}
          onDoubleClick={onReset}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          aria-label={config.label}
          className="kapri-slider w-full bg-zinc-800 disabled:opacity-40"
        />
      </div>
    </div>
  );
}

export function AdjustmentsPanel({
  params,
  disabled,
  onChange,
  onResetParam,
  onResetAll,
}: AdjustmentsPanelProps) {
  return (
    <aside className="w-full lg:w-80 shrink-0 border-t lg:border-t-0 lg:border-l border-zinc-800/80 bg-zinc-950 flex flex-col max-h-[42vh] lg:max-h-none">
      {/* Panel Header */}
      <div className="h-11 px-4 border-b border-zinc-800/80 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
          <Sliders className="w-3.5 h-3.5 text-amber-400" />
          <span>Basic Adjustments</span>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={onResetAll}
          className="text-[11px] font-medium text-zinc-400 hover:text-amber-400 transition-colors disabled:opacity-40 cursor-pointer"
        >
          Reset All
        </button>
      </div>

      {/* Scrollable Sliders Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {/* Tone Section */}
        <section>
          <div className="flex items-center gap-1.5 mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            <Sun className="w-3.5 h-3.5 text-zinc-400" />
            <span>Light & Tone</span>
          </div>
          <div className="divide-y divide-zinc-900/70">
            {TONE_SLIDERS.map((cfg) => (
              <SliderControl
                key={cfg.key}
                config={cfg}
                value={params[cfg.key]}
                disabled={disabled}
                onChange={(val) => onChange(cfg.key, val)}
                onReset={() => onResetParam(cfg.key)}
              />
            ))}
          </div>
        </section>

        {/* Color Section */}
        <section>
          <div className="flex items-center gap-1.5 mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            <Palette className="w-3.5 h-3.5 text-zinc-400" />
            <span>Color & Chroma</span>
          </div>
          <div className="divide-y divide-zinc-900/70">
            {COLOR_SLIDERS.map((cfg) => (
              <SliderControl
                key={cfg.key}
                config={cfg}
                value={params[cfg.key]}
                disabled={disabled}
                onChange={(val) => onChange(cfg.key, val)}
                onReset={() => onResetParam(cfg.key)}
              />
            ))}
          </div>
        </section>
      </div>

      {/* Footer Tip */}
      <div className="px-4 py-2.5 border-t border-zinc-900 bg-zinc-950/80 text-[11px] text-zinc-500 flex items-center justify-between shrink-0">
        <span>Double-click any slider to reset</span>
        <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-mono text-[10px] text-zinc-400">
          Hold \
        </kbd>
      </div>
    </aside>
  );
}
