import {
  Brush,
  Eraser,
  Eye,
  MousePointer2,
  Pipette,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  NEUTRAL_CUTOUT_PARAMS,
  hasActiveCutout,
  isNeutralCutoutParams,
  type CutoutCanvasTool,
  type CutoutParamsData,
  type CutoutSourceMode,
  type CutoutViewMode,
} from "../types/cutout";

interface CutoutPanelProps {
  cutout: CutoutParamsData;
  cutoutTool: CutoutCanvasTool;
  brushRadius: number;
  brushHardness: number;
  previewTrimmed: boolean;
  croppedDimensions: { width: number; height: number };
  disabled: boolean;
  onSelectSourceMode: (mode: CutoutSourceMode) => void;
  onSelectCutoutTool: (tool: CutoutCanvasTool) => void;
  onChangeBrushRadius: (radius: number) => void;
  onChangeBrushHardness: (hardness: number) => void;
  onSetPreviewTrimmed: (enabled: boolean) => void;
  onChangeParam: <K extends keyof CutoutParamsData>(
    key: K,
    value: CutoutParamsData[K]
  ) => void;
  onResetParam: (key: keyof CutoutParamsData) => void;
  onUndoBrushStroke: () => void;
  onClearBrushStrokes: () => void;
  onResetCutout: () => void;
}

function CutoutSlider({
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
    <div className="group py-1.5">
      <div className="flex items-center justify-between mb-1.5">
        <button
          type="button"
          disabled={disabled}
          onDoubleClick={onReset}
          title={`${hint} (Double-click to reset)`}
          className="flex items-center gap-1.5 text-xs font-medium text-ink-200 group-hover:text-white transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <span>{label}</span>
          {isModified && (
            <span className="w-1.5 h-1.5 bg-white inline-block" />
          )}
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`text-xs font-mono tabular-nums ${
              isModified ? "text-white font-medium" : "text-ink-400"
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
              className="p-0.5 rounded-xs hover:bg-ink-800 text-ink-400 hover:text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="relative flex items-center">
        <div
          className="pointer-events-none absolute h-1 bg-white/85"
          style={{ left: `${fillLeft}%`, width: `${fillWidth}%` }}
        />
        <div
          className="pointer-events-none absolute w-px h-2.5 bg-ink-500"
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
          className="kapri-slider w-full disabled:opacity-40"
        />
      </div>
    </div>
  );
}

const COLOR_KEY_MODES: {
  id: CutoutSourceMode;
  label: string;
  hint: string;
}[] = [
  {
    id: "color-auto",
    label: "Auto Border",
    hint: "Automatically detect and flood-remove perimeter backdrop colors",
  },
  {
    id: "color-contiguous",
    label: "Pick Flood",
    hint: "Sample a backdrop color on canvas and flood-remove connected regions",
  },
  {
    id: "color-global",
    label: "Pick Global",
    hint: "Sample a backdrop color and key out matching pixels across the entire layer",
  },
  {
    id: "brush",
    label: "Brush Only",
    hint: "Manually paint foreground (+) and transparent (−) regions",
  },
];

const VIEW_MODES: {
  id: CutoutViewMode;
  label: string;
  hint: string;
}[] = [
  {
    id: "composite",
    label: "Composite",
    hint: "Normal transparent cutout composite",
  },
  {
    id: "ruby",
    label: "Ruby Mask",
    hint: "Tint removed background red so you can inspect and restore missed details",
  },
  {
    id: "matte",
    label: "Alpha B&W",
    hint: "Inspect raw grayscale alpha matte (white = opaque, black = transparent)",
  },
];

export function CutoutPanel({
  cutout,
  cutoutTool,
  brushRadius,
  brushHardness,
  previewTrimmed,
  croppedDimensions,
  disabled,
  onSelectSourceMode,
  onSelectCutoutTool,
  onChangeBrushRadius,
  onChangeBrushHardness,
  onSetPreviewTrimmed,
  onChangeParam,
  onResetParam,
  onUndoBrushStroke,
  onClearBrushStrokes,
  onResetCutout,
}: CutoutPanelProps) {
  const hasChanges = !isNeutralCutoutParams(cutout);
  const cutoutActive = hasActiveCutout(cutout);
  const isColorMode =
    cutout.sourceMode === "color-auto" ||
    cutout.sourceMode === "color-contiguous" ||
    cutout.sourceMode === "color-global";
  const usesSeedPicker =
    cutout.sourceMode === "color-contiguous" ||
    cutout.sourceMode === "color-global";

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-9 px-3.5 border-b border-ink-800 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-mono tabular-nums text-ink-300 truncate">
            {croppedDimensions.width} × {croppedDimensions.height} px
          </span>
          {cutoutActive && (
            <span className="px-1.5 py-0.5 bg-white text-black text-[9px] font-mono font-bold uppercase tracking-wider shrink-0">
              {isColorMode ? "KEY" : "MASK"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(cutout.sourceMode !== "none" || cutout.strokes.length > 0) && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChangeParam("enabled", !cutout.enabled)}
              title="Temporarily toggle cutout mask on or off"
              className={`px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-35 ${
                cutout.enabled ? "retro-btn-active font-semibold" : "retro-btn"
              }`}
            >
              {cutout.enabled ? "Mask On" : "Bypassed"}
            </button>
          )}
          <button
            type="button"
            disabled={disabled || !hasChanges}
            onClick={onResetCutout}
            className="retro-btn px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-35"
          >
            Reset
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-4">
        {/* 1. Perceptual CIELAB Color & Backdrop Keying */}
        <section>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
              Backdrop & Color Key
            </h3>
            <span className="text-[10px] font-mono text-ink-400">
              CIELAB ΔE
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {COLOR_KEY_MODES.map((m) => {
              const active = cutout.enabled && cutout.sourceMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectSourceMode(m.id)}
                  title={m.hint}
                  className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                    active ? "retro-btn-active font-semibold" : "retro-btn"
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>

          {!isColorMode && cutout.sourceMode !== "brush" && (
            <p className="mt-2 text-[11px] text-ink-400 leading-snug">
              Choose <span className="text-ink-200">Auto Border</span> to strip
              the perimeter backdrop automatically,{" "}
              <span className="text-ink-200">Pick Flood / Global</span> to sample
              a specific color, or paint directly with the touch-up brush.
            </p>
          )}

          {isColorMode && (
            <div className="mt-2.5 retro-card p-2.5 space-y-1.5">
              {usesSeedPicker && (
                <div className="pb-2 mb-1 border-b border-ink-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onSelectCutoutTool(
                        cutoutTool === "eyedropper" ? "none" : "eyedropper"
                      )
                    }
                    className={`flex-1 py-1.5 px-2 inline-flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                      cutoutTool === "eyedropper"
                        ? "retro-btn-active font-semibold"
                        : "retro-btn"
                    }`}
                  >
                    <Pipette className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {cutoutTool === "eyedropper"
                        ? "Click Backdrop on Canvas..."
                        : "Pick Backdrop Color"}
                    </span>
                  </button>

                  <div
                    title={
                      cutout.hasSeed
                        ? `Seed (${Math.round(cutout.seedX * 100)}%, ${Math.round(
                            cutout.seedY * 100
                          )}%)`
                        : "Default top-left corner seed"
                    }
                    className="retro-well px-2 py-1 flex items-center gap-1.5 shrink-0"
                  >
                    <span
                      className="w-3.5 h-3.5 border border-ink-600 inline-block"
                      style={{
                        backgroundColor: cutout.seedColorHex ?? "#262626",
                      }}
                    />
                    <span className="text-[10px] font-mono text-ink-300 uppercase">
                      {cutout.seedColorHex ??
                        (cutout.hasSeed ? "SEED" : "AUTO")}
                    </span>
                  </div>
                </div>
              )}

              <CutoutSlider
                label="Color Tolerance (ΔE)"
                value={cutout.colorTolerance}
                min={1}
                max={85}
                step={0.5}
                neutral={NEUTRAL_CUTOUT_PARAMS.colorTolerance}
                formatValue={(v) => v.toFixed(1)}
                hint="Perceptual CIELAB color distance removed as background"
                disabled={disabled}
                onChange={(v) => onChangeParam("colorTolerance", v)}
                onReset={() => onResetParam("colorTolerance")}
              />

              <CutoutSlider
                label="Color Softness"
                value={cutout.colorSoftness}
                min={0}
                max={40}
                step={0.5}
                neutral={NEUTRAL_CUTOUT_PARAMS.colorSoftness}
                formatValue={(v) => v.toFixed(1)}
                hint="Smooth anti-aliased transition band past the color tolerance threshold"
                disabled={disabled}
                onChange={(v) => onChangeParam("colorSoftness", v)}
                onReset={() => onResetParam("colorSoftness")}
              />

              {cutout.sourceMode !== "color-global" && (
                <CutoutSlider
                  label="Edge Barrier"
                  value={cutout.edgeStop}
                  min={0}
                  max={1}
                  step={0.01}
                  neutral={NEUTRAL_CUTOUT_PARAMS.edgeStop}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  hint="Sobel gradient barrier preventing flood fill from bleeding across subject outlines"
                  disabled={disabled}
                  onChange={(v) => onChangeParam("edgeStop", v)}
                  onReset={() => onResetParam("edgeStop")}
                />
              )}
            </div>
          )}
        </section>

        {/* 2. Interactive Restore (+) / Erase (-) Touch-Up Brush */}
        <section className="pt-3.5 border-t border-ink-800">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
              Touch-Up Brush
            </h3>
            <span className="text-[10px] font-mono text-ink-400">
              [ / ] Size
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectCutoutTool("none")}
              title="Move or scale layers on canvas"
              className={`py-1.5 px-1.5 inline-flex items-center justify-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                cutoutTool === "none"
                  ? "retro-btn-active font-semibold"
                  : "retro-btn"
              }`}
            >
              <MousePointer2 className="w-3.5 h-3.5 shrink-0" />
              <span>Move</span>
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onSelectCutoutTool(
                  cutoutTool === "restore" ? "none" : "restore"
                )
              }
              title="Paint on canvas to restore accidentally removed subject areas (+)"
              className={`py-1.5 px-1.5 inline-flex items-center justify-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                cutoutTool === "restore"
                  ? "retro-btn-active font-semibold"
                  : "retro-btn"
              }`}
            >
              <Brush className="w-3.5 h-3.5 shrink-0" />
              <span>Keep +</span>
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() =>
                onSelectCutoutTool(cutoutTool === "erase" ? "none" : "erase")
              }
              title="Paint on canvas to erase leftover background spots (−)"
              className={`py-1.5 px-1.5 inline-flex items-center justify-center gap-1 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                cutoutTool === "erase"
                  ? "retro-btn-active font-semibold"
                  : "retro-btn"
              }`}
            >
              <Eraser className="w-3.5 h-3.5 shrink-0" />
              <span>Erase −</span>
            </button>
          </div>

          <div className="mt-2">
            <CutoutSlider
              label="Brush Size"
              value={brushRadius}
              min={0.004}
              max={0.16}
              step={0.002}
              neutral={0.03}
              formatValue={(v) => `${(v * 100).toFixed(1)}%`}
              hint="Brush radius relative to layer dimensions (use [ and ] keys)"
              disabled={disabled}
              onChange={onChangeBrushRadius}
              onReset={() => onChangeBrushRadius(0.03)}
            />

            <CutoutSlider
              label="Brush Hardness"
              value={brushHardness}
              min={0}
              max={1}
              step={0.02}
              neutral={0.55}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              hint="Edge falloff from soft airbrush (0%) to crisp hard edge (100%)"
              disabled={disabled}
              onChange={onChangeBrushHardness}
              onReset={() => onChangeBrushHardness(0.55)}
            />
          </div>

          {cutout.strokes.length > 0 && (
            <div className="mt-1.5 pt-2 border-t border-ink-800 flex items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-ink-300">
                {cutout.strokes.length}{" "}
                {cutout.strokes.length === 1 ? "stroke" : "strokes"}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onUndoBrushStroke}
                  className="retro-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>Undo Stroke</span>
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onClearBrushStrokes}
                  title="Clear all manual brush strokes"
                  className="retro-btn inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 3. Edge Matting & Color Decontamination */}
        <section className="pt-3.5 border-t border-ink-800">
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Edge & Halo Refinement
          </h3>

          <CutoutSlider
            label="Edge Shift"
            value={cutout.edgeShift}
            min={-1}
            max={1}
            step={0.02}
            neutral={NEUTRAL_CUTOUT_PARAMS.edgeShift}
            formatValue={(v) => {
              const pct = Math.round(v * 100);
              return `${pct > 0 ? "+" : ""}${pct}%`;
            }}
            hint="Choke inward (-) to tighten fringes or expand outward (+) to recover thin edges"
            disabled={disabled}
            onChange={(v) => onChangeParam("edgeShift", v)}
            onReset={() => onResetParam("edgeShift")}
          />

          <CutoutSlider
            label="Feather"
            value={cutout.feather}
            min={0}
            max={1}
            step={0.01}
            neutral={NEUTRAL_CUTOUT_PARAMS.feather}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            hint="Smooth alpha transition along the cutout boundary"
            disabled={disabled}
            onChange={(v) => onChangeParam("feather", v)}
            onReset={() => onResetParam("feather")}
          />

          <CutoutSlider
            label="Decontaminate Halo"
            value={cutout.defringe}
            min={0}
            max={1}
            step={0.01}
            neutral={NEUTRAL_CUTOUT_PARAMS.defringe}
            formatValue={(v) => `${Math.round(v * 100)}%`}
            hint="Replaces background color bleed along semi-transparent edges in Linear RGB"
            disabled={disabled}
            onChange={(v) => onChangeParam("defringe", v)}
            onReset={() => onResetParam("defringe")}
          />
        </section>

        {/* 4. Diagnostic View Mode, Region Polarity & Subject Bounds */}
        <section className="pt-3.5 border-t border-ink-800 space-y-3">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">
                Inspect View
              </h3>
              <Eye className="w-3 h-3 text-ink-500" />
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {VIEW_MODES.map((vm) => {
                const selected = cutout.viewMode === vm.id;
                return (
                  <button
                    key={vm.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => onChangeParam("viewMode", vm.id)}
                    title={vm.hint}
                    className={`py-1.5 px-1 text-[11px] font-medium cursor-pointer disabled:opacity-40 ${
                      selected ? "retro-btn-active font-semibold" : "retro-btn"
                    }`}
                  >
                    {vm.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-ink-300 mb-1.5">
              Kept Region
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChangeParam("invert", false)}
                className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                  !cutout.invert ? "retro-btn-active font-semibold" : "retro-btn"
                }`}
              >
                Keep Subject
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChangeParam("invert", true)}
                className={`py-1.5 px-2 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                  cutout.invert ? "retro-btn-active font-semibold" : "retro-btn"
                }`}
              >
                Keep Background
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-ink-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-200 truncate">
                Trim Bounds to Subject
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={cutout.trimToSubject}
                disabled={disabled}
                onClick={() =>
                  onChangeParam("trimToSubject", !cutout.trimToSubject)
                }
                className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40 shrink-0 ${
                  cutout.trimToSubject
                    ? "retro-btn-active font-semibold"
                    : "retro-btn"
                }`}
              >
                {cutout.trimToSubject ? "On" : "Off"}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink-200 truncate">
                Preview Isolated Cutout
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={previewTrimmed}
                disabled={disabled}
                onClick={() => onSetPreviewTrimmed(!previewTrimmed)}
                className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40 shrink-0 ${
                  previewTrimmed ? "retro-btn-active font-semibold" : "retro-btn"
                }`}
              >
                {previewTrimmed ? "On" : "Off"}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
