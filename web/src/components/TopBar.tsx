import { useEffect, useRef, useState } from "react";
import logo from "../assets/logo-icon.png";
import {
  Check,
  Download,
  Eye,
  HardDrive,
  Redo2,
  Undo2,
  Zap,
} from "lucide-react";
import type { CropToolMode } from "../types/crop";
import type { ExportFormat, ImageMetadata, InspectorTab } from "../types/editor";
import type { HelpSection } from "./HelpDialog";

type TopMenuId = "file" | "edit" | "view" | "tools" | "export" | "help";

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
  hasClipboardLayer: boolean;
  isSelectedLayerBackground: boolean;
  activeTab: InspectorTab;
  cropTool: CropToolMode;
  isCurvesEyedropperActive: boolean;
  isInverted: boolean;
  zoomScale: number | "fit";
  showLayersPanel: boolean;
  showInspectorPanel: boolean;
  visibleInspectorTabs: Record<InspectorTab, boolean>;
  onSelectFile: (file: File) => void;
  onAddOverlayImage: (file: File) => void;
  onSetComparing: (comparing: boolean) => void;
  onResetAll: () => void;
  onCloseDocument: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onCopyLayer: () => void;
  onCutLayer: () => void;
  onPasteLayer: () => void;
  onDuplicateLayer: () => void;
  onOpenExport: () => void;
  onQuickExport: (format: ExportFormat) => void;
  onSelectTab: (tab: InspectorTab) => void;
  onSelectCropTool: (tool: CropToolMode) => void;
  onToggleCurvesEyedropper: (active: boolean) => void;
  onToggleInvert: () => void;
  onSetZoomScale: (zoom: number | "fit") => void;
  onStepZoom: (delta: number) => void;
  onToggleLayersPanel: () => void;
  onToggleInspectorPanel: () => void;
  onToggleInspectorTab: (tab: InspectorTab) => void;
  onOpenHelp: (section: HelpSection) => void;
}

interface MenuActionItem {
  kind: "item";
  label: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface MenuDividerItem {
  kind: "divider";
}

type MenuEntry = MenuActionItem | MenuDividerItem;

const MENU_TABS: { id: TopMenuId; label: string }[] = [
  { id: "file", label: "File" },
  { id: "edit", label: "Edit" },
  { id: "view", label: "View" },
  { id: "tools", label: "Tools" },
  { id: "export", label: "Export" },
  { id: "help", label: "Help" },
];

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
  hasClipboardLayer,
  isSelectedLayerBackground,
  activeTab,
  cropTool,
  isCurvesEyedropperActive,
  isInverted,
  zoomScale,
  showLayersPanel,
  showInspectorPanel,
  visibleInspectorTabs,
  onSelectFile,
  onAddOverlayImage,
  onSetComparing,
  onResetAll,
  onCloseDocument,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onCopyLayer,
  onCutLayer,
  onPasteLayer,
  onDuplicateLayer,
  onOpenExport,
  onQuickExport,
  onSelectTab,
  onSelectCropTool,
  onToggleCurvesEyedropper,
  onToggleInvert,
  onSetZoomScale,
  onStepZoom,
  onToggleLayersPanel,
  onToggleInspectorPanel,
  onToggleInspectorTab,
  onOpenHelp,
}: TopBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const overlayInputRef = useRef<HTMLInputElement | null>(null);
  const menuBarRef = useRef<HTMLDivElement | null>(null);

  const [openMenu, setOpenMenu] = useState<TopMenuId | null>(null);

  const isBusy = isLoadingImage || isAddingLayer || isExporting;
  const hasDoc = Boolean(metadata);
  const canExport = hasDoc && hasVisibleLayers && !isBusy;

  useEffect(() => {
    if (!openMenu) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && menuBarRef.current?.contains(target)) return;
      setOpenMenu(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpenMenu(null);
      }
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onSelectFile(file);
    }
    e.target.value = "";
  };

  const handleOverlayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onAddOverlayImage(file);
    }
    e.target.value = "";
  };

  const megapixels = metadata
    ? ((metadata.fullWidth * metadata.fullHeight) / 1_000_000).toFixed(1)
    : null;

  const activateTool = (tab: InspectorTab) => {
    if (!showInspectorPanel) {
      onToggleInspectorPanel();
    }
    onSelectTab(tab);
  };

  const buildMenuEntries = (menuId: TopMenuId): MenuEntry[] => {
    switch (menuId) {
      case "file":
        return [
          {
            kind: "item",
            label: hasDoc ? "Open New Image..." : "Open Image...",
            disabled: isBusy,
            onSelect: () => fileInputRef.current?.click(),
          },
          {
            kind: "item",
            label: "Add Overlay Layer...",
            disabled: !hasDoc || isBusy,
            onSelect: () => overlayInputRef.current?.click(),
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Reset Active Layer",
            disabled: !hasDoc || !hasResettableLayerState || isExporting,
            onSelect: onResetAll,
          },
          {
            kind: "item",
            label: "Close Project",
            disabled: !hasDoc || isBusy,
            onSelect: onCloseDocument,
          },
        ];

      case "edit":
        return [
          {
            kind: "item",
            label: "Undo",
            shortcut: "Ctrl+Z",
            disabled: !canUndo,
            onSelect: onUndo,
          },
          {
            kind: "item",
            label: "Redo",
            shortcut: "Ctrl+Shift+Z",
            disabled: !canRedo,
            onSelect: onRedo,
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Cut Layer",
            shortcut: "Ctrl+X",
            disabled: !hasDoc || isBusy || isSelectedLayerBackground,
            onSelect: onCutLayer,
          },
          {
            kind: "item",
            label: "Copy Layer",
            shortcut: "Ctrl+C",
            disabled: !hasDoc || isLoadingImage || isExporting,
            onSelect: onCopyLayer,
          },
          {
            kind: "item",
            label: "Paste Layer",
            shortcut: "Ctrl+V",
            disabled: !hasDoc || isBusy || !hasClipboardLayer,
            onSelect: onPasteLayer,
          },
          {
            kind: "item",
            label: "Duplicate Layer",
            shortcut: "Ctrl+D",
            disabled: !hasDoc || isBusy,
            onSelect: onDuplicateLayer,
          },
        ];

      case "view":
        return [
          {
            kind: "item",
            label: "Zoom In",
            shortcut: "+25%",
            disabled: !hasDoc,
            onSelect: () => onStepZoom(0.25),
          },
          {
            kind: "item",
            label: "Zoom Out",
            shortcut: "-25%",
            disabled: !hasDoc,
            onSelect: () => onStepZoom(-0.25),
          },
          {
            kind: "item",
            label: "Fit to Window",
            shortcut: "FIT",
            checked: hasDoc && zoomScale === "fit",
            disabled: !hasDoc,
            onSelect: () => onSetZoomScale("fit"),
          },
          {
            kind: "item",
            label: "Actual Pixels (100%)",
            shortcut: "1:1",
            checked: hasDoc && zoomScale === 1,
            disabled: !hasDoc,
            onSelect: () => onSetZoomScale(1),
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Compare Original",
            shortcut: "Hold \\",
            checked: hasDoc && isComparingOriginal,
            disabled: !hasDoc || !hasEdits,
            onSelect: () => onSetComparing(!isComparingOriginal),
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Layers Panel",
            checked: hasDoc && showLayersPanel,
            disabled: !hasDoc,
            onSelect: onToggleLayersPanel,
          },
          {
            kind: "item",
            label: "Inspector Panel",
            checked: hasDoc && showInspectorPanel,
            disabled: !hasDoc,
            onSelect: onToggleInspectorPanel,
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Show Adjust Tab",
            checked: visibleInspectorTabs.adjustments,
            onSelect: () => onToggleInspectorTab("adjustments"),
          },
          {
            kind: "item",
            label: "Show Curves Tab",
            checked: visibleInspectorTabs.curves,
            onSelect: () => onToggleInspectorTab("curves"),
          },
          {
            kind: "item",
            label: "Show Effects Tab",
            checked: visibleInspectorTabs.effects,
            onSelect: () => onToggleInspectorTab("effects"),
          },
          {
            kind: "item",
            label: "Show Crop Tab",
            checked: visibleInspectorTabs.crop,
            onSelect: () => onToggleInspectorTab("crop"),
          },
          {
            kind: "item",
            label: "Show Cutout Tab",
            checked: visibleInspectorTabs.cutout,
            onSelect: () => onToggleInspectorTab("cutout"),
          },
        ];

      case "tools":
        return [
          {
            kind: "item",
            label: "Adjustments",
            checked: hasDoc && activeTab === "adjustments",
            disabled: !hasDoc,
            onSelect: () => activateTool("adjustments"),
          },
          {
            kind: "item",
            label: "Tone Curves",
            checked: hasDoc && activeTab === "curves",
            disabled: !hasDoc,
            onSelect: () => activateTool("curves"),
          },
          {
            kind: "item",
            label: "Curves Canvas Eyedropper",
            checked:
              hasDoc && activeTab === "curves" && isCurvesEyedropperActive,
            disabled: !hasDoc || isBusy,
            onSelect: () => {
              const nextActive = !(
                activeTab === "curves" && isCurvesEyedropperActive
              );
              activateTool("curves");
              onToggleCurvesEyedropper(nextActive);
            },
          },
          {
            kind: "item",
            label: "Effects (Dither & Halftone)",
            checked: hasDoc && activeTab === "effects",
            disabled: !hasDoc,
            onSelect: () => activateTool("effects"),
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Box Crop & Transform",
            checked: hasDoc && activeTab === "crop" && cropTool === "box",
            disabled: !hasDoc,
            onSelect: () => {
              activateTool("crop");
              onSelectCropTool("box");
            },
          },
          {
            kind: "item",
            label: "Free Crop (Pen Tool)",
            checked: hasDoc && activeTab === "crop" && cropTool === "pen",
            disabled: !hasDoc,
            onSelect: () => {
              activateTool("crop");
              onSelectCropTool("pen");
            },
          },
          {
            kind: "item",
            label: "Background Cutout (Backdrop & Key)",
            checked: hasDoc && activeTab === "cutout",
            disabled: !hasDoc,
            onSelect: () => activateTool("cutout"),
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Invert Layer Colors",
            checked: hasDoc && isInverted,
            disabled: !hasDoc || isBusy,
            onSelect: onToggleInvert,
          },
        ];

      case "export":
        return [
          {
            kind: "item",
            label: "Export Settings...",
            disabled: !canExport,
            onSelect: onOpenExport,
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "Quick Export PNG",
            disabled: !canExport,
            onSelect: () => onQuickExport("image/png"),
          },
          {
            kind: "item",
            label: "Quick Export JPEG",
            disabled: !canExport,
            onSelect: () => onQuickExport("image/jpeg"),
          },
          {
            kind: "item",
            label: "Quick Export WebP",
            disabled: !canExport,
            onSelect: () => onQuickExport("image/webp"),
          },
        ];

      case "help":
        return [
          {
            kind: "item",
            label: "Keyboard Shortcuts...",
            onSelect: () => onOpenHelp("shortcuts"),
          },
          {
            kind: "item",
            label: "About Kapri Editor...",
            onSelect: () => onOpenHelp("about"),
          },
          { kind: "divider" },
          {
            kind: "item",
            label: "GitHub Repository",
            onSelect: () => {
              window.open(
                "https://github.com/PrakharSS0/kapri-editor",
                "_blank",
                "noopener,noreferrer"
              );
            },
          },
        ];
    }
  };

  return (
    <header className="relative z-40 h-11 shrink-0 border-b border-ink-800 bg-[#0f0f0f] px-3 flex items-center justify-between gap-3 select-none">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={overlayInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
        onChange={handleOverlayChange}
        className="hidden"
      />

      <div className="flex items-center gap-2.5 min-w-0">
        <a
          href="https://github.com/PrakharSS0/kapri-editor"
          target="_blank"
          rel="noopener noreferrer"
          title="Open Kapri Editor on GitHub"
          aria-label="Open Kapri Editor GitHub repository"
          className="flex items-center gap-2 pr-2.5 border-r border-ink-800 shrink-0 hover:opacity-80 transition-opacity cursor-pointer"
        >
          <img
            src={logo}
            alt="Kapri logo"
            width={24}
            height={24}
            className="w-6 h-6 object-cover"
          />
          <span className="text-xs font-semibold tracking-tight text-white">
            Kapri
          </span>
        </a>

        <nav
          ref={menuBarRef}
          aria-label="Main menu bar"
          className="flex items-center gap-1"
        >
          {MENU_TABS.map((tab) => {
            const isOpen = openMenu === tab.id;
            const entries = isOpen ? buildMenuEntries(tab.id) : [];

            return (
              <div key={tab.id} className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setOpenMenu((prev) => (prev === tab.id ? null : tab.id))
                  }
                  onMouseEnter={() => {
                    if (openMenu !== null && openMenu !== tab.id) {
                      setOpenMenu(tab.id);
                    }
                  }}
                  className={`px-2.5 py-1 text-xs font-medium cursor-pointer ${
                    isOpen ? "retro-btn-active" : "retro-btn"
                  }`}
                >
                  {tab.label}
                </button>

                {isOpen && (
                  <div
                    role="menu"
                    aria-label={`${tab.label} menu`}
                    className="absolute left-0 top-full mt-1 w-58 retro-window py-1 z-50"
                  >
                    {entries.map((entry, idx) => {
                      if (entry.kind === "divider") {
                        return (
                          <div
                            key={`div-${idx}`}
                            className="my-1 border-t border-ink-800"
                          />
                        );
                      }

                      return (
                        <button
                          key={entry.label}
                          type="button"
                          role="menuitem"
                          disabled={entry.disabled}
                          onClick={() => {
                            setOpenMenu(null);
                            entry.onSelect();
                          }}
                          className="w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-3 text-ink-100 hover:bg-white hover:text-black disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-100 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0">
                              {entry.checked && (
                                <Check className="w-3.5 h-3.5 stroke-[2.2]" />
                              )}
                            </span>
                            <span className="truncate">{entry.label}</span>
                          </span>
                          {entry.shortcut && (
                            <span className="font-mono text-[10px] opacity-65 shrink-0">
                              {entry.shortcut}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        {metadata ? (
          <>
            <div className="hidden lg:flex items-center gap-2 min-w-0 text-[11px] text-ink-400">
              <span
                className="text-ink-200 truncate max-w-44"
                title={metadata.fileName}
              >
                {metadata.fileName}
              </span>
              <span className="font-mono tabular-nums text-ink-400 shrink-0">
                {metadata.fullWidth}×{metadata.fullHeight} ({megapixels} MP)
              </span>
              {layerCount > 1 && (
                <span className="retro-well px-1.5 py-0.5 font-mono tabular-nums text-ink-200 shrink-0">
                  {layerCount} layers
                </span>
              )}
              {lastRenderMs !== null && (
                <span
                  className="retro-well inline-flex items-center gap-1 px-1.5 py-0.5 font-mono tabular-nums text-ink-300 shrink-0"
                  title="WASM worker render time"
                >
                  <Zap className="w-3 h-3" />
                  {lastRenderMs.toFixed(1)} ms
                </span>
              )}
              {isSessionSaved && (
                <span
                  className="hidden xl:inline-flex items-center gap-1 text-ink-400 shrink-0"
                  title="Session saved locally in browser storage"
                >
                  <HardDrive className="w-3 h-3" />
                  <span>Saved</span>
                </span>
              )}
            </div>

            <div className="inline-flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                className="retro-btn px-2 py-1 text-xs font-medium cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Shift+Z / Ctrl+Y)"
                aria-label="Redo"
                className="retro-btn px-2 py-1 text-xs font-medium cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onPointerDown={() => onSetComparing(true)}
              onPointerUp={() => onSetComparing(false)}
              onPointerLeave={() => onSetComparing(false)}
              onPointerCancel={() => onSetComparing(false)}
              disabled={!hasEdits}
              title="Press and hold (or hold Backslash \) to compare original"
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0 ${
                isComparingOriginal ? "retro-btn-active" : "retro-btn"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Compare</span>
            </button>

            <button
              type="button"
              onClick={onOpenExport}
              disabled={!canExport}
              title="Export full-resolution composite"
              className="retro-btn-primary inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
            >
              <Download className="w-3.5 h-3.5 stroke-[2.2]" />
              <span>Export</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isBusy}
            className="retro-btn-primary px-3 py-1 text-xs font-semibold cursor-pointer disabled:opacity-40"
          >
            Open Image
          </button>
        )}
      </div>
    </header>
  );
}
