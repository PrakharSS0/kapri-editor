import { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";

export type HelpSection = "shortcuts" | "about";

interface HelpDialogProps {
  isOpen: boolean;
  initialSection?: HelpSection;
  onClose: () => void;
}

const SHORTCUT_ROWS: { keys: string; action: string }[] = [
  { keys: "Ctrl + Z", action: "Undo last edit or layer change" },
  { keys: "Ctrl + Shift + Z / Ctrl + Y", action: "Redo undone change" },
  { keys: "Ctrl + X", action: "Cut selected overlay layer" },
  { keys: "Ctrl + C", action: "Copy selected layer or object" },
  { keys: "Ctrl + V", action: "Paste copied or cut layer" },
  { keys: "Ctrl + D", action: "Duplicate selected layer" },
  { keys: "Right-click layer / canvas", action: "Open Cut, Copy, Paste, and Duplicate menu" },
  { keys: "Hold \\", action: "Compare active edits against original image" },
  { keys: "Shift + Drag", action: "Snap layer movement to margins and center guides" },
  { keys: "Backspace", action: "Delete selected overlay layer" },
  { keys: "Double-click slider", action: "Reset parameter to neutral value" },
  { keys: "Click / Double-click curve", action: "Add control point or remove interior point" },
  { keys: "[ / ]", action: "Decrease or increase Cutout touch-up brush size" },
  { keys: "Esc", action: "Exit active Cutout / Curves sampler or clear open Pen path" },
  { keys: "Enter", action: "Close freeform Pen polygon path" },
  { keys: "Right-click / Alt-click", action: "Delete vertex on closed Pen crop shape" },
];

export function HelpDialog({
  isOpen,
  initialSection = "shortcuts",
  onClose,
}: HelpDialogProps) {
  const [section, setSection] = useState<HelpSection>(initialSection);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
    }
  }, [isOpen, initialSection]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-dialog-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
    >
      <div className="w-full max-w-lg retro-window overflow-hidden select-none">
        <div className="px-4 py-3 border-b border-ink-800 bg-[#151515] flex items-center justify-between gap-3">
          <h2
            id="help-dialog-title"
            className="text-sm font-semibold text-white"
          >
            Help &amp; Reference
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help dialog"
            className="retro-btn w-6 h-6 flex items-center justify-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setSection("shortcuts")}
              className={`py-1.5 px-3 text-xs font-medium cursor-pointer ${
                section === "shortcuts" ? "retro-btn-active" : "retro-btn"
              }`}
            >
              Keyboard Shortcuts
            </button>
            <button
              type="button"
              onClick={() => setSection("about")}
              className={`py-1.5 px-3 text-xs font-medium cursor-pointer ${
                section === "about" ? "retro-btn-active" : "retro-btn"
              }`}
            >
              About Kapri
            </button>
          </div>

          {section === "shortcuts" ? (
            <div className="retro-well divide-y divide-ink-800 max-h-80 overflow-y-auto">
              {SHORTCUT_ROWS.map((row) => (
                <div
                  key={row.keys}
                  className="px-3 py-2 flex items-center justify-between gap-4 text-xs"
                >
                  <span className="text-ink-200">{row.action}</span>
                  <kbd className="px-2 py-0.5 bg-[#181818] border border-ink-700 font-mono text-[11px] text-ink-100 shrink-0">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3 text-xs text-ink-300 leading-relaxed">
              <p>
                Kapri Editor is a client-side non-destructive photo editor built
                with React, TypeScript, and a Rust/WebAssembly image-processing
                worker powered by <code className="font-mono text-ink-100">kornia-rs</code>.
              </p>
              <ul className="list-disc pl-4 space-y-1 text-ink-300">
                <li>32-bit Linear-RGB exposure, highlights/shadows, clarity, and unsharp mask</li>
                <li>Perceptual sRGB master and RGB channel curves with live histogram</li>
                <li>Multi-layer compositing with 28 blending modes</li>
                <li>Ordered dithering matrices, error diffusion, and print halftones</li>
                <li>Aspect-locked box crop and polygon Pen free-crop masks</li>
                <li>Perceptual CIELAB backdrop &amp; color keying with touch-up brush and halo defringing</li>
              </ul>
              <div className="pt-1">
                <a
                  href="https://github.com/PrakharSS0/kapri-editor"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="retro-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white"
                >
                  <span>View on GitHub</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          )}

          <div className="flex justify-end pt-2 border-t border-ink-800">
            <button
              type="button"
              onClick={onClose}
              className="retro-btn-primary px-4 py-1.5 text-xs font-semibold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
