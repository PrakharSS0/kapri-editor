import { RotateCcw } from "lucide-react";

export interface RangeSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  neutral: number;
  formatValue: (val: number) => string;
  hint: string;
  caption?: string;
  disabled: boolean;
  compact?: boolean;
  onChange: (val: number) => void;
  onReset: () => void;
}

export function RangeSlider({
  label,
  value,
  min,
  max,
  step,
  neutral,
  formatValue,
  hint,
  caption,
  disabled,
  compact = false,
  onChange,
  onReset,
}: RangeSliderProps) {
  const isModified = Math.abs(value - neutral) > 1e-4;
  const pct = ((value - min) / (max - min)) * 100;
  const neutralPct = ((neutral - min) / (max - min)) * 100;

  const fillLeft = Math.min(pct, neutralPct);
  const fillWidth = Math.abs(pct - neutralPct);

  return (
    <div className={compact ? "group py-1.5" : "group py-2"}>
      <div className="flex items-center justify-between mb-1.5">
        <button
          type="button"
          disabled={disabled}
          onDoubleClick={onReset}
          title={`${hint} (Double-click to reset)`}
          className={`flex items-center gap-1.5 font-medium text-zinc-300 group-hover:text-zinc-100 transition-colors cursor-pointer disabled:cursor-not-allowed ${
            compact ? "text-[11px]" : "text-xs"
          }`}
        >
          <span>{label}</span>
          {isModified && (
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
          )}
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`font-mono tabular-nums ${
              compact ? "text-[11px]" : "text-xs"
            } ${isModified ? "text-amber-300 font-medium" : "text-zinc-500"}`}
          >
            {formatValue(value)}
          </span>
          {isModified && (
            <button
              type="button"
              disabled={disabled}
              onClick={onReset}
              title={`Reset ${label}`}
              className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        <div
          className="pointer-events-none absolute h-1.5 rounded-full bg-amber-500/75"
          style={{
            left: `${fillLeft}%`,
            width: `${fillWidth}%`,
          }}
        />
        <div
          className="pointer-events-none absolute w-0.5 h-2.5 bg-zinc-600 rounded-full"
          style={{ left: `${neutralPct}%`, transform: "translateX(-50%)" }}
        />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onDoubleClick={onReset}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          aria-label={label}
          className="kapri-slider w-full bg-zinc-800 disabled:opacity-40"
        />
      </div>

      {caption && (
        <p className="mt-1 text-[10px] text-zinc-500 flex items-center justify-between">
          {caption}
        </p>
      )}
    </div>
  );
}
