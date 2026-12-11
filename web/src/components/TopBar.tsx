import { useRef } from "react";
import logo from '../assets/logo.svg'
import {
  Download,
  Eye,
  FolderOpen,
  HardDrive,
  ImagePlus,
  RotateCcw,
  X,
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
  isSessionSaved: boolean;
  onSelectFile: (file: File) => void;
  onAddOverlayImage: (file: File) => void;
  onSetComparing: (comparing: boolean) => void;
  onResetAll: () => void;
  onCloseDocument: () => void;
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
  isSessionSaved,
  onSelectFile,
  onAddOverlayImage,
  onSetComparing,
  onResetAll,
  onCloseDocument,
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
    <header className="relative h-14 shrink-0 border-b border-ink-800/80 bg-black px-4 flex items-center justify-between gap-4 select-none">
      <div className="pointer-events-none absolute inset-x-0 -bottom-px h-px bg-gradient-to-r from-transparent via-accent-500/50 to-transparent" />
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2.5">
          <img
            src={logo}
            alt="Kapri logo"
            width={32}
            height={32}
            className="w-8 h-8 rounded-lg ring-1 ring-accent-500/40 shadow-[0_0_16px_rgba(227,3,252,0.35)] object-cover"
          />
          <div className="flex flex-col">
            <span className="text-sm font-semibold tracking-tight text-white leading-none">
              Kapri Editor
            </span>
            <span className="text-[10px] font-medium text-ink-500 tracking-wide uppercase mt-0.5">
              kornia-rs · WASM
            </span>
          </div>
        </div>

        {metadata && (
          <div className="hidden md:flex items-center gap-2 ml-3 pl-3 border-l border-ink-800 min-w-0">
            <span
              className="text-xs font-medium text-ink-300 truncate max-w-[200px]"
              title={metadata.fileName}
            >
              {metadata.fileName}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-ink-900 border border-ink-800 text-[11px] font-mono text-ink-400 shrink-0">
              {metadata.fullWidth} × {metadata.fullHeight} ({megapixels} MP)
            </span>
            {layerCount > 1 && (
              <span className="px-2 py-0.5 rounded-md bg-accent-500/12 border border-accent-500/30 text-[11px] font-mono text-accent-300 shrink-0">
                {layerCount} layers
              </span>
            )}
            {lastRenderMs !== null && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent-950/40 border border-accent-800/50 text-[11px] font-mono text-accent-300 shrink-0"
                title="WASM Linear-RGB kernel execution time in Web Worker"
              >
                <Zap className="w-3 h-3" />
                {lastRenderMs.toFixed(1)} ms
              </span>
            )}
            {isSessionSaved && (
              <span
                className="hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-ink-900 border border-ink-800 text-[11px] font-medium text-ink-300 shrink-0"
                title="Image buffers and edits are persisted locally via WebAssembly binary containers"
              >
                <HardDrive className="w-3 h-3 text-accent-400" />
                Saved locally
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
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-ink-900 hover:bg-ink-800 text-ink-200 border border-ink-800 transition-colors disabled:opacity-50 cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5 text-ink-400" />
          <span>{metadata ? "Open New" : "Open Photo"}</span>
        </button>

        {metadata && (
          <>
            <button
              type="button"
              onClick={() => addImageInputRef.current?.click()}
              disabled={isLoadingImage || isAddingLayer || isExporting}
              title="Add an image overlay layer on top of the canvas"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-500/15 hover:bg-accent-500/25 text-accent-300 border border-accent-500/40 transition-colors disabled:opacity-50 cursor-pointer"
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
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${isComparingOriginal
                ? "bg-accent-500/20 border-accent-500/50 text-accent-300"
                : "bg-ink-900 hover:bg-ink-800 border-ink-800 text-ink-300"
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-ink-900 hover:bg-ink-800 text-ink-300 border border-ink-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset</span>
            </button>

            <button
              type="button"
              onClick={onCloseDocument}
              disabled={isLoadingImage || isAddingLayer || isExporting}
              title="Close active project and clear locally saved session"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-ink-900 hover:bg-red-950/60 text-ink-300 hover:text-red-200 border border-ink-800 hover:border-red-800/60 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Close</span>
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
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-accent-500 hover:bg-accent-400 text-white shadow-sm shadow-[0_0_18px_rgba(227,3,252,0.35)] transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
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
