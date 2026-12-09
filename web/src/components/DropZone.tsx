import { useRef, useState } from "react";
import { Loader2, Sparkles, Upload } from "lucide-react";

interface DropZoneProps {
  isLoading: boolean;
  isRestoringSession?: boolean;
  onSelectFile: (file: File) => void;
  onLoadSample: () => void;
}

export function DropZone({
  isLoading,
  isRestoringSession = false,
  onSelectFile,
  onLoadSample,
}: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onSelectFile(file);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = "";
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="flex-1 flex items-center justify-center p-6 sm:p-12 kapri-glow"
    >
      <div
        className={`w-full max-w-xl rounded-2xl border-2 border-dashed p-10 sm:p-14 text-center transition-all duration-150 ${
          isDragging
            ? "border-accent-400 bg-accent-500/10 scale-[1.01]"
            : "border-ink-800 bg-ink-950/60 hover:border-accent-500/40"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
          onChange={handleInputChange}
          className="hidden"
        />

        <div className="mx-auto w-16 h-16 mb-5 flex items-center justify-center">
          {isLoading || isRestoringSession ? (
            <Loader2 className="w-8 h-8 text-accent-400 animate-spin" />
          ) : (
            <img
              src="/logo.svg"
              alt="Kapri logo"
              width={64}
              height={64}
              className="w-16 h-16 rounded-2xl ring-1 ring-accent-500/40 shadow-[0_0_28px_rgba(227,3,252,0.35)] object-cover"
            />
          )}
        </div>

        <h2 className="text-lg font-semibold text-ink-100 tracking-tight">
          {isRestoringSession
            ? "Restoring Local WASM Session..."
            : isLoading
              ? "Decoding & Building Linear-RGB Buffers..."
              : "Drop a photo here to begin editing"}
        </h2>

        <p className="mt-2 text-sm text-ink-400 max-w-md mx-auto leading-relaxed">
          Processed locally inside a dedicated WebAssembly Worker powered by{" "}
          <code className="text-ink-300 font-mono text-xs bg-ink-800/80 px-1.5 py-0.5 rounded">
            kornia-rs
          </code>
          . Supports full-resolution JPEG, PNG, WebP, and AVIF.
        </p>

        <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            disabled={isLoading || isRestoringSession}
            onClick={() => inputRef.current?.click()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-accent-500 hover:bg-accent-400 text-white shadow-md shadow-[0_0_18px_rgba(227,3,252,0.35)] transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Upload className="w-4 h-4 stroke-[2.2]" />
            <span>Choose Image</span>
          </button>

          <button
            type="button"
            disabled={isLoading || isRestoringSession}
            onClick={onLoadSample}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-ink-900 hover:bg-ink-800 text-ink-200 border border-ink-800 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-accent-400" />
            <span>Load Sample Photo</span>
          </button>
        </div>

        <div className="mt-6 flex items-center justify-center gap-4 text-[11px] text-ink-500 font-medium">
          <span>100% Client-Side Privacy</span>
          <span>•</span>
          <span>32-Bit Linear Float Pipeline</span>
          <span>•</span>
          <span>Lossless Full-Res Export</span>
        </div>
      </div>
    </div>
  );
}
