import { useRef, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import logo from "../assets/logo.svg";

interface DropZoneProps {
  isLoading: boolean;
  isRestoringSession?: boolean;
  onSelectFile: (file: File) => void;
}

export function DropZone({
  isLoading,
  isRestoringSession = false,
  onSelectFile,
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
      className="flex-1 flex items-center justify-center p-6 sm:p-12 kapri-stage select-none"
    >
      <div
        className={`w-full max-w-md p-8 sm:p-10 text-center border transition-colors ${
          isDragging
            ? "border-dashed border-white bg-[#141414]"
            : "border-ink-800 bg-[#101010]"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
          onChange={handleInputChange}
          className="hidden"
        />

        <div className="mx-auto w-12 h-12 mb-4 flex items-center justify-center">
          {isLoading || isRestoringSession ? (
            <Loader2 className="w-6 h-6 text-white animate-spin" />
          ) : (
            <img
              src={logo}
              alt="Kapri logo"
              width={48}
              height={48}
              className="w-12 h-12 border border-ink-700 object-cover"
            />
          )}
        </div>

        <h1 className="text-sm font-semibold text-white">
          {isRestoringSession
            ? "Restoring saved session..."
            : isLoading
              ? "Loading image..."
              : "Open an image to start editing"}
        </h1>

        <p className="mt-1.5 text-xs text-ink-400 leading-relaxed">
          Drag and drop an image anywhere on this workspace, or browse from your
          device. Supports JPEG, PNG, WebP, AVIF, BMP, and GIF.
        </p>

        <div className="mt-5 flex items-center justify-center">
          <button
            type="button"
            disabled={isLoading || isRestoringSession}
            onClick={() => inputRef.current?.click()}
            className="retro-btn-primary inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5 stroke-[2.2]" />
            <span>Open Image...</span>
          </button>
        </div>
      </div>
    </div>
  );
}
