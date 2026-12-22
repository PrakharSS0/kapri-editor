import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  Blend,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  Loader2,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  BLEND_MODE_GROUPS,
  BLEND_MODE_OPTIONS,
  DEFAULT_BLEND_MODE,
  getBlendModeOption,
  type BlendMode,
} from "../types/blend";
import {
  ContextMenu,
  type ContextMenuEntry,
} from "./ContextMenu";
import {
  DEFAULT_BACKGROUND_PLACEMENT,
  computeInitialOverlayPlacement,
  hasLayerEdits,
  isDefaultPlacement,
  type DocumentInfo,
  type LayerState,
  type RenderedPreviewImage,
} from "../types/layers";

interface LayersSidebarProps {
  documentInfo: DocumentInfo;
  layers: LayerState[];
  selectedLayerId: string | null;
  previewBlendMode: { layerId: string; mode: BlendMode } | null;
  disabled: boolean;
  isAddingLayer: boolean;
  hasClipboardLayer: boolean;
  onAddOverlayImage: (file: File) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility: (layerId: string) => void;
  onMoveLayerUp: (layerId: string) => void;
  onMoveLayerDown: (layerId: string) => void;
  onRemoveLayer: (layerId: string) => void;
  onCopyLayer: (layerId: string) => void;
  onCutLayer: (layerId: string) => void;
  onPasteLayer: () => void;
  onDuplicateLayer: (layerId: string) => void;
  onResetLayerPlacement: (layerId: string) => void;
  onUpdateLayerOpacity: (layerId: string, opacity: number) => void;
  onUpdateLayerBlendMode: (layerId: string, blendMode: BlendMode) => void;
  onPreviewLayerBlendMode: (layerId: string | null, blendMode?: BlendMode) => void;
}

function LayerThumbnail({
  preview,
  visible,
}: {
  preview: RenderedPreviewImage;
  visible: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const thumb = canvasRef.current;
    if (!thumb) return;
    const ctx = thumb.getContext("2d");
    if (!ctx) return;

    let scratch = scratchCanvasRef.current;
    if (!scratch) {
      scratch = document.createElement("canvas");
      scratchCanvasRef.current = scratch;
    }
    if (scratch.width !== preview.width || scratch.height !== preview.height) {
      scratch.width = preview.width;
      scratch.height = preview.height;
    }
    const scratchCtx = scratch.getContext("2d");
    if (!scratchCtx) return;
    scratchCtx.putImageData(preview.imageData, 0, 0);

    const size = thumb.width;
    ctx.clearRect(0, 0, size, size);
    const scale = Math.min(size / preview.width, size / preview.height);
    const drawW = preview.width * scale;
    const drawH = preview.height * scale;
    const drawX = (size - drawW) * 0.5;
    const drawY = (size - drawH) * 0.5;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(scratch, drawX, drawY, drawW, drawH);
  }, [preview]);

  return (
    <canvas
      ref={canvasRef}
      width={38}
      height={38}
      className={`w-9.5 h-9.5 border border-ink-700 kapri-checkerboard shrink-0 transition-opacity ${
        visible ? "opacity-100" : "opacity-40"
      }`}
    />
  );
}

interface DropdownAnchorRect {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

export function LayersSidebar({
  documentInfo,
  layers,
  selectedLayerId,
  previewBlendMode,
  disabled,
  isAddingLayer,
  hasClipboardLayer,
  onAddOverlayImage,
  onSelectLayer,
  onToggleVisibility,
  onMoveLayerUp,
  onMoveLayerDown,
  onRemoveLayer,
  onCopyLayer,
  onCutLayer,
  onPasteLayer,
  onDuplicateLayer,
  onResetLayerPlacement,
  onUpdateLayerOpacity,
  onUpdateLayerBlendMode,
  onPreviewLayerBlendMode,
}: LayersSidebarProps) {
  const addInputRef = useRef<HTMLInputElement | null>(null);
  const blendTriggerRef = useRef<HTMLButtonElement | null>(null);
  const blendMenuRef = useRef<HTMLDivElement | null>(null);

  const [isBlendMenuOpen, setIsBlendMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<DropdownAnchorRect | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    layerId: string;
  } | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onAddOverlayImage(file);
    }
    e.target.value = "";
  };

  const displayEntries = layers
    .map((layer, stackIndex) => ({ layer, stackIndex }))
    .reverse();

  const selectedStackIndex = Math.max(
    0,
    layers.findIndex((l) => l.id === selectedLayerId)
  );
  const selectedLayer = layers[selectedStackIndex] ?? layers[0] ?? null;

  const hasVisibleLayerBeneath = selectedLayer
    ? layers.slice(0, selectedStackIndex).some((l) => l.visible && l.opacity > 0)
    : false;

  const committedBlendMode: BlendMode =
    selectedLayer?.blendMode ?? DEFAULT_BLEND_MODE;
  const activePreviewMode: BlendMode | null =
    selectedLayer &&
    previewBlendMode &&
    previewBlendMode.layerId === selectedLayer.id
      ? previewBlendMode.mode
      : null;
  const displayedBlendMode: BlendMode = activePreviewMode ?? committedBlendMode;
  const displayedBlendInfo = getBlendModeOption(displayedBlendMode);
  const isNonNormalBlend = committedBlendMode !== DEFAULT_BLEND_MODE;

  const closeBlendMenu = (clearPreview = true) => {
    setIsBlendMenuOpen(false);
    if (clearPreview) {
      onPreviewLayerBlendMode(null);
    }
  };

  const openBlendMenu = () => {
    if (disabled || !selectedLayer) return;
    const btn = blendTriggerRef.current;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      const viewportH = window.innerHeight;
      const spaceBelow = viewportH - rect.bottom - 12;
      const maxHeight = Math.max(180, Math.min(420, spaceBelow));
      setMenuAnchor({
        top: rect.bottom + 4,
        left: rect.left,
        width: Math.max(224, rect.width),
        maxHeight,
      });
    }
    setIsBlendMenuOpen(true);
  };

  const toggleBlendMenu = () => {
    if (isBlendMenuOpen) {
      closeBlendMenu(true);
    } else {
      openBlendMenu();
    }
  };

  const stepBlendMode = (delta: -1 | 1) => {
    if (!selectedLayer || disabled) return;
    const currentIdx = BLEND_MODE_OPTIONS.findIndex(
      (opt) => opt.id === committedBlendMode
    );
    const safeIdx = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx =
      (safeIdx + delta + BLEND_MODE_OPTIONS.length) % BLEND_MODE_OPTIONS.length;
    onUpdateLayerBlendMode(selectedLayer.id, BLEND_MODE_OPTIONS[nextIdx].id);
  };

  useEffect(() => {
    if (!isBlendMenuOpen) return;
    if (disabled || !selectedLayer) {
      setIsBlendMenuOpen(false);
      onPreviewLayerBlendMode(null);
      return;
    }

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        blendTriggerRef.current?.contains(target) ||
        blendMenuRef.current?.contains(target)
      ) {
        return;
      }
      setIsBlendMenuOpen(false);
      onPreviewLayerBlendMode(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsBlendMenuOpen(false);
        onPreviewLayerBlendMode(null);
        blendTriggerRef.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const basis = activePreviewMode ?? committedBlendMode;
        const idx = BLEND_MODE_OPTIONS.findIndex((o) => o.id === basis);
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          ((idx >= 0 ? idx : 0) + delta + BLEND_MODE_OPTIONS.length) %
          BLEND_MODE_OPTIONS.length;
        const nextMode = BLEND_MODE_OPTIONS[nextIdx].id;
        onPreviewLayerBlendMode(selectedLayer.id, nextMode);
        const itemEl = blendMenuRef.current?.querySelector<HTMLElement>(
          `[data-blend-id="${nextMode}"]`
        );
        itemEl?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && activePreviewMode) {
        e.preventDefault();
        onUpdateLayerBlendMode(selectedLayer.id, activePreviewMode);
        setIsBlendMenuOpen(false);
        blendTriggerRef.current?.focus();
      }
    };

    const handleWindowResizeOrScroll = () => {
      const btn = blendTriggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      setMenuAnchor({
        top: rect.bottom + 4,
        left: rect.left,
        width: Math.max(224, rect.width),
        maxHeight: Math.max(180, Math.min(420, spaceBelow)),
      });
    };

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleWindowResizeOrScroll);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleWindowResizeOrScroll);
    };
  }, [
    activePreviewMode,
    committedBlendMode,
    disabled,
    isBlendMenuOpen,
    onPreviewLayerBlendMode,
    onUpdateLayerBlendMode,
    selectedLayer,
  ]);

  useEffect(() => {
    if (!isBlendMenuOpen) return;
    const itemEl = blendMenuRef.current?.querySelector<HTMLElement>(
      `[data-blend-id="${committedBlendMode}"]`
    );
    itemEl?.scrollIntoView({ block: "nearest" });
  }, [committedBlendMode, isBlendMenuOpen]);

  const selectedDefaultPlacement = selectedLayer
    ? selectedLayer.isBackground
      ? DEFAULT_BACKGROUND_PLACEMENT
      : computeInitialOverlayPlacement(
          selectedLayer.metadata.fullWidth,
          selectedLayer.metadata.fullHeight,
          documentInfo.fullWidth,
          documentInfo.fullHeight
        )
    : DEFAULT_BACKGROUND_PLACEMENT;

  const isSelectedAtDefaultPlacement = selectedLayer
    ? isDefaultPlacement(selectedLayer.placement, selectedDefaultPlacement)
    : true;

  const offsetXPct = selectedLayer
    ? Math.round((selectedLayer.placement.centerX - 0.5) * 100)
    : 0;
  const offsetYPct = selectedLayer
    ? Math.round((selectedLayer.placement.centerY - 0.5) * 100)
    : 0;
  const scalePct = selectedLayer
    ? Math.round(selectedLayer.placement.scale * 100)
    : 100;

  return (
    <aside
      aria-label="Layers"
      className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-ink-800 bg-[#0f0f0f] flex flex-col max-h-[36vh] lg:max-h-none select-none"
    >
      <div className="px-3 py-2 border-b border-ink-800 bg-[#131313] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-3.5 h-3.5 text-ink-300 shrink-0" />
          <span className="text-xs font-semibold text-white">Layers</span>
          <span className="retro-well px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-ink-300">
            {layers.length}
          </span>
        </div>

        <input
          ref={addInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/bmp,image/gif"
          onChange={handleFileChange}
          className="hidden"
        />

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={disabled || isAddingLayer || !selectedLayer}
            onClick={() => selectedLayer && onDuplicateLayer(selectedLayer.id)}
            title="Duplicate selected layer (Ctrl+D)"
            aria-label="Duplicate selected layer"
            className="retro-btn inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            <CopyPlus className="w-3 h-3" />
            <span>Duplicate</span>
          </button>

          <button
            type="button"
            disabled={disabled || isAddingLayer}
            onClick={() => addInputRef.current?.click()}
            title="Add an overlay image layer"
            className="retro-btn inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            {isAddingLayer ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <ImagePlus className="w-3 h-3" />
            )}
            <span>Add</span>
          </button>
        </div>
      </div>

      {selectedLayer && (
        <div className="px-3 py-2.5 border-b border-ink-800 space-y-2.5 shrink-0">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-1.5">
                <Blend className="w-3 h-3 text-ink-400" />
                <span className="text-xs font-medium text-ink-300">Blend</span>
                {(isNonNormalBlend || activePreviewMode !== null) && (
                  <span className="w-1.5 h-1.5 bg-white inline-block" />
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => stepBlendMode(-1)}
                  title="Previous blending mode"
                  aria-label="Previous blending mode"
                  className="retro-btn p-0.5 text-ink-300 hover:text-white cursor-pointer disabled:opacity-35"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => stepBlendMode(1)}
                  title="Next blending mode"
                  aria-label="Next blending mode"
                  className="retro-btn p-0.5 text-ink-300 hover:text-white cursor-pointer disabled:opacity-35"
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
                {isNonNormalBlend && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      closeBlendMenu(true);
                      onUpdateLayerBlendMode(selectedLayer.id, DEFAULT_BLEND_MODE);
                    }}
                    title="Reset blending mode to Normal"
                    aria-label="Reset blending mode to Normal"
                    className="retro-btn p-0.5 text-ink-300 hover:text-white cursor-pointer disabled:opacity-35"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <button
              ref={blendTriggerRef}
              type="button"
              disabled={disabled}
              aria-haspopup="listbox"
              aria-expanded={isBlendMenuOpen}
              aria-label="Layer blending mode"
              onClick={toggleBlendMenu}
              onKeyDown={(e) => {
                if (
                  !isBlendMenuOpen &&
                  (e.key === "ArrowDown" || e.key === "ArrowUp")
                ) {
                  e.preventDefault();
                  stepBlendMode(e.key === "ArrowDown" ? 1 : -1);
                }
              }}
              className={`w-full px-2.5 py-1.5 text-xs font-medium flex items-center justify-between gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isBlendMenuOpen ? "retro-btn-active font-semibold" : "retro-btn"
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate">{displayedBlendInfo.label}</span>
                {activePreviewMode && activePreviewMode !== committedBlendMode && (
                  <span className="px-1 py-px border border-current text-[9px] uppercase shrink-0">
                    Preview
                  </span>
                )}
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                  isBlendMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {!hasVisibleLayerBeneath &&
              displayedBlendMode !== DEFAULT_BLEND_MODE && (
                <p className="mt-1.5 text-[11px] text-ink-400 leading-snug">
                  Place above a visible layer to see {displayedBlendInfo.label}.
                </p>
              )}
          </div>

          <div className="pt-2 border-t border-ink-800">
            <div className="flex items-center justify-between mb-1.5">
              <button
                type="button"
                disabled={disabled}
                onDoubleClick={() => onUpdateLayerOpacity(selectedLayer.id, 1)}
                title="Layer opacity (Double-click to reset to 100%)"
                className="flex items-center gap-1.5 text-xs font-medium text-ink-200 hover:text-white transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <span>Opacity</span>
                {selectedLayer.opacity < 0.995 && (
                  <span className="w-1.5 h-1.5 bg-white inline-block" />
                )}
              </button>

              <div className="flex items-center gap-1.5">
                <span
                  className={`text-xs font-mono tabular-nums ${
                    selectedLayer.opacity < 0.995
                      ? "text-white font-medium"
                      : "text-ink-400"
                  }`}
                >
                  {Math.round(selectedLayer.opacity * 100)}%
                </span>
                {selectedLayer.opacity < 0.995 && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onUpdateLayerOpacity(selectedLayer.id, 1)}
                    title="Reset opacity to 100%"
                    className="p-0.5 rounded-xs hover:bg-ink-800 text-ink-400 hover:text-white transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="relative flex items-center">
              <div
                className="pointer-events-none absolute left-0 h-1 bg-white/85"
                style={{ width: `${Math.round(selectedLayer.opacity * 100)}%` }}
              />
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={selectedLayer.opacity}
                disabled={disabled}
                onDoubleClick={() => onUpdateLayerOpacity(selectedLayer.id, 1)}
                onChange={(e) =>
                  onUpdateLayerOpacity(
                    selectedLayer.id,
                    parseFloat(e.target.value)
                  )
                }
                aria-label="Layer opacity"
                className="kapri-slider w-full disabled:opacity-40"
              />
            </div>
          </div>
        </div>
      )}

      {isBlendMenuOpen &&
        selectedLayer &&
        menuAnchor &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={blendMenuRef}
            role="listbox"
            aria-label="Layer blending modes"
            onMouseLeave={() => onPreviewLayerBlendMode(null)}
            style={{
              top: `${menuAnchor.top}px`,
              left: `${menuAnchor.left}px`,
              width: `${menuAnchor.width}px`,
              maxHeight: `${menuAnchor.maxHeight}px`,
            }}
            className="fixed z-50 overflow-y-auto retro-window py-1 select-none"
          >
            {BLEND_MODE_GROUPS.map((group, groupIdx) => (
              <div
                key={group.id}
                className={
                  groupIdx > 0 ? "mt-1 pt-1 border-t border-ink-800" : ""
                }
              >
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-400">
                  {group.label}
                </div>
                {group.modes.map((opt) => {
                  const isCommitted = opt.id === committedBlendMode;
                  const isPreviewed = opt.id === activePreviewMode;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      data-blend-id={opt.id}
                      aria-selected={isCommitted}
                      onMouseEnter={() =>
                        onPreviewLayerBlendMode(selectedLayer.id, opt.id)
                      }
                      onFocus={() =>
                        onPreviewLayerBlendMode(selectedLayer.id, opt.id)
                      }
                      onClick={() => {
                        onUpdateLayerBlendMode(selectedLayer.id, opt.id);
                        setIsBlendMenuOpen(false);
                      }}
                      className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer ${
                        isCommitted
                          ? "bg-white text-black font-semibold"
                          : isPreviewed
                            ? "bg-ink-800 text-white"
                            : "text-ink-200 hover:bg-white hover:text-black"
                      }`}
                      title={opt.description}
                    >
                      <span className="truncate">{opt.label}</span>
                      {isCommitted && (
                        <Check className="w-3.5 h-3.5 shrink-0 stroke-[2.2]" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>,
          document.body
        )}

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
        {displayEntries.map(({ layer, stackIndex }) => {
          const isSelected = layer.id === selectedLayer?.id;
          const isTopMost = stackIndex === layers.length - 1;
          const isBottomMost = stackIndex === 0;
          const edited = hasLayerEdits(layer);
          const layerBlend = layer.blendMode ?? DEFAULT_BLEND_MODE;
          const layerBlendLabel =
            layerBlend !== DEFAULT_BLEND_MODE
              ? getBlendModeOption(layerBlend).label
              : null;

          return (
            <div
              key={layer.id}
              role="button"
              tabIndex={0}
              onClick={() => onSelectLayer(layer.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onSelectLayer(layer.id);
                setContextMenu({ x: e.clientX, y: e.clientY, layerId: layer.id });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectLayer(layer.id);
                }
              }}
              aria-pressed={isSelected}
              className={`p-2 flex items-center gap-2 transition-colors cursor-pointer ${
                isSelected
                  ? "bg-[#1a1a1a] border border-white"
                  : "retro-card hover:border-ink-600"
              } ${!layer.visible ? "opacity-55" : ""}`}
            >
              <LayerThumbnail
                preview={layer.editedPreview}
                visible={layer.visible}
              />

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`text-xs truncate ${
                      isSelected ? "text-white font-semibold" : "text-ink-200 font-medium"
                    }`}
                    title={layer.name}
                  >
                    {layer.name}
                  </span>
                  {edited && (
                    <span
                      className="w-1.5 h-1.5 bg-white shrink-0"
                      title="Layer has adjustments or blending"
                    />
                  )}
                </div>

                <div className="flex items-center flex-wrap gap-1 mt-1">
                  <span
                    className={`px-1 py-px text-[9px] font-semibold uppercase tracking-wide border ${
                      layer.isBackground
                        ? "bg-[#181818] border-ink-700 text-ink-300"
                        : "bg-white border-white text-black"
                    }`}
                  >
                    {layer.isBackground ? "Base" : "Overlay"}
                  </span>
                  {layerBlendLabel ? (
                    <span
                      className="px-1 py-px bg-[#181818] border border-ink-600 text-[9px] font-medium text-ink-100 truncate max-w-[5.5rem]"
                      title={`Blend mode: ${layerBlendLabel}`}
                    >
                      {layerBlendLabel}
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono tabular-nums text-ink-400 truncate">
                      {layer.metadata.fullWidth}×{layer.metadata.fullHeight}
                    </span>
                  )}
                  {layer.opacity < 0.995 && (
                    <span className="px-1 py-px bg-[#181818] border border-ink-700 text-[9px] font-mono tabular-nums text-ink-200 shrink-0">
                      {Math.round(layer.opacity * 100)}%
                    </span>
                  )}
                </div>
              </div>

              <div
                className="flex items-center gap-0.5 shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onToggleVisibility(layer.id)}
                  aria-label={layer.visible ? "Hide layer" : "Show layer"}
                  aria-pressed={layer.visible}
                  title={layer.visible ? "Hide layer" : "Show layer"}
                  className="p-1 rounded-xs text-ink-300 hover:bg-ink-800 hover:text-white transition-colors cursor-pointer disabled:opacity-35"
                >
                  {layer.visible ? (
                    <Eye className="w-3.5 h-3.5" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5" />
                  )}
                </button>

                <button
                  type="button"
                  disabled={disabled || isTopMost}
                  onClick={() => onMoveLayerUp(layer.id)}
                  aria-label="Move layer upward"
                  title="Move layer up"
                  className="p-1 rounded-xs text-ink-400 hover:bg-ink-800 hover:text-white transition-colors cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  disabled={disabled || isBottomMost}
                  onClick={() => onMoveLayerDown(layer.id)}
                  aria-label="Move layer downward"
                  title="Move layer down"
                  className="p-1 rounded-xs text-ink-400 hover:bg-ink-800 hover:text-white transition-colors cursor-pointer disabled:opacity-25 disabled:cursor-not-allowed"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>

                {!layer.isBackground && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onRemoveLayer(layer.id)}
                    aria-label="Remove overlay layer"
                    title="Remove overlay layer"
                    className="p-1 rounded-xs text-ink-400 hover:bg-red-950/70 hover:text-red-300 transition-colors cursor-pointer disabled:opacity-30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {selectedLayer && (
        <div className="px-3 py-2 border-t border-ink-800 bg-[#121212] text-[10px] font-mono tabular-nums text-ink-400 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 truncate">
            <span>
              X {offsetXPct > 0 ? "+" : ""}
              {offsetXPct}%
            </span>
            <span>
              Y {offsetYPct > 0 ? "+" : ""}
              {offsetYPct}%
            </span>
            <span>{scalePct}%</span>
          </div>
          {!isSelectedAtDefaultPlacement && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onResetLayerPlacement(selectedLayer.id)}
              title="Reset layer position and size"
              className="retro-btn inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-sans font-medium text-ink-100 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Reset</span>
            </button>
          )}
        </div>
      )}
      {contextMenu &&
        typeof document !== "undefined" &&
        (() => {
          const stackIndex = layers.findIndex(
            (l) => l.id === contextMenu.layerId
          );
          const targetLayer = stackIndex !== -1 ? layers[stackIndex] : null;
          if (!targetLayer) return null;
          const isTop = stackIndex === layers.length - 1;
          const isBottom = stackIndex === 0;
          const entries: ContextMenuEntry[] = [
            {
              kind: "item",
              label: "Cut",
              shortcut: "Ctrl+X",
              disabled: disabled || isAddingLayer || targetLayer.isBackground,
              onSelect: () => onCutLayer(targetLayer.id),
            },
            {
              kind: "item",
              label: "Copy",
              shortcut: "Ctrl+C",
              disabled: disabled,
              onSelect: () => onCopyLayer(targetLayer.id),
            },
            {
              kind: "item",
              label: "Paste",
              shortcut: "Ctrl+V",
              disabled: disabled || isAddingLayer || !hasClipboardLayer,
              onSelect: onPasteLayer,
            },
            {
              kind: "item",
              label: "Duplicate Layer",
              shortcut: "Ctrl+D",
              disabled: disabled || isAddingLayer,
              onSelect: () => onDuplicateLayer(targetLayer.id),
            },
            { kind: "divider" },
            {
              kind: "item",
              label: "Move Layer Up",
              disabled: disabled || isTop,
              onSelect: () => onMoveLayerUp(targetLayer.id),
            },
            {
              kind: "item",
              label: "Move Layer Down",
              disabled: disabled || isBottom,
              onSelect: () => onMoveLayerDown(targetLayer.id),
            },
            { kind: "divider" },
            {
              kind: "item",
              label: "Delete Layer",
              shortcut: "Backspace",
              danger: true,
              disabled: disabled || targetLayer.isBackground,
              onSelect: () => onRemoveLayer(targetLayer.id),
            },
          ];
          return createPortal(
            <ContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              entries={entries}
              ariaLabel="Layer context menu"
              onClose={() => setContextMenu(null)}
            />,
            document.body
          );
        })()}
    </aside>
  );
}
