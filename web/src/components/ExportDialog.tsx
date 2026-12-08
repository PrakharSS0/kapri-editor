import { useEffect, useState } from "react";
import { Download, FileImage, Loader2, X } from "lucide-react";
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

const FORMAT_CHOICES: {
  value: ExportFormat;
  label: string;
  badge: string;
  description: string;
}[] = [
  {
    value: "image/png",
    label: "PNG",
    badge: "Lossless",
    description: "Bit-exact RGB & transparency preservation",
  },
  {
    value: "image/jpeg",
    label: "JPEG",
    badge: "Compact",
    description: "Universal photographic compatibility",
  },
  {
    value: "image/webp",
    label: "WebP",
    badge: "Modern Web",
    description: "High compression efficiency with alpha support",
  },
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
              <FileImage className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h2
                id="export-dialog-title"
                className="text-sm font-semibold text-zinc-100"
              >
                Export Full-Resolution Image
              </h2>
              <p className="text-xs text-zinc-400 font-mono">
                {exportDimensions.width} × {exportDimensions.height} px · Linear-RGB Render
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded-lg hover:bg-zinc-900 text-zinc-400 hover:text-zinc-100 transition-colors disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-5">
          {/* File Name */}
          <div>
            <label
              htmlFor="kapri-export-name"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              File Name
            </label>
            <input
              id="kapri-export-name"
              type="text"
              value={fileName}
              disabled={isExporting}
              onChange={(e) => setFileName(e.target.value)}
              placeholder="kapri-edited"
              className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500 transition-colors"
            />
            <p className="mt-1 text-[11px] font-mono text-zinc-500">
              Output: {outputFilename}
            </p>
          </div>

          {/* Format Selection */}
          <div>
            <span className="block text-xs font-medium text-zinc-300 mb-2">
              Format
            </span>
            <div className="grid grid-cols-3 gap-2">
              {FORMAT_CHOICES.map((choice) => {
                const active = format === choice.value;
                return (
                  <button
                    key={choice.value}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setFormat(choice.value)}
                    className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? "bg-amber-500/15 border-amber-500 text-zinc-100"
                        : "bg-zinc-900/60 border-zinc-800 hover:border-zinc-700 text-zinc-300"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold">{choice.label}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                          active
                            ? "bg-amber-500/25 text-amber-300"
                            : "bg-zinc-800 text-zinc-400"
                        }`}
                      >
                        {choice.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-[10px] text-zinc-400 leading-snug">
                      {choice.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quality Slider (JPEG / WebP) */}
          {isLossy && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="kapri-export-quality"
                  className="text-xs font-medium text-zinc-300"
                >
                  Encoding Quality
                </label>
                <span className="text-xs font-mono text-amber-300">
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

          {/* Actions */}
          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isExporting}
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-medium bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 transition-colors disabled:opacity-40 cursor-pointer"
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-md shadow-amber-500/20 transition-colors disabled:opacity-60 cursor-pointer"
            >
              {isExporting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    Rendering {exportDimensions.width}×{exportDimensions.height}...
                  </span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 stroke-[2.3]" />
                  <span>Download {outputFilename}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
