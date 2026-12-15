import { useEffect, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { CanvasViewport } from "./components/CanvasViewport";
import { DropZone } from "./components/DropZone";
import { ExportDialog } from "./components/ExportDialog";
import { InspectorSidebar } from "./components/InspectorSidebar";
import { LayersSidebar } from "./components/LayersSidebar";
import { TopBar } from "./components/TopBar";
import { usePhotoEditor } from "./hooks/usePhotoEditor";

export function App() {
  const {
    activeTab,
    setActiveTab,
    documentInfo,
    layers,
    selectedLayer,
    selectedLayerId,
    previewBlendMode,
    isSingleLayerCroppedMode,
    params,
    curvesParams,
    curvesHistogram,
    activeCurveChannel,
    setActiveCurveChannel,
    isCurvesEyedropperActive,
    setIsCurvesEyedropperActive,
    eyedropperHoverTone,
    setEyedropperHoverTone,
    textureParams,
    stylizeParams,
    cropParams,
    cropTool,
    cropPreset,
    customAspectLabel,
    activePresetRatio,
    previewCroppedInCropTab,
    setPreviewCroppedInCropTab,
    hasToneOrColorEdits,
    hasCurvesEdits,
    hasStylizeEdits,
    hasCropOrTransformEdits,
    hasEdits,
    selectedLayerHasResettableState,
    hasVisibleLayers,
    selectedLayerCroppedDimensions,
    exportDimensions,
    showInteractiveCropOverlay,
    lastRenderMs,
    isLoadingImage,
    isRestoringSession,
    isSessionSaved,
    isAddingLayer,
    isExporting,
    isComparingOriginal,
    errorMessage,
    defaultExportBaseName,
    setIsComparingOriginal,
    dismissError,
    uploadImage,
    addOverlayImage,
    closeDocument,
    undo,
    redo,
    canUndo,
    canRedo,
    selectLayer,
    toggleLayerVisibility,
    moveLayerUp,
    moveLayerDown,
    removeLayer,
    updateLayerPlacement,
    resetLayerPlacement,
    updateLayerOpacity,
    updateLayerBlendMode,
    setLayerBlendModePreview,
    updateParam,
    resetParam,
    updateTextureParam,
    resetTextureParam,
    resetToneAndColorParams,
    updateCurveChannelPoints,
    resetCurveChannel,
    applyCurvePreset,
    resetCurvesParams,
    updateStylizeParam,
    resetStylizeParam,
    resetStylizeParams,
    selectCropTool,
    updateFreeCrop,
    updateCropBox,
    selectCropPreset,
    applyCustomCropRatio,
    updateCropTransform,
    stepRotation90,
    resetCropOnly,
    resetAllParams,
    exportFullResolution,
  } = usePhotoEditor();

  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);

  // Keyboard shortcut: hold Backslash (`\`) to toggle instant Before/After preview
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      ) {
        return;
      }
      if (e.key === "\\" && documentInfo && hasEdits) {
        setIsComparingOriginal(true);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "\\") {
        setIsComparingOriginal(false);
      }
    };

    const handleWindowBlur = () => {
      setIsComparingOriginal(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [documentInfo, hasEdits, setIsComparingOriginal]);

  // Keyboard shortcut: Escape exits Curves Eyedropper sampler mode
  useEffect(() => {
    if (!isCurvesEyedropperActive) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsCurvesEyedropperActive(false);
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [isCurvesEyedropperActive, setIsCurvesEyedropperActive]);

  // Keyboard shortcuts: Ctrl/Cmd+Z = undo, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y = redo
  useEffect(() => {
    const handleHistoryKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      const isUndo = key === "z" && !e.shiftKey;
      const isRedo = key === "y" || (key === "z" && e.shiftKey);
      if (!isUndo && !isRedo) return;

      // Leave native text undo to text fields; sliders / checkboxes still use editor undo.
      const target = e.target as HTMLElement | null;
      if (target) {
        if (target.isContentEditable || target.tagName === "TEXTAREA") return;
        if (target.tagName === "INPUT") {
          const type = (target as HTMLInputElement).type;
          const nonText = ["range", "checkbox", "radio", "button", "color", "file"];
          if (!nonText.includes(type)) return;
        }
      }

      if (
        !documentInfo ||
        isLoadingImage ||
        isAddingLayer ||
        isExporting ||
        isExportDialogOpen
      ) {
        return;
      }

      e.preventDefault();
      if (isUndo) undo();
      else redo();
    };

    window.addEventListener("keydown", handleHistoryKey);
    return () => window.removeEventListener("keydown", handleHistoryKey);
  }, [
    documentInfo,
    isLoadingImage,
    isAddingLayer,
    isExporting,
    isExportDialogOpen,
    undo,
    redo,
  ]);

  // Keyboard shortcut: Backspace deletes the selected OVERLAY layer (never the base image)
  useEffect(() => {
    const handleDeleteKey = (e: KeyboardEvent) => {
      if (e.key !== "Backspace" || e.repeat) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if (isLoadingImage || isAddingLayer || isExporting || isExportDialogOpen) {
        return;
      }
      if (!selectedLayerId || !selectedLayer || selectedLayer.isBackground) {
        return;
      }

      e.preventDefault();
      removeLayer(selectedLayerId);
    };

    window.addEventListener("keydown", handleDeleteKey);
    return () => {
      window.removeEventListener("keydown", handleDeleteKey);
    };
  }, [
    selectedLayer,
    selectedLayerId,
    removeLayer,
    isLoadingImage,
    isAddingLayer,
    isExporting,
    isExportDialogOpen,
  ]);

  return (
    <div className="h-screen w-screen flex flex-col bg-black text-white overflow-hidden">
      <TopBar
        metadata={documentInfo}
        layerCount={layers.length}
        lastRenderMs={lastRenderMs}
        hasEdits={hasEdits}
        hasResettableLayerState={selectedLayerHasResettableState}
        hasVisibleLayers={hasVisibleLayers}
        isComparingOriginal={isComparingOriginal}
        isLoadingImage={isLoadingImage}
        isAddingLayer={isAddingLayer}
        isExporting={isExporting}
        isSessionSaved={isSessionSaved}
        onSelectFile={uploadImage}
        onSetComparing={setIsComparingOriginal}
        onResetAll={resetAllParams}
        onCloseDocument={closeDocument}
        canUndo={canUndo && !isLoadingImage && !isAddingLayer && !isExporting}
        canRedo={canRedo && !isLoadingImage && !isAddingLayer && !isExporting}
        onUndo={undo}
        onRedo={redo}
        onOpenExport={() => setIsExportDialogOpen(true)}
      />

      {errorMessage && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-red-950/90 border-b border-red-800/70 text-red-200 text-xs flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="truncate">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={dismissError}
            aria-label="Dismiss error"
            className="p-1 rounded hover:bg-red-900/60 text-red-300 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {documentInfo && selectedLayer && selectedLayerCroppedDimensions ? (
        <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <LayersSidebar
            documentInfo={documentInfo}
            layers={layers}
            selectedLayerId={selectedLayerId}
            previewBlendMode={previewBlendMode}
            disabled={isLoadingImage || isExporting}
            isAddingLayer={isAddingLayer}
            onAddOverlayImage={addOverlayImage}
            onSelectLayer={selectLayer}
            onToggleVisibility={toggleLayerVisibility}
            onMoveLayerUp={moveLayerUp}
            onMoveLayerDown={moveLayerDown}
            onRemoveLayer={removeLayer}
            onResetLayerPlacement={resetLayerPlacement}
            onUpdateLayerOpacity={updateLayerOpacity}
            onUpdateLayerBlendMode={updateLayerBlendMode}
            onPreviewLayerBlendMode={setLayerBlendModePreview}
          />
          <CanvasViewport
            documentInfo={documentInfo}
            layers={layers}
            selectedLayerId={selectedLayerId}
            previewBlendMode={previewBlendMode}
            isSingleLayerCroppedMode={isSingleLayerCroppedMode}
            cropTool={cropTool}
            lockedPixelRatio={activePresetRatio}
            showCropOverlay={showInteractiveCropOverlay}
            isCurvesEyedropperActive={
              activeTab === "curves" && isCurvesEyedropperActive
            }
            activeCurveChannel={activeCurveChannel}
            activeCurveChannelPoints={curvesParams[activeCurveChannel]}
            eyedropperHoverTone={eyedropperHoverTone}
            isComparingOriginal={isComparingOriginal}
            isLoadingImage={isLoadingImage}
            isAddingLayer={isAddingLayer}
            onSelectLayer={selectLayer}
            onUpdateLayerPlacement={updateLayerPlacement}
            onChangeCropBox={updateCropBox}
            onChangeFreeCrop={updateFreeCrop}
            onEyedropperHoverTone={setEyedropperHoverTone}
            onChangeCurveChannelPoints={updateCurveChannelPoints}
            onDropOverlayFile={addOverlayImage}
          />
          <InspectorSidebar
            selectedLayerName={selectedLayer.name}
            selectedLayerIsBackground={selectedLayer.isBackground}
            selectedLayerVisible={selectedLayer.visible}
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            params={params}
            curvesParams={curvesParams}
            curvesHistogram={curvesHistogram}
            activeCurveChannel={activeCurveChannel}
            isCurvesEyedropperActive={isCurvesEyedropperActive}
            eyedropperHoverTone={eyedropperHoverTone}
            textureParams={textureParams}
            stylizeParams={stylizeParams}
            cropParams={cropParams}
            cropTool={cropTool}
            cropPreset={cropPreset}
            customRatioLabel={customAspectLabel}
            croppedDimensions={selectedLayerCroppedDimensions}
            previewCroppedInCropTab={previewCroppedInCropTab}
            hasToneOrColorEdits={hasToneOrColorEdits}
            hasCurvesEdits={hasCurvesEdits}
            hasStylizeEdits={hasStylizeEdits}
            hasCropOrTransformEdits={hasCropOrTransformEdits}
            disabled={isLoadingImage || isExporting}
            onChangeParam={updateParam}
            onResetParam={resetParam}
            onChangeTextureParam={updateTextureParam}
            onResetTextureParam={resetTextureParam}
            onResetToneAndColor={resetToneAndColorParams}
            onSelectCurveChannel={setActiveCurveChannel}
            onToggleCurvesEyedropper={setIsCurvesEyedropperActive}
            onChangeCurveChannelPoints={updateCurveChannelPoints}
            onResetCurveChannel={resetCurveChannel}
            onApplyCurvePreset={applyCurvePreset}
            onResetCurves={resetCurvesParams}
            onChangeStylizeParam={updateStylizeParam}
            onResetStylizeParam={resetStylizeParam}
            onResetStylize={resetStylizeParams}
            onSelectCropTool={selectCropTool}
            onChangeFreeCrop={updateFreeCrop}
            onSelectCropPreset={selectCropPreset}
            onApplyCustomRatio={applyCustomCropRatio}
            onSetPreviewCropped={setPreviewCroppedInCropTab}
            onChangeCropTransform={updateCropTransform}
            onStepRotation90={stepRotation90}
            onResetCrop={resetCropOnly}
          />
        </main>
      ) : (
        <main className="flex-1 min-h-0 flex overflow-hidden">
          <DropZone
            isLoading={isLoadingImage}
            isRestoringSession={isRestoringSession}
            onSelectFile={uploadImage}
          />
        </main>
      )}

      {documentInfo && exportDimensions && (
        <ExportDialog
          isOpen={isExportDialogOpen}
          isExporting={isExporting}
          exportDimensions={exportDimensions}
          defaultBaseName={defaultExportBaseName}
          onClose={() => setIsExportDialogOpen(false)}
          onConfirmExport={exportFullResolution}
        />
      )}
    </div>
  );
}