import { useEffect, useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import { buildExportFileName } from "../engine/export";
import type { ExportFormat, ExportOptions } from "../types/editor";

interface ExportDialogProps {
  isOpen: boolean;
  isExporting: boolean;
  exportDimensions: { width: number; height: number };
  defaultBaseName: string;
  onClose: () => void;
  onConfirmExport: (options: ExportOptions) => Promise<void>;
}

const FORMAT_OPTIONS: {
  value: ExportFormat;
  label: string;
}[] = [
  { value: "image/png", label: "PNG" },
  { value: "image/jpeg", label: "JPEG" },
  { value: "image/webp", label: "WebP" },
];

export function ExportDialog({
  isOpen,
  isExporting,
  exportDimensions,
  defaultBaseName,
  onClose,
  onConfirmExport,
}: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>("image/png");
  const [quality, setQuality] = useState<number>(0.92);
  const [fileName, setFileName] = useState<string>(defaultBaseName);

  useEffect(() => {
    if (isOpen) {
      setFileName(defaultBaseName);
    }
  }, [isOpen, defaultBaseName]);

  useEffect(() => {
    if (!isOpen || isExporting) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, isExporting, onClose]);

  if (!isOpen) return null;

  const isLossy = format !== "image/png";
  const outputFilename = buildExportFileName(fileName, format);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await onConfirmExport({
        format,
        quality,
        fileName: fileName.trim() || defaultBaseName,
      });
      onClose();
    } catch {
      // Error banner handled by parent editor state
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-dialog-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isExporting) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
    >
      <div className="w-full max-w-md retro-window overflow-hidden select-none">
        <div className="px-4 py-3 border-b border-ink-800 bg-[#151515] flex items-center justify-between gap-3">
          <div>
            <h2
              id="export-dialog-title"
              className="text-sm font-semibold text-white"
            >
              Export Image
            </h2>
            <p className="text-[11px] font-mono tabular-nums text-ink-400 mt-0.5">
              {exportDimensions.width} × {exportDimensions.height} px
            </p>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Close export dialog"
            className="retro-btn w-6 h-6 flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4">
          <div>
            <label
              htmlFor="kapri-export-name"
              className="block text-xs font-medium text-ink-200 mb-1.5"
            >
              File name
            </label>
            <input
              id="kapri-export-name"
              type="text"
              value={fileName}
              disabled={isExporting}
              onChange={(e) => setFileName(e.target.value)}
              placeholder="kapri-edited"
              className="retro-well w-full px-2.5 py-2 text-xs text-white placeholder:text-ink-600 focus:outline-none focus:border-ink-500"
            />
            <p className="mt-1 text-[11px] font-mono text-ink-400">
              {outputFilename}
            </p>
          </div>

          <div>
            <span className="block text-xs font-medium text-ink-200 mb-1.5">
              Format
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {FORMAT_OPTIONS.map((option) => {
                const active = format === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setFormat(option.value)}
                    className={`py-1.5 px-3 text-xs font-medium text-center cursor-pointer disabled:opacity-40 ${
                      active ? "retro-btn-active" : "retro-btn"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            {!isLossy && (
              <p className="mt-1.5 text-[11px] text-ink-400">
                Lossless PNG preserving full alpha transparency.
              </p>
            )}
          </div>

          {isLossy && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="kapri-export-quality"
                  className="text-xs font-medium text-ink-200"
                >
                  Quality
                </label>
                <span className="text-xs font-mono tabular-nums text-white">
                  {Math.round(quality * 100)}%
                </span>
              </div>
              <input
                id="kapri-export-quality"
                type="range"
                min={0.5}
                max={1.0}
                step={0.01}
                value={quality}
                disabled={isExporting}
                onChange={(e) => setQuality(parseFloat(e.target.value))}
                className="kapri-slider w-full"
              />
            </div>
          )}

          <div className="pt-2 border-t border-ink-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={onClose}
              className="retro-btn px-3.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={isExporting}
              className="retro-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {isExporting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Rendering...</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 stroke-[2.2]" />
                  <span>Download</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
