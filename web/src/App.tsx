import { useEffect, useState } from "react";
import { AlertCircle, X } from "lucide-react";
import { AdjustmentsPanel } from "./components/AdjustmentsPanel";
import { CanvasViewport } from "./components/CanvasViewport";
import { DropZone } from "./components/DropZone";
import { ExportDialog } from "./components/ExportDialog";
import { TopBar } from "./components/TopBar";
import { usePhotoEditor } from "./hooks/usePhotoEditor";

export function App() {
  const {
    params,
    hasEdits,
    metadata,
    activePreview,
    lastRenderMs,
    isLoadingImage,
    isExporting,
    isComparingOriginal,
    errorMessage,
    defaultExportBaseName,
    setIsComparingOriginal,
    dismissError,
    uploadImage,
    loadSamplePhoto,
    updateParam,
    resetParam,
    resetAllParams,
    exportFullResolution,
  } = usePhotoEditor();

  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);

  // Keyboard shortcut: hold Backslash (`\`) to toggle instant Before/After preview
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }
      if (e.key === "\\" && metadata && hasEdits) {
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
  }, [metadata, hasEdits, setIsComparingOriginal]);

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      <TopBar
        metadata={metadata}
        lastRenderMs={lastRenderMs}
        hasEdits={hasEdits}
        isComparingOriginal={isComparingOriginal}
        isLoadingImage={isLoadingImage}
        isExporting={isExporting}
        onSelectFile={uploadImage}
        onSetComparing={setIsComparingOriginal}
        onResetAll={resetAllParams}
        onOpenExport={() => setIsExportDialogOpen(true)}
      />

      {/* Error Notification Banner */}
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

      {/* Main Editor Workspace */}
      {metadata && activePreview ? (
        <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <CanvasViewport
            preview={activePreview}
            metadata={metadata}
            isComparingOriginal={isComparingOriginal}
            isLoadingImage={isLoadingImage}
            onDropNewFile={uploadImage}
          />
          <AdjustmentsPanel
            params={params}
            disabled={isLoadingImage || isExporting}
            onChange={updateParam}
            onResetParam={resetParam}
            onResetAll={resetAllParams}
          />
        </main>
      ) : (
        <main className="flex-1 min-h-0 flex overflow-hidden">
          <DropZone
            isLoading={isLoadingImage}
            onSelectFile={uploadImage}
            onLoadSample={loadSamplePhoto}
          />
        </main>
      )}

      {/* Full-Resolution Export Modal */}
      {metadata && (
        <ExportDialog
          isOpen={isExportDialogOpen}
          isExporting={isExporting}
          metadata={metadata}
          defaultBaseName={defaultExportBaseName}
          onClose={() => setIsExportDialogOpen(false)}
          onConfirmExport={exportFullResolution}
        />
      )}
    </div>
  );
}
