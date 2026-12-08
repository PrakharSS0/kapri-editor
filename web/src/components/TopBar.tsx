import { useRef } from "react";
import {
  Aperture,
  Download,
  Eye,
  FolderOpen,
  ImagePlus,
  RotateCcw,
  Zap,
} from "lucide-react";
import type { ImageMetadata } from "../types/editor";

interface TopBarProps {
  metadata: ImageMetadata | null;
  layerCount: number;
  lastRenderMs: number | null;
  hasEdits: boolean;
  hasResettableLayerState: boolean;
  hasVisibleLayers: boolean;
  isComparingOriginal: boolean;
  isLoadingImage: boolean;
  isAddingLayer: boolean;
  isExporting: boolean;
  onSelectFile: (file: File) => void;
  onAddOverlayImage: (file: File) => void;
  onSetComparing: (comparing: boolean) => void;
  onResetAll: () => void;
  onOpenExport: () => void;
}

export function TopBar({
  metadata,
  layerCount,
  lastRenderMs,
  hasEdits,
  hasResettableLayerState,
  hasVisibleLayers,
  isComparingOriginal,
  isLoadingImage,
  isAddingLayer,
  isExporting,
  onSelectFile,
  onAddOverlayImage,
  onSetComparing,
  onResetAll,
  onOpenExport,
}: TopBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const addImageInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = "";
  };

  const handleOverlayFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onAddOverlayImage(file);
    }
    e.target.value = "";
  };

  const megapixels = metadata
    ? ((metadata.fullWidth * metadata.fullHeight) / 1_000_000).toFixed(1)
    : null;

  return (
    <header className="h-14 shrink-0 border-b border-zinc-800/80 bg-zinc-950/95 px-4 flex items-center justify-between gap-4 select-none">
      {/* Brand + Engine Telemetry */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400 to-orange-600 flex items-center justify-center shadow-md shadow-amber-500/15">
            <Aperture className="w-4.5 h-4.5 text-zinc-950 stroke-[2.3]" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-semibold tracking-tight text-zinc-100 leading-none">
              Kapri Editor
            </span>
            <span className="text-[10px] font-medium text-zinc-500 tracking-wide uppercase mt-0.5">
              kornia-rs · Linear RGB WASM
            </span>
          </div>
        </div>

        {metadata && (
          <div className="hidden md:flex items-center gap-2 ml-3 pl-3 border-l border-zinc-800 min-w-0">
            <span
              className="text-xs font-medium text-zinc-300 truncate max-w-[200px]"
              title={metadata.fileName}
            >
              {metadata.fileName}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] font-mono text-zinc-400 shrink-0">
              {metadata.fullWidth} × {metadata.fullHeight} ({megapixels} MP)
            </span>
            {layerCount > 1 && (
              <span className="px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-[11px] font-mono text-amber-300 shrink-0">
                {layerCount} layers
              </span>
            )}
            {lastRenderMs !== null && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-950/50 border border-emerald-800/40 text-[11px] font-mono text-emerald-400 shrink-0"
                title="WASM Linear-RGB kernel execution time in Web Worker"
              >
                <Zap className="w-3 h-3" />
                {lastRenderMs.toFixed(1)} ms
              </span>
            )}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 shrink-0">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
          onChange={handleFileChange}
          className="hidden"
        />

        <input
          ref={addImageInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
          onChange={handleOverlayFileChange}
          className="hidden"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isLoadingImage || isAddingLayer || isExporting}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition-colors disabled:opacity-50 cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
          <span>{metadata ? "Open New" : "Open Photo"}</span>
        </button>

        {metadata && (
          <>
            <button
              type="button"
              onClick={() => addImageInputRef.current?.click()}
              disabled={isLoadingImage || isAddingLayer || isExporting}
              title="Add an image overlay layer on top of the canvas"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 transition-colors disabled:opacity-50 cursor-pointer"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Add Image</span>
            </button>

            <button
              type="button"
              onPointerDown={() => onSetComparing(true)}
              onPointerUp={() => onSetComparing(false)}
              onPointerLeave={() => onSetComparing(false)}
              onPointerCancel={() => onSetComparing(false)}
              disabled={!hasEdits}
              title="Press and hold (or hold Backslash \) to compare original image"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isComparingOriginal
                  ? "bg-amber-500/20 border-amber-500/50 text-amber-300"
                  : "bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Compare</span>
            </button>

            <button
              type="button"
              onClick={onResetAll}
              disabled={!hasResettableLayerState || isExporting}
              title="Reset selected layer adjustments & position"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset</span>
            </button>

            <button
              type="button"
              onClick={onOpenExport}
              disabled={isExporting || isLoadingImage || isAddingLayer || !hasVisibleLayers}
              title={
                hasVisibleLayers
                  ? "Export full-resolution composite"
                  : "Enable at least one visible layer to export"
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm shadow-amber-500/20 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 stroke-[2.3]" />
              <span>Export Full-Res</span>
            </button>
          </>
        )}
      </div>
    </header>
  );
}
