import { useEffect, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { CanvasViewport } from "./components/CanvasViewport";
import { DropZone } from "./components/DropZone";
import { ExportDialog } from "./components/ExportDialog";
import { HelpDialog, type HelpSection } from "./components/HelpDialog";
import { InspectorSidebar } from "./components/InspectorSidebar";
import { LayersSidebar } from "./components/LayersSidebar";
import { SplashScreen } from "./components/SplashScreen";
import { TopBar } from "./components/TopBar";
import { usePhotoEditor } from "./hooks/usePhotoEditor";
import type { ExportFormat, InspectorTab } from "./types/editor";

const UNEXPORTED_QUIT_MESSAGE =
  "Project is not saved/exported, do you still want to quit?";

const INSPECTOR_TABS_STORAGE_KEY = "kapri.inspectorVisibleTabs";

type InspectorVisibleTabs = Record<InspectorTab, boolean>;

const DEFAULT_INSPECTOR_VISIBLE_TABS: InspectorVisibleTabs = {
  adjustments: true,
  curves: false,
  effects: true,
  crop: true,
  cutout: false,
};

const INSPECTOR_TAB_ORDER: InspectorTab[] = [
  "adjustments",
  "curves",
  "effects",
  "crop",
  "cutout",
];

function loadInspectorVisibleTabs(): InspectorVisibleTabs {
  try {
    const raw = window.localStorage.getItem(INSPECTOR_TABS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_INSPECTOR_VISIBLE_TABS };
    const parsed = JSON.parse(raw) as Partial<InspectorVisibleTabs>;
    return {
      adjustments:
        typeof parsed.adjustments === "boolean"
          ? parsed.adjustments
          : DEFAULT_INSPECTOR_VISIBLE_TABS.adjustments,
      curves:
        typeof parsed.curves === "boolean"
          ? parsed.curves
          : DEFAULT_INSPECTOR_VISIBLE_TABS.curves,
      effects:
        typeof parsed.effects === "boolean"
          ? parsed.effects
          : DEFAULT_INSPECTOR_VISIBLE_TABS.effects,
      crop:
        typeof parsed.crop === "boolean"
          ? parsed.crop
          : DEFAULT_INSPECTOR_VISIBLE_TABS.crop,
      cutout:
        typeof parsed.cutout === "boolean"
          ? parsed.cutout
          : DEFAULT_INSPECTOR_VISIBLE_TABS.cutout,
    };
  } catch {
    return { ...DEFAULT_INSPECTOR_VISIBLE_TABS };
  }
}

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
    cutoutParams,
    cutoutTool,
    setCutoutTool,
    cutoutBrushRadius,
    setCutoutBrushRadius,
    cutoutBrushHardness,
    setCutoutBrushHardness,
    previewTrimmedInCutoutTab,
    setPreviewTrimmedInCutoutTab,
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
    hasCutoutEdits,
    hasEdits,
    hasUnexportedProject,
    selectedLayerHasResettableState,
    hasVisibleLayers,
    hasClipboardLayer,
    selectedLayerCroppedDimensions,
    exportDimensions,
    showInteractiveCropOverlay,
    showInteractiveCutoutOverlay,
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
    copyLayer,
    cutLayer,
    pasteLayer,
    duplicateLayer,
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
    activateCutoutSourceMode,
    pickCutoutSeedColor,
    updateCutoutParam,
    resetCutoutParam,
    beginCutoutBrushStroke,
    updateActiveCutoutBrushStroke,
    undoLastCutoutBrushStroke,
    clearCutoutBrushStrokes,
    resetCutoutOnly,
    resetAllParams,
    exportFullResolution,
  } = usePhotoEditor();

  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [helpSection, setHelpSection] = useState<HelpSection | null>(null);
  const [zoomScale, setZoomScale] = useState<number | "fit">("fit");
  const [showLayersPanel, setShowLayersPanel] = useState(true);
  const [showInspectorPanel, setShowInspectorPanel] = useState(true);
  const [inspectorVisibleTabs, setInspectorVisibleTabs] =
    useState<InspectorVisibleTabs>(loadInspectorVisibleTabs);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        INSPECTOR_TABS_STORAGE_KEY,
        JSON.stringify(inspectorVisibleTabs)
      );
    } catch {
      // Ignore storage write errors (e.g. private browsing quota restrictions)
    }
  }, [inspectorVisibleTabs]);

  const handleToggleInspectorTab = (tab: InspectorTab) => {
    const nextVisible = !inspectorVisibleTabs[tab];
    const updated: InspectorVisibleTabs = {
      ...inspectorVisibleTabs,
      [tab]: nextVisible,
    };
    setInspectorVisibleTabs(updated);

    if (!nextVisible && activeTab === tab) {
      if (tab === "curves") {
        setIsCurvesEyedropperActive(false);
      }
      const fallbackTab = INSPECTOR_TAB_ORDER.find((id) => updated[id]);
      if (fallbackTab) {
        setActiveTab(fallbackTab);
      }
    }
  };

  const handleSelectInspectorTab = (tab: InspectorTab) => {
    if (!inspectorVisibleTabs[tab]) {
      setInspectorVisibleTabs((prev) => ({ ...prev, [tab]: true }));
    }
    setActiveTab(tab);
  };

  useEffect(() => {
    setZoomScale("fit");
  }, [documentInfo?.id]);

  // Warn via native browser popup when closing/leaving the site with an unexported project
  useEffect(() => {
    if (!hasUnexportedProject) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = UNEXPORTED_QUIT_MESSAGE;
      return UNEXPORTED_QUIT_MESSAGE;
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [hasUnexportedProject]);

  const handleRequestCloseDocument = () => {
    if (hasUnexportedProject && !window.confirm(UNEXPORTED_QUIT_MESSAGE)) {
      return;
    }
    void closeDocument();
  };

  const stepZoom = (delta: number) => {
    setZoomScale((prev) => {
      const current = prev === "fit" ? 1 : prev;
      return Math.min(3, Math.max(0.25, Number((current + delta).toFixed(2))));
    });
  };

  const handleQuickExport = (format: ExportFormat) => {
    if (!documentInfo || !hasVisibleLayers || isExporting) return;
    void exportFullResolution({
      format,
      quality: 0.92,
      fileName: defaultExportBaseName,
    }).catch(() => {
      // Error banner is populated by usePhotoEditor
    });
  };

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
        isExportDialogOpen ||
        helpSection !== null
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
    helpSection,
    undo,
    redo,
  ]);

  // Keyboard shortcuts: Ctrl/Cmd+C (Copy), Ctrl/Cmd+X (Cut), Ctrl/Cmd+V (Paste), Ctrl/Cmd+D (Duplicate)
  useEffect(() => {
    const handleClipboardKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key !== "c" && key !== "x" && key !== "v" && key !== "d") return;

      // Preserve native clipboard actions inside editable text fields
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
        isExporting ||
        isExportDialogOpen ||
        helpSection !== null
      ) {
        return;
      }

      if (key === "c") {
        if (!selectedLayer) return;
        e.preventDefault();
        copyLayer(selectedLayer.id);
      } else if (key === "x") {
        if (isAddingLayer || !selectedLayer || selectedLayer.isBackground) return;
        e.preventDefault();
        cutLayer(selectedLayer.id);
      } else if (key === "v") {
        if (isAddingLayer || !hasClipboardLayer) return;
        e.preventDefault();
        pasteLayer();
      } else if (key === "d") {
        if (isAddingLayer || !selectedLayer) return;
        e.preventDefault();
        duplicateLayer(selectedLayer.id);
      }
    };

    window.addEventListener("keydown", handleClipboardKey);
    return () => window.removeEventListener("keydown", handleClipboardKey);
  }, [
    documentInfo,
    selectedLayer,
    hasClipboardLayer,
    isLoadingImage,
    isAddingLayer,
    isExporting,
    isExportDialogOpen,
    helpSection,
    copyLayer,
    cutLayer,
    pasteLayer,
    duplicateLayer,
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

      if (
        isLoadingImage ||
        isAddingLayer ||
        isExporting ||
        isExportDialogOpen ||
        helpSection !== null
      ) {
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
    helpSection,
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
        hasClipboardLayer={hasClipboardLayer}
        isSelectedLayerBackground={selectedLayer?.isBackground ?? true}
        activeTab={activeTab}
        cropTool={cropTool}
        isCurvesEyedropperActive={isCurvesEyedropperActive}
        isInverted={params.invert}
        zoomScale={zoomScale}
        showLayersPanel={showLayersPanel}
        showInspectorPanel={showInspectorPanel}
        visibleInspectorTabs={inspectorVisibleTabs}
        onSelectFile={uploadImage}
        onAddOverlayImage={addOverlayImage}
        onSetComparing={setIsComparingOriginal}
        onResetAll={resetAllParams}
        onCloseDocument={handleRequestCloseDocument}
        canUndo={canUndo && !isLoadingImage && !isAddingLayer && !isExporting}
        canRedo={canRedo && !isLoadingImage && !isAddingLayer && !isExporting}
        onUndo={undo}
        onRedo={redo}
        onCopyLayer={() => copyLayer()}
        onCutLayer={() => cutLayer()}
        onPasteLayer={pasteLayer}
        onDuplicateLayer={() => duplicateLayer()}
        onOpenExport={() => setIsExportDialogOpen(true)}
        onQuickExport={handleQuickExport}
        onSelectTab={handleSelectInspectorTab}
        onSelectCropTool={selectCropTool}
        onToggleCurvesEyedropper={setIsCurvesEyedropperActive}
        onToggleInvert={() => updateParam("invert", !params.invert)}
        onSetZoomScale={setZoomScale}
        onStepZoom={stepZoom}
        onToggleLayersPanel={() => setShowLayersPanel((v) => !v)}
        onToggleInspectorPanel={() => setShowInspectorPanel((v) => !v)}
        onToggleInspectorTab={handleToggleInspectorTab}
        onOpenHelp={(sec) => setHelpSection(sec)}
      />

      {errorMessage && (
        <div
          role="alert"
          className="px-3.5 py-2 bg-red-950/90 border-b border-red-900/70 text-red-200 text-xs flex items-center justify-between gap-3 shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="truncate">{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={dismissError}
            aria-label="Dismiss error"
            className="p-1 rounded-xs hover:bg-red-900/60 text-red-300 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {documentInfo && selectedLayer && selectedLayerCroppedDimensions ? (
        <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {showLayersPanel && (
            <LayersSidebar
              documentInfo={documentInfo}
              layers={layers}
              selectedLayerId={selectedLayerId}
              previewBlendMode={previewBlendMode}
              disabled={isLoadingImage || isExporting}
              isAddingLayer={isAddingLayer}
              hasClipboardLayer={hasClipboardLayer}
              onAddOverlayImage={addOverlayImage}
              onSelectLayer={selectLayer}
              onToggleVisibility={toggleLayerVisibility}
              onMoveLayerUp={moveLayerUp}
              onMoveLayerDown={moveLayerDown}
              onRemoveLayer={removeLayer}
              onCopyLayer={copyLayer}
              onCutLayer={cutLayer}
              onPasteLayer={pasteLayer}
              onDuplicateLayer={duplicateLayer}
              onResetLayerPlacement={resetLayerPlacement}
              onUpdateLayerOpacity={updateLayerOpacity}
              onUpdateLayerBlendMode={updateLayerBlendMode}
              onPreviewLayerBlendMode={setLayerBlendModePreview}
            />
          )}
          <CanvasViewport
            documentInfo={documentInfo}
            layers={layers}
            selectedLayerId={selectedLayerId}
            previewBlendMode={previewBlendMode}
            isSingleLayerCroppedMode={isSingleLayerCroppedMode}
            cropTool={cropTool}
            lockedPixelRatio={activePresetRatio}
            showCropOverlay={showInteractiveCropOverlay}
            showCutoutOverlay={showInteractiveCutoutOverlay}
            cutoutTool={cutoutTool}
            cutoutBrushRadius={cutoutBrushRadius}
            cutoutBrushHardness={cutoutBrushHardness}
            isCurvesEyedropperActive={
              activeTab === "curves" && isCurvesEyedropperActive
            }
            activeCurveChannel={activeCurveChannel}
            activeCurveChannelPoints={curvesParams[activeCurveChannel]}
            eyedropperHoverTone={eyedropperHoverTone}
            isComparingOriginal={isComparingOriginal}
            isLoadingImage={isLoadingImage}
            isAddingLayer={isAddingLayer}
            hasClipboardLayer={hasClipboardLayer}
            zoomScale={zoomScale}
            onSetZoomScale={setZoomScale}
            onStepZoom={stepZoom}
            onSelectLayer={selectLayer}
            onCopyLayer={copyLayer}
            onCutLayer={cutLayer}
            onPasteLayer={pasteLayer}
            onDuplicateLayer={duplicateLayer}
            onRemoveLayer={removeLayer}
            onUpdateLayerPlacement={updateLayerPlacement}
            onChangeCropBox={updateCropBox}
            onChangeFreeCrop={updateFreeCrop}
            onEyedropperHoverTone={setEyedropperHoverTone}
            onChangeCurveChannelPoints={updateCurveChannelPoints}
            onSelectCutoutTool={setCutoutTool}
            onChangeCutoutBrushRadius={setCutoutBrushRadius}
            onPickCutoutSeedColor={pickCutoutSeedColor}
            onBeginCutoutBrushStroke={beginCutoutBrushStroke}
            onUpdateCutoutBrushStroke={updateActiveCutoutBrushStroke}
            onDropOverlayFile={addOverlayImage}
          />
          {showInspectorPanel && (
            <InspectorSidebar
              selectedLayerName={selectedLayer.name}
              selectedLayerIsBackground={selectedLayer.isBackground}
              selectedLayerVisible={selectedLayer.visible}
              activeTab={activeTab}
              visibleTabs={inspectorVisibleTabs}
              onSelectTab={handleSelectInspectorTab}
              params={params}
              curvesParams={curvesParams}
              curvesHistogram={curvesHistogram}
              activeCurveChannel={activeCurveChannel}
              isCurvesEyedropperActive={isCurvesEyedropperActive}
              eyedropperHoverTone={eyedropperHoverTone}
              textureParams={textureParams}
              stylizeParams={stylizeParams}
              cropParams={cropParams}
              cutoutParams={cutoutParams}
              cutoutTool={cutoutTool}
              cutoutBrushRadius={cutoutBrushRadius}
              cutoutBrushHardness={cutoutBrushHardness}
              previewTrimmedInCutoutTab={previewTrimmedInCutoutTab}
              cropTool={cropTool}
              cropPreset={cropPreset}
              customRatioLabel={customAspectLabel}
              croppedDimensions={selectedLayerCroppedDimensions}
              previewCroppedInCropTab={previewCroppedInCropTab}
              hasToneOrColorEdits={hasToneOrColorEdits}
              hasCurvesEdits={hasCurvesEdits}
              hasStylizeEdits={hasStylizeEdits}
              hasCropOrTransformEdits={hasCropOrTransformEdits}
              hasCutoutEdits={hasCutoutEdits}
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
              onSelectCutoutSourceMode={activateCutoutSourceMode}
              onSelectCutoutTool={setCutoutTool}
              onChangeCutoutBrushRadius={setCutoutBrushRadius}
              onChangeCutoutBrushHardness={setCutoutBrushHardness}
              onSetPreviewTrimmedInCutout={setPreviewTrimmedInCutoutTab}
              onChangeCutoutParam={updateCutoutParam}
              onResetCutoutParam={resetCutoutParam}
              onUndoCutoutBrushStroke={undoLastCutoutBrushStroke}
              onClearCutoutBrushStrokes={clearCutoutBrushStrokes}
              onResetCutout={resetCutoutOnly}
            />
          )}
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

      <SplashScreen />

      <HelpDialog
        isOpen={helpSection !== null}
        initialSection={helpSection ?? "shortcuts"}
        onClose={() => setHelpSection(null)}
      />
    </div>
  );
}
