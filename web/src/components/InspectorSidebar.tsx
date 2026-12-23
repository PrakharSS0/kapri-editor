import {
  Crop,
  EyeOff,
  Grid2x2,
  Scissors,
  Sliders,
  Spline,
} from "lucide-react";
import { AdjustmentsPanel } from "./AdjustmentsPanel";
import { CropPanel } from "./CropPanel";
import { CurvesPanel } from "./CurvesPanel";
import { CutoutPanel } from "./CutoutPanel";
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
import type {
  CutoutCanvasTool,
  CutoutParamsData,
  CutoutSourceMode,
} from "../types/cutout";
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
  cutoutParams: CutoutParamsData;
  cutoutTool: CutoutCanvasTool;
  cutoutBrushRadius: number;
  cutoutBrushHardness: number;
  previewTrimmedInCutoutTab: boolean;
  cropTool: CropToolMode;
  cropPreset: CropPresetId;
  customRatioLabel: string;
  croppedDimensions: { width: number; height: number };
  previewCroppedInCropTab: boolean;
  hasToneOrColorEdits: boolean;
  hasCurvesEdits: boolean;
  hasStylizeEdits: boolean;
  hasCropOrTransformEdits: boolean;
  hasCutoutEdits: boolean;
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
  onSelectCutoutSourceMode: (mode: CutoutSourceMode) => void;
  onSelectCutoutTool: (tool: CutoutCanvasTool) => void;
  onChangeCutoutBrushRadius: (radius: number) => void;
  onChangeCutoutBrushHardness: (hardness: number) => void;
  onSetPreviewTrimmedInCutout: (enabled: boolean) => void;
  onChangeCutoutParam: <K extends keyof CutoutParamsData>(
    key: K,
    value: CutoutParamsData[K]
  ) => void;
  onResetCutoutParam: (key: keyof CutoutParamsData) => void;
  onUndoCutoutBrushStroke: () => void;
  onClearCutoutBrushStrokes: () => void;
  onResetCutout: () => void;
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
  cutoutParams,
  cutoutTool,
  cutoutBrushRadius,
  cutoutBrushHardness,
  previewTrimmedInCutoutTab,
  cropTool,
  cropPreset,
  customRatioLabel,
  croppedDimensions,
  previewCroppedInCropTab,
  hasToneOrColorEdits,
  hasCurvesEdits,
  hasStylizeEdits,
  hasCropOrTransformEdits,
  hasCutoutEdits,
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
  onSelectCutoutSourceMode,
  onSelectCutoutTool,
  onChangeCutoutBrushRadius,
  onChangeCutoutBrushHardness,
  onSetPreviewTrimmedInCutout,
  onChangeCutoutParam,
  onResetCutoutParam,
  onUndoCutoutBrushStroke,
  onClearCutoutBrushStrokes,
  onResetCutout,
}: InspectorSidebarProps) {
  const tabs: {
    id: InspectorTab;
    label: string;
    icon: typeof Sliders;
    edited: boolean;
  }[] = [
    {
      id: "adjustments",
      label: "Adjust",
      icon: Sliders,
      edited: hasToneOrColorEdits,
    },
    {
      id: "curves",
      label: "Curves",
      icon: Spline,
      edited: hasCurvesEdits,
    },
    {
      id: "effects",
      label: "Effects",
      icon: Grid2x2,
      edited: hasStylizeEdits,
    },
    {
      id: "crop",
      label: "Crop",
      icon: Crop,
      edited: hasCropOrTransformEdits,
    },
    {
      id: "cutout",
      label: "Cutout",
      icon: Scissors,
      edited: hasCutoutEdits,
    },
  ];

  return (
    <aside className="w-full lg:w-86 shrink-0 border-t lg:border-t-0 lg:border-l border-ink-800 bg-[#0f0f0f] flex flex-col max-h-[45vh] lg:max-h-none select-none">
      <div className="px-3.5 py-2 border-b border-ink-800 bg-[#131313] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shrink-0 border ${
              selectedLayerIsBackground
                ? "bg-[#1c1c1c] border-ink-700 text-ink-300"
                : "bg-white border-white text-black"
            }`}
          >
            {selectedLayerIsBackground ? "Base" : "Overlay"}
          </span>
          <span
            className="text-xs font-medium text-ink-100 truncate"
            title={selectedLayerName}
          >
            {selectedLayerName}
          </span>
        </div>

        {!selectedLayerVisible && (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#1a1a1a] border border-ink-700 text-[10px] font-medium text-ink-200 shrink-0">
            <EyeOff className="w-3 h-3" />
            <span>Hidden</span>
          </span>
        )}
      </div>

      <div className="p-2 border-b border-ink-800 shrink-0">
        <div
          role="tablist"
          aria-label="Editor tool sections"
          className="grid grid-cols-5 gap-1"
        >
          {tabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(t.id)}
                className={`inline-flex items-center justify-center gap-1 py-1.5 px-1 text-[10.5px] font-medium cursor-pointer ${
                  isActive ? "retro-btn-active font-semibold" : "retro-btn"
                }`}
              >
                <Icon className="w-3 h-3 shrink-0" />
                <span>{t.label}</span>
                {t.edited && (
                  <span
                    className={`w-1.5 h-1.5 shrink-0 ${
                      isActive ? "bg-black" : "bg-white"
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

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
      ) : activeTab === "crop" ? (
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
      ) : (
        <CutoutPanel
          cutout={cutoutParams}
          cutoutTool={cutoutTool}
          brushRadius={cutoutBrushRadius}
          brushHardness={cutoutBrushHardness}
          previewTrimmed={previewTrimmedInCutoutTab}
          croppedDimensions={croppedDimensions}
          disabled={disabled}
          onSelectSourceMode={onSelectCutoutSourceMode}
          onSelectCutoutTool={onSelectCutoutTool}
          onChangeBrushRadius={onChangeCutoutBrushRadius}
          onChangeBrushHardness={onChangeCutoutBrushHardness}
          onSetPreviewTrimmed={onSetPreviewTrimmedInCutout}
          onChangeParam={onChangeCutoutParam}
          onResetParam={onResetCutoutParam}
          onUndoBrushStroke={onUndoCutoutBrushStroke}
          onClearBrushStrokes={onClearCutoutBrushStrokes}
          onResetCutout={onResetCutout}
        />
      )}

      <div className="px-3.5 py-2 border-t border-ink-800 bg-[#121212] text-[11px] text-ink-400 flex items-center justify-between gap-2 shrink-0">
        <span className="truncate">
          {activeTab === "crop"
            ? cropTool === "pen"
              ? "Click to add points, press Enter to close"
              : "Drag handles or use sliders to frame"
            : activeTab === "cutout"
              ? cutoutTool === "eyedropper"
                ? "Click backdrop on canvas (Esc to exit)"
                : cutoutTool !== "none"
                  ? "Paint on canvas • [ / ] resize brush"
                  : "Key backdrop color or paint touch-up mask"
              : activeTab === "curves"
                ? "Click to add point, double-click to remove"
                : "Double-click any slider to reset"}
        </span>
        <kbd className="retro-well px-1.5 py-0.5 font-mono text-[10px] text-ink-200 shrink-0">
          Hold \
        </kbd>
      </div>
    </aside>
  );
}
