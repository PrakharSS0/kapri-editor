import { useRef, useState } from "react";
import { ImagePlus, Loader2, Sparkles, Upload } from "lucide-react";

interface DropZoneProps {
  isLoading: boolean;
  onSelectFile: (file: File) => void;
  onLoadSample: () => void;
}

export function DropZone({
  isLoading,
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
      className="flex-1 flex items-center justify-center p-6 sm:p-12 bg-zinc-950"
    >
      <div
        className={`w-full max-w-xl rounded-2xl border-2 border-dashed p-10 sm:p-14 text-center transition-all duration-150 ${
          isDragging
            ? "border-amber-400 bg-amber-500/10 scale-[1.01]"
            : "border-zinc-800 bg-zinc-900/40 hover:border-zinc-700"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
          onChange={handleInputChange}
          className="hidden"
        />

        <div className="mx-auto w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mb-5 shadow-inner">
          {isLoading ? (
            <Loader2 className="w-7 h-7 text-amber-400 animate-spin" />
          ) : (
            <ImagePlus className="w-7 h-7 text-amber-400" />
          )}
        </div>

        <h2 className="text-lg font-semibold text-zinc-100 tracking-tight">
          {isLoading
            ? "Decoding & Building Linear-RGB Buffers..."
            : "Drop a photo here to begin editing"}
        </h2>

        <p className="mt-2 text-sm text-zinc-400 max-w-md mx-auto leading-relaxed">
          Processed locally inside a dedicated WebAssembly Worker powered by{" "}
          <code className="text-zinc-300 font-mono text-xs bg-zinc-800/80 px-1.5 py-0.5 rounded">
            kornia-rs
          </code>
          . Supports full-resolution JPEG, PNG, WebP, and AVIF.
        </p>

        <div className="mt-7 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => inputRef.current?.click()}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-md shadow-amber-500/15 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Upload className="w-4 h-4 stroke-[2.2]" />
            <span>Choose Image</span>
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={onLoadSample}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>Load Sample Photo</span>
          </button>
        </div>

        <div className="mt-6 flex items-center justify-center gap-4 text-[11px] text-zinc-500 font-medium">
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
