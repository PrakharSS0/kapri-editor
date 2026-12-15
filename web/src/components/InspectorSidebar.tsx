import { Crop, EyeOff, Sliders, Spline, WandSparkles } from "lucide-react";
import { AdjustmentsPanel } from "./AdjustmentsPanel";
import { CropPanel } from "./CropPanel";
import { CurvesPanel } from "./CurvesPanel";
import { EffectsPanel } from "./EffectsPanel";
import type {
  CropParamsData,
  CropPresetId,
  CropToolMode,
  CropTransformKey,
} from "../types/crop";
import type {
  CurveChannel,
  CurvePoint,
  CurvePresetId,
  CurvesHistogramData,
  CurvesParamsData,
  SampledPreCurveTone,
} from "../types/curves";
import type { EditParamsData, InspectorTab } from "../types/editor";
import type { StylizeParamsData } from "../types/stylize";
import type { TextureParamsData } from "../types/texture";

interface InspectorSidebarProps {
  selectedLayerName: string;
  selectedLayerIsBackground: boolean;
  selectedLayerVisible: boolean;
  activeTab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  params: EditParamsData;
  curvesParams: CurvesParamsData;
  curvesHistogram: CurvesHistogramData | null;
  activeCurveChannel: CurveChannel;
  isCurvesEyedropperActive: boolean;
  eyedropperHoverTone: SampledPreCurveTone | null;
  textureParams: TextureParamsData;
  stylizeParams: StylizeParamsData;
  cropParams: CropParamsData;
  cropTool: CropToolMode;
  cropPreset: CropPresetId;
  customRatioLabel: string;
  croppedDimensions: { width: number; height: number };
  previewCroppedInCropTab: boolean;
  hasToneOrColorEdits: boolean;
  hasCurvesEdits: boolean;
  hasStylizeEdits: boolean;
  hasCropOrTransformEdits: boolean;
  disabled: boolean;
  onChangeParam: <K extends keyof EditParamsData>(
    key: K,
    value: EditParamsData[K]
  ) => void;
  onResetParam: (key: keyof EditParamsData) => void;
  onChangeTextureParam: <K extends keyof TextureParamsData>(
    key: K,
    value: TextureParamsData[K]
  ) => void;
  onResetTextureParam: (key: keyof TextureParamsData) => void;
  onResetToneAndColor: () => void;
  onSelectCurveChannel: (channel: CurveChannel) => void;
  onToggleCurvesEyedropper: (active: boolean) => void;
  onChangeCurveChannelPoints: (
    channel: CurveChannel,
    points: readonly CurvePoint[]
  ) => void;
  onResetCurveChannel: (channel: CurveChannel) => void;
  onApplyCurvePreset: (preset: CurvePresetId) => void;
  onResetCurves: () => void;
  onChangeStylizeParam: <K extends keyof StylizeParamsData>(
    key: K,
    value: StylizeParamsData[K]
  ) => void;
  onResetStylizeParam: (key: keyof StylizeParamsData) => void;
  onResetStylize: () => void;
  onSelectCropTool: (tool: CropToolMode) => void;
  onChangeFreeCrop: (
    patch: Partial<
      Pick<
        CropParamsData,
        | "freeCropPoints"
        | "freeCropClosed"
        | "freeCropMode"
        | "freeCropTrimBounds"
      >
    >
  ) => void;
  onSelectCropPreset: (preset: CropPresetId) => void;
  onApplyCustomRatio: (ratio: number, label: string) => void;
  onSetPreviewCropped: (enabled: boolean) => void;
  onChangeCropTransform: <K extends CropTransformKey>(
    key: K,
    value: CropParamsData[K]
  ) => void;
  onStepRotation90: (deltaDeg: -90 | 90) => void;
  onResetCrop: () => void;
}

export function InspectorSidebar({
  selectedLayerName,
  selectedLayerIsBackground,
  selectedLayerVisible,
  activeTab,
  onSelectTab,
  params,
  curvesParams,
  curvesHistogram,
  activeCurveChannel,
  isCurvesEyedropperActive,
  eyedropperHoverTone,
  textureParams,
  stylizeParams,
  cropParams,
  cropTool,
  cropPreset,
  customRatioLabel,
  croppedDimensions,
  previewCroppedInCropTab,
  hasToneOrColorEdits,
  hasCurvesEdits,
  hasStylizeEdits,
  hasCropOrTransformEdits,
  disabled,
  onChangeParam,
  onResetParam,
  onChangeTextureParam,
  onResetTextureParam,
  onResetToneAndColor,
  onSelectCurveChannel,
  onToggleCurvesEyedropper,
  onChangeCurveChannelPoints,
  onResetCurveChannel,
  onApplyCurvePreset,
  onResetCurves,
  onChangeStylizeParam,
  onResetStylizeParam,
  onResetStylize,
  onSelectCropTool,
  onChangeFreeCrop,
  onSelectCropPreset,
  onApplyCustomRatio,
  onSetPreviewCropped,
  onChangeCropTransform,
  onStepRotation90,
  onResetCrop,
}: InspectorSidebarProps) {
  return (
    <aside className="w-full lg:w-84 shrink-0 border-t lg:border-t-0 lg:border-l border-ink-800/80 bg-ink-950 flex flex-col max-h-[45vh] lg:max-h-none">
      {/* Active Layer Context Strip */}
      <div className="px-3 py-2 border-b border-ink-800/80 bg-ink-900/40 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider shrink-0 ${
              selectedLayerIsBackground
                ? "bg-ink-800 text-ink-300"
                : "bg-accent-500/15 text-accent-300 border border-accent-500/30"
            }`}
          >
            {selectedLayerIsBackground ? "Background" : "Overlay"}
          </span>
          <span
            className="text-xs font-medium text-ink-200 truncate"
            title={selectedLayerName}
          >
            {selectedLayerName}
          </span>
        </div>

        {!selectedLayerVisible && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-ink-900 border border-ink-700 text-[10px] font-medium text-accent-300 shrink-0">
            <EyeOff className="w-3 h-3" />
            <span>Hidden</span>
          </span>
        )}
      </div>

      {/* Top Mode Switcher: Adjust · Curves · Effects · Crop */}
      <div className="p-2 border-b border-ink-800/80 shrink-0">
        <div
          role="tablist"
          aria-label="Editor tool sections"
          className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-ink-900/90 border border-ink-800/80"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "adjustments"}
            onClick={() => onSelectTab("adjustments")}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
              activeTab === "adjustments"
                ? "bg-ink-800 text-accent-300 shadow-xs"
                : "text-ink-400 hover:text-ink-200"
            }`}
          >
            <Sliders className="w-3.5 h-3.5 shrink-0" />
            <span>Adjust</span>
            {hasToneOrColorEdits && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "curves"}
            onClick={() => onSelectTab("curves")}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
              activeTab === "curves"
                ? "bg-ink-800 text-accent-300 shadow-xs"
                : "text-ink-400 hover:text-ink-200"
            }`}
          >
            <Spline className="w-3.5 h-3.5 shrink-0" />
            <span>Curves</span>
            {hasCurvesEdits && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "effects"}
            onClick={() => onSelectTab("effects")}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
              activeTab === "effects"
                ? "bg-ink-800 text-accent-300 shadow-xs"
                : "text-ink-400 hover:text-ink-200"
            }`}
          >
            <WandSparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Effects</span>
            {hasStylizeEdits && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "crop"}
            onClick={() => onSelectTab("crop")}
            className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
              activeTab === "crop"
                ? "bg-ink-800 text-accent-300 shadow-xs"
                : "text-ink-400 hover:text-ink-200"
            }`}
          >
            <Crop className="w-3.5 h-3.5 shrink-0" />
            <span>Crop</span>
            {hasCropOrTransformEdits && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0" />
            )}
          </button>
        </div>
      </div>

      {/* Active Tool Panel */}
      {activeTab === "adjustments" ? (
        <AdjustmentsPanel
          params={params}
          texture={textureParams}
          hasEdits={hasToneOrColorEdits}
          disabled={disabled}
          onChange={onChangeParam}
          onResetParam={onResetParam}
          onChangeTexture={onChangeTextureParam}
          onResetTexture={onResetTextureParam}
          onResetSection={onResetToneAndColor}
        />
      ) : activeTab === "curves" ? (
        <CurvesPanel
          curves={curvesParams}
          histogram={curvesHistogram}
          activeChannel={activeCurveChannel}
          isEyedropperActive={isCurvesEyedropperActive}
          eyedropperTone={eyedropperHoverTone}
          hasEdits={hasCurvesEdits}
          disabled={disabled}
          onSelectChannel={onSelectCurveChannel}
          onToggleEyedropper={onToggleCurvesEyedropper}
          onChangeChannelPoints={onChangeCurveChannelPoints}
          onResetChannel={onResetCurveChannel}
          onApplyPreset={onApplyCurvePreset}
          onResetAllCurves={onResetCurves}
        />
      ) : activeTab === "effects" ? (
        <EffectsPanel
          stylize={stylizeParams}
          hasEdits={hasStylizeEdits}
          disabled={disabled}
          onChange={onChangeStylizeParam}
          onResetParam={onResetStylizeParam}
          onResetSection={onResetStylize}
        />
      ) : (
        <CropPanel
          crop={cropParams}
          cropTool={cropTool}
          activePreset={cropPreset}
          customRatioLabel={customRatioLabel}
          croppedDimensions={croppedDimensions}
          previewCropped={previewCroppedInCropTab}
          disabled={disabled}
          onSelectCropTool={onSelectCropTool}
          onChangeFreeCrop={onChangeFreeCrop}
          onSelectPreset={onSelectCropPreset}
          onApplyCustomRatio={onApplyCustomRatio}
          onSetPreviewCropped={onSetPreviewCropped}
          onChangeTransform={onChangeCropTransform}
          onStepRotation90={onStepRotation90}
          onResetCrop={onResetCrop}
        />
      )}

      {/* Shared Footer Shortcut Hint */}
      <div className="px-4 py-2.5 border-t border-ink-900 bg-ink-950/80 text-[11px] text-ink-500 flex items-center justify-between shrink-0">
        <span>
          {activeTab === "crop"
            ? cropTool === "pen"
              ? "Click points to trace · Enter closes"
              : "Drag handles or sliders to frame"
            : activeTab === "curves"
              ? "Click to add point · Double-click removes"
              : "Double-click any slider to reset"}
        </span>
        <kbd className="px-1.5 py-0.5 rounded bg-ink-900 border border-ink-800 font-mono text-[10px] text-ink-400">
          Hold \
        </kbd>
      </div>
    </aside>
  );
}
