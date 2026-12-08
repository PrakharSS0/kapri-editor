import { useState } from "react";
import {
  Check,
  Crop,
  Eye,
  Move,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  CROP_PRESETS,
  isNeutralCropParams,
  parseCustomAspectRatio,
  type CropParamsData,
  type CropPresetId,
  type CropTransformKey,
} from "../types/crop";

interface CropPanelProps {
  crop: CropParamsData;
  activePreset: CropPresetId;
  customRatioLabel: string;
  croppedDimensions: { width: number; height: number };
  previewCropped: boolean;
  disabled: boolean;
  onSelectPreset: (preset: CropPresetId) => void;
  onApplyCustomRatio: (ratio: number, label: string) => void;
  onSetPreviewCropped: (enabled: boolean) => void;
  onChangeTransform: <K extends CropTransformKey>(
    key: K,
    value: CropParamsData[K]
  ) => void;
  onStepRotation90: (deltaDeg: -90 | 90) => void;
  onResetCrop: () => void;
}

function TransformSlider({
  label,
  value,
  min,
  max,
  step,
  neutral,
  formatValue,
  hint,
  disabled,
  onChange,
  onReset,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  neutral: number;
  formatValue: (v: number) => string;
  hint: string;
  disabled: boolean;
  onChange: (val: number) => void;
  onReset: () => void;
}) {
  const isModified = Math.abs(value - neutral) > 1e-4;
  const pct = ((value - min) / (max - min)) * 100;
  const neutralPct = ((neutral - min) / (max - min)) * 100;
  const fillLeft = Math.min(pct, neutralPct);
  const fillWidth = Math.abs(pct - neutralPct);

  return (
    <div className="group py-2">
      <div className="flex items-center justify-between mb-1.5">
        <button
          type="button"
          disabled={disabled}
          onDoubleClick={onReset}
          title={`${hint} (Double-click to reset)`}
          className="flex items-center gap-1.5 text-xs font-medium text-zinc-300 group-hover:text-zinc-100 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <span>{label}</span>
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
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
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
    </div>
  );
}

export function CropPanel({
  crop,
  activePreset,
  customRatioLabel,
  croppedDimensions,
  previewCropped,
  disabled,
  onSelectPreset,
  onApplyCustomRatio,
  onSetPreviewCropped,
  onChangeTransform,
  onStepRotation90,
  onResetCrop,
}: CropPanelProps) {
  const [customInput, setCustomInput] = useState("");
  const [customError, setCustomError] = useState<string | null>(null);

  const hasCropChanges = !isNeutralCropParams(crop);

  const handlePresetClick = (presetId: CropPresetId) => {
    setCustomError(null);
    onSelectPreset(presetId);
  };

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCustomAspectRatio(customInput);
    if (!parsed.ok) {
      setCustomError(parsed.error);
      return;
    }
    setCustomError(null);
    setCustomInput(parsed.label);
    onApplyCustomRatio(parsed.ratio, parsed.label);
  };

  const stepZoomZ = (deltaZ: number) => {
    const next = Math.min(1, Math.max(-1, Number((crop.translateZ + deltaZ).toFixed(2))));
    onChangeTransform("translateZ", next);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Sub-header Bar */}
      <div className="h-10 px-4 border-b border-zinc-800/70 flex items-center justify-between shrink-0">
        <span className="text-[11px] font-mono text-zinc-400">
          Output: {croppedDimensions.width} × {croppedDimensions.height} px
        </span>
        <button
          type="button"
          disabled={disabled || !hasCropChanges}
          onClick={onResetCrop}
          className="text-[11px] font-medium text-zinc-400 hover:text-amber-400 transition-colors disabled:opacity-40 cursor-pointer"
        >
          Reset Crop
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {/* 1. Cropping & Aspect Ratio Presets */}
        <section>
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <Crop className="w-3.5 h-3.5 text-zinc-400" />
              <span>Aspect Ratio</span>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {CROP_PRESETS.map((preset) => {
              const isSelected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handlePresetClick(preset.id)}
                  className={`py-2 px-1.5 rounded-xl border text-center transition-all cursor-pointer disabled:opacity-40 ${
                    isSelected
                      ? "bg-amber-500/15 border-amber-500 text-amber-300 shadow-xs"
                      : "bg-zinc-900/60 border-zinc-800 hover:border-zinc-700 text-zinc-300"
                  }`}
                >
                  <div className="text-xs font-semibold leading-tight">
                    {preset.label}
                  </div>
                  <div className="text-[9px] text-zinc-500 mt-0.5 truncate">
                    {preset.sublabel}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Custom Ratio Input (e.g. 1:2, 21:9, 2.39:1) */}
          <form onSubmit={handleApplyCustom} className="mt-3">
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="kapri-custom-ratio"
                className="text-[11px] font-medium text-zinc-400"
              >
                Custom Ratio
              </label>
              {activePreset === "custom" && customRatioLabel && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-[10px] font-mono text-amber-300">
                  Active {customRatioLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                id="kapri-custom-ratio"
                type="text"
                value={customInput}
                disabled={disabled}
                onChange={(e) => {
                  setCustomInput(e.target.value);
                  if (customError) setCustomError(null);
                }}
                placeholder="e.g. 1:2 or 21:9"
                aria-label="Custom aspect ratio"
                className={`flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-zinc-900 border text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:outline-none transition-colors disabled:opacity-40 ${
                  customError
                    ? "border-red-500/70 focus:border-red-400"
                    : activePreset === "custom"
                      ? "border-amber-500/70 focus:border-amber-400"
                      : "border-zinc-800 focus:border-amber-500"
                }`}
              />
              <button
                type="submit"
                disabled={disabled || !customInput.trim()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-zinc-800 hover:bg-amber-500 hover:text-zinc-950 text-zinc-200 border border-zinc-700 hover:border-amber-400 transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Apply</span>
              </button>
            </div>

            {customError && (
              <p role="alert" className="mt-1 text-[10px] text-red-400">
                {customError}
              </p>
            )}
          </form>

          {/* Toggle between Interactive Framing Overlay vs Isolated Cropped View */}
          <div className="mt-3 flex items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-900/40 border border-zinc-800/80">
            <div className="flex items-center gap-2 min-w-0">
              <Eye className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-zinc-200">
                  Preview Isolated Crop
                </div>
                <div className="text-[10px] text-zinc-500">
                  Hide outer handles to inspect trimmed frame
                </div>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={previewCropped}
              disabled={disabled}
              onClick={() => onSetPreviewCropped(!previewCropped)}
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 ${
                previewCropped
                  ? "bg-amber-500 border-amber-400"
                  : "bg-zinc-800 border-zinc-700"
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                  previewCropped
                    ? "translate-x-4 bg-zinc-950"
                    : "translate-x-0.5 bg-zinc-300"
                }`}
              />
            </button>
          </div>
        </section>

        {/* 2. Rotation (About Central Point) */}
        <section>
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <RotateCw className="w-3.5 h-3.5 text-zinc-400" />
              <span>Central Rotation</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onStepRotation90(-90)}
                title="Rotate 90° counter-clockwise around center"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] font-medium text-zinc-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <RotateCcw className="w-3 h-3" />
                <span>-90°</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onStepRotation90(90)}
                title="Rotate 90° clockwise around center"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] font-medium text-zinc-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <RotateCw className="w-3 h-3" />
                <span>+90°</span>
              </button>
            </div>
          </div>

          <TransformSlider
            label="Angle"
            value={crop.rotationDeg}
            min={-180}
            max={180}
            step={0.5}
            neutral={0}
            formatValue={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}°`}
            hint="Rotate image around its central pivot point"
            disabled={disabled}
            onChange={(val) => onChangeTransform("rotationDeg", val)}
            onReset={() => onChangeTransform("rotationDeg", 0)}
          />
        </section>

        {/* 3. Planar Translation (2D Image Plane X & Y) */}
        <section>
          <div className="flex items-center gap-1.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            <Move className="w-3.5 h-3.5 text-zinc-400" />
            <span>Planar Translation</span>
          </div>

          <div className="divide-y divide-zinc-900/70">
            <TransformSlider
              label="Horizontal (X)"
              value={crop.translateX}
              min={-1}
              max={1}
              step={0.01}
              neutral={0}
              formatValue={(v) => {
                const pct = Math.round(v * 100);
                return `${pct > 0 ? "+" : ""}${pct}%`;
              }}
              hint="Translate image horizontally along the X axis"
              disabled={disabled}
              onChange={(val) => onChangeTransform("translateX", val)}
              onReset={() => onChangeTransform("translateX", 0)}
            />

            <TransformSlider
              label="Vertical (Y)"
              value={crop.translateY}
              min={-1}
              max={1}
              step={0.01}
              neutral={0}
              formatValue={(v) => {
                const pct = Math.round(v * 100);
                return `${pct > 0 ? "+" : ""}${pct}%`;
              }}
              hint="Translate image vertically along the Y axis"
              disabled={disabled}
              onChange={(val) => onChangeTransform("translateY", val)}
              onReset={() => onChangeTransform("translateY", 0)}
            />
          </div>
        </section>

        {/* 4. Zoom (Z-Axis Translation) */}
        <section>
          <div className="flex items-center justify-between mb-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <ZoomIn className="w-3.5 h-3.5 text-zinc-400" />
              <span>Zoom (Z-Axis)</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={disabled || crop.translateZ <= -1}
                onClick={() => stepZoomZ(-0.15)}
                title="Zoom out around center (-0.15 Z)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] font-medium text-zinc-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <ZoomOut className="w-3 h-3" />
                <span>Out</span>
              </button>
              <button
                type="button"
                disabled={disabled || Math.abs(crop.translateZ) < 1e-4}
                onClick={() => onChangeTransform("translateZ", 0)}
                title="Reset zoom to 1.00×"
                className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] font-mono text-zinc-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                1.0×
              </button>
              <button
                type="button"
                disabled={disabled || crop.translateZ >= 1}
                onClick={() => stepZoomZ(0.15)}
                title="Zoom in around center (+0.15 Z)"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] font-medium text-zinc-300 transition-colors cursor-pointer disabled:opacity-40"
              >
                <ZoomIn className="w-3 h-3" />
                <span>In</span>
              </button>
            </div>
          </div>

          <TransformSlider
            label="Zoom (Z)"
            value={crop.translateZ}
            min={-1}
            max={1}
            step={0.01}
            neutral={0}
            formatValue={(v) => `${Math.pow(2, v).toFixed(2)}×`}
            hint="Zoom in or out along the Z axis (0.50× to 2.00×)"
            disabled={disabled}
            onChange={(val) => onChangeTransform("translateZ", val)}
            onReset={() => onChangeTransform("translateZ", 0)}
          />
        </section>
      </div>
    </div>
  );
}
