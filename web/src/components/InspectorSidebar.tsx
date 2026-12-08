import { Crop, Sliders } from "lucide-react";
import { AdjustmentsPanel } from "./AdjustmentsPanel";
import { CropPanel } from "./CropPanel";
import type {
  CropParamsData,
  CropPresetId,
  CropTransformKey,
} from "../types/crop";
import type { EditParamsData, InspectorTab } from "../types/editor";
import type { TextureParamsData } from "../types/texture";

interface InspectorSidebarProps {
  activeTab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  params: EditParamsData;
  textureParams: TextureParamsData;
  cropParams: CropParamsData;
  cropPreset: CropPresetId;
  customRatioLabel: string;
  croppedDimensions: { width: number; height: number };
  previewCroppedInCropTab: boolean;
  hasToneOrColorEdits: boolean;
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
  activeTab,
  onSelectTab,
  params,
  textureParams,
  cropParams,
  cropPreset,
  customRatioLabel,
  croppedDimensions,
  previewCroppedInCropTab,
  hasToneOrColorEdits,
  hasCropOrTransformEdits,
  disabled,
  onChangeParam,
  onResetParam,
  onChangeTextureParam,
  onResetTextureParam,
  onResetToneAndColor,
  onSelectCropPreset,
  onApplyCustomRatio,
  onSetPreviewCropped,
  onChangeCropTransform,
  onStepRotation90,
  onResetCrop,
}: InspectorSidebarProps) {
  return (
    <aside className="w-full lg:w-84 shrink-0 border-t lg:border-t-0 lg:border-l border-zinc-800/80 bg-zinc-950 flex flex-col max-h-[45vh] lg:max-h-none">
      {/* Top Mode Switcher: Adjustments vs Crop */}
      <div className="p-2 border-b border-zinc-800/80 shrink-0">
        <div
          role="tablist"
          aria-label="Editor tool sections"
          className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-900/90 border border-zinc-800/80"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "adjustments"}
            onClick={() => onSelectTab("adjustments")}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === "adjustments"
                ? "bg-zinc-800 text-amber-300 shadow-xs"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Adjustments</span>
            {hasToneOrColorEdits && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "crop"}
            onClick={() => onSelectTab("crop")}
            className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              activeTab === "crop"
                ? "bg-zinc-800 text-amber-300 shadow-xs"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            <span>Crop</span>
            {hasCropOrTransformEdits && (
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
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
      ) : (
        <CropPanel
          crop={cropParams}
          activePreset={cropPreset}
          customRatioLabel={customRatioLabel}
          croppedDimensions={croppedDimensions}
          previewCropped={previewCroppedInCropTab}
          disabled={disabled}
          onSelectPreset={onSelectCropPreset}
          onApplyCustomRatio={onApplyCustomRatio}
          onSetPreviewCropped={onSetPreviewCropped}
          onChangeTransform={onChangeCropTransform}
          onStepRotation90={onStepRotation90}
          onResetCrop={onResetCrop}
        />
      )}

      {/* Shared Footer Shortcut Hint */}
      <div className="px-4 py-2.5 border-t border-zinc-900 bg-zinc-950/80 text-[11px] text-zinc-500 flex items-center justify-between shrink-0">
        <span>
          {activeTab === "crop"
            ? "Drag handles or sliders to frame"
            : "Double-click any slider to reset"}
        </span>
        <kbd className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 font-mono text-[10px] text-zinc-400">
          Hold \
        </kbd>
      </div>
    </aside>
  );
}
