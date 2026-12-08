import { useEffect, useRef, useState } from "react";
import { Loader2, Maximize2, Upload, ZoomIn, ZoomOut } from "lucide-react";
import { CropOverlay } from "./CropOverlay";
import type { RenderedPreviewImage } from "../hooks/usePhotoEditor";
import type { CropParamsData } from "../types/crop";
import type { ImageMetadata } from "../types/editor";

interface CanvasViewportProps {
  preview: RenderedPreviewImage;
  metadata: ImageMetadata;
  crop: CropParamsData;
  lockedPixelRatio: number | null;
  showCropOverlay: boolean;
  isComparingOriginal: boolean;
  isLoadingImage: boolean;
  onChangeCropBox: (
    box: Pick<CropParamsData, "cropX" | "cropY" | "cropW" | "cropH">
  ) => void;
  onDropNewFile: (file: File) => void;
}

export function CanvasViewport({
  preview,
  metadata,
  crop,
  lockedPixelRatio,
  showCropOverlay,
  isComparingOriginal,
  isLoadingImage,
  onChangeCropBox,
  onDropNewFile,
}: CanvasViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoomScale, setZoomScale] = useState<number | "fit">("fit");
  const [isDragOverlay, setIsDragOverlay] = useState(false);

  // Paint latest WASM preview ImageData onto the backing HTML5 Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (canvas.width !== preview.width || canvas.height !== preview.height) {
      canvas.width = preview.width;
      canvas.height = preview.height;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(preview.imageData, 0, 0);
  }, [preview]);

  // Reset zoom to fit when a different image is uploaded
  useEffect(() => {
    setZoomScale("fit");
  }, [metadata.fileName, metadata.fullWidth, metadata.fullHeight]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverlay(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setIsDragOverlay(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverlay(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onDropNewFile(file);
    }
  };

  const stepZoom = (delta: number) => {
    setZoomScale((prev) => {
      const current = prev === "fit" ? 1 : prev;
      return Math.min(3, Math.max(0.25, Number((current + delta).toFixed(2))));
    });
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 min-h-0 flex flex-col bg-zinc-950 overflow-hidden select-none"
    >
      {/* Canvas Stage */}
      <div
        className={`flex-1 min-h-0 flex items-center justify-center p-4 sm:p-8 ${
          zoomScale === "fit" ? "overflow-hidden" : "overflow-auto"
        }`}
      >
        <div
          className={`relative shadow-2xl shadow-black/70 ring-1 ring-zinc-800/90 kapri-checkerboard rounded-sm ${
            zoomScale === "fit"
              ? "max-w-full max-h-full flex items-center justify-center"
              : "shrink-0"
          }`}
        >
          <canvas
            ref={canvasRef}
            style={
              zoomScale === "fit"
                ? {
                    maxWidth: "100%",
                    maxHeight: "calc(100vh - 8.5rem)",
                    width: "auto",
                    height: "auto",
                  }
                : {
                    width: `${Math.round(preview.width * zoomScale)}px`,
                    height: `${Math.round(preview.height * zoomScale)}px`,
                  }
            }
            className="block"
          />

          {/* Interactive Rule-of-Thirds Crop Box Overlay */}
          {showCropOverlay && (
            <CropOverlay
              crop={crop}
              lockedPixelRatio={lockedPixelRatio}
              fullWidth={metadata.fullWidth}
              fullHeight={metadata.fullHeight}
              onChangeCropBox={onChangeCropBox}
            />
          )}

          {/* Before / After Compare Pill */}
          {isComparingOriginal && (
            <div className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded-md bg-zinc-950/85 backdrop-blur-sm border border-amber-500/40 text-[11px] font-semibold uppercase tracking-wider text-amber-300 shadow-lg">
              Original (Unedited)
            </div>
          )}
        </div>
      </div>

      {/* Bottom Floating Viewport HUD */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-xl bg-zinc-900/90 backdrop-blur-md border border-zinc-800 shadow-lg text-xs text-zinc-300">
        <button
          type="button"
          onClick={() => stepZoom(-0.25)}
          title="Zoom out"
          className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setZoomScale("fit")}
          title="Fit image to viewport"
          className={`px-2 py-1 rounded-lg font-mono text-[11px] transition-colors cursor-pointer ${
            zoomScale === "fit"
              ? "bg-zinc-800 text-amber-400 font-semibold"
              : "hover:bg-zinc-800 text-zinc-300"
          }`}
        >
          {zoomScale === "fit" ? "FIT" : `${Math.round(zoomScale * 100)}%`}
        </button>

        <button
          type="button"
          onClick={() => setZoomScale(1)}
          title="1:1 Preview Pixels"
          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
            zoomScale === 1
              ? "bg-zinc-800 text-amber-400"
              : "hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
          }`}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => stepZoom(0.25)}
          title="Zoom in"
          className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>

        <span className="mx-1.5 h-3.5 w-px bg-zinc-800" />
        <span className="px-1.5 text-[11px] font-mono text-zinc-500">
          Preview {preview.width}×{preview.height}
        </span>
      </div>

      {/* Loading Spinner Overlay */}
      {isLoadingImage && (
        <div className="absolute inset-0 bg-zinc-950/75 backdrop-blur-xs flex flex-col items-center justify-center gap-3 z-30">
          <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
          <span className="text-sm font-medium text-zinc-200">
            Building Linear-RGB WASM Cache...
          </span>
        </div>
      )}

      {/* Drag & Drop Replacement Overlay */}
      {isDragOverlay && (
        <div className="absolute inset-3 rounded-2xl border-2 border-dashed border-amber-400 bg-zinc-950/85 backdrop-blur-xs flex flex-col items-center justify-center gap-2 z-40 pointer-events-none">
          <Upload className="w-8 h-8 text-amber-400" />
          <span className="text-sm font-semibold text-zinc-100">
            Drop image to replace active photo
          </span>
        </div>
      )}
    </div>
  );
}
