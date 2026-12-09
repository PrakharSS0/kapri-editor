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
  onAddOverlayImage: (file: File) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility: (layerId: string) => void;
  onMoveLayerUp: (layerId: string) => void;
  onMoveLayerDown: (layerId: string) => void;
  onRemoveLayer: (layerId: string) => void;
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
      width={40}
      height={40}
      className={`w-10 h-10 rounded-lg border border-ink-800 kapri-checkerboard shrink-0 transition-opacity ${
        visible ? "opacity-100" : "opacity-45"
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
  onAddOverlayImage,
  onSelectLayer,
  onToggleVisibility,
  onMoveLayerUp,
  onMoveLayerDown,
  onRemoveLayer,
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

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onAddOverlayImage(file);
    }
    e.target.value = "";
  };

  // Display top-most layer first in the UI list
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

  // Close blend menu when disabled, selected layer changes, Escape pressed, or outside click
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

  // Auto-scroll active blend option into view when opening the dropdown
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
      className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-ink-800/80 bg-ink-950 flex flex-col max-h-[36vh] lg:max-h-none select-none"
    >
      {/* Header + Add Image Action */}
      <div className="px-3 py-2.5 border-b border-ink-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-3.5 h-3.5 text-accent-400 shrink-0" />
          <span className="text-xs font-semibold tracking-tight text-ink-100">
            Layers
          </span>
          <span className="px-1.5 py-0.5 rounded-md bg-ink-900 border border-ink-800 text-[10px] font-mono text-ink-400">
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

        <button
          type="button"
          disabled={disabled || isAddingLayer}
          onClick={() => addInputRef.current?.click()}
          title="Add an overlay image on top of the canvas"
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-accent-500/15 hover:bg-accent-500/25 text-accent-300 border border-accent-500/40 transition-colors disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed shrink-0"
        >
          {isAddingLayer ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ImagePlus className="w-3.5 h-3.5" />
          )}
          <span>Add Image</span>
        </button>
      </div>

      {/* Clip Studio–Style Layer Blending Mode & Alpha Opacity Controls */}
      {selectedLayer && (
        <div className="px-3 py-2.5 border-b border-ink-800/80 bg-ink-900/35 space-y-2.5 shrink-0">
          {/* Blending Mode Selector */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <div className="flex items-center gap-1.5">
                <Blend className="w-3 h-3 text-accent-400" />
                <span className="text-[11px] font-medium text-ink-300">
                  Blending Mode
                </span>
                {(isNonNormalBlend || activePreviewMode !== null) && (
                  <span className="w-1.5 h-1.5 rounded-full bg-accent-400" />
                )}
              </div>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => stepBlendMode(-1)}
                  title="Previous blending mode"
                  aria-label="Previous blending mode"
                  className="p-0.5 rounded hover:bg-ink-800 text-ink-500 hover:text-ink-200 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => stepBlendMode(1)}
                  title="Next blending mode"
                  aria-label="Next blending mode"
                  className="p-0.5 rounded hover:bg-ink-800 text-ink-500 hover:text-ink-200 transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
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
                    className="p-0.5 ml-0.5 rounded hover:bg-ink-800 text-ink-500 hover:text-ink-200 transition-colors cursor-pointer disabled:opacity-35"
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
                if (!isBlendMenuOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  stepBlendMode(e.key === "ArrowDown" ? 1 : -1);
                }
              }}
              className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isBlendMenuOpen
                  ? "bg-ink-900 border-accent-500/60 text-ink-50 shadow-xs"
                  : isNonNormalBlend
                    ? "bg-accent-500/12 border-accent-500/45 text-accent-200 hover:border-accent-400/70"
                    : "bg-ink-900/80 border-ink-800 text-ink-200 hover:border-ink-700 hover:text-ink-100"
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate">{displayedBlendInfo.label}</span>
                {activePreviewMode && activePreviewMode !== committedBlendMode && (
                  <span className="px-1 py-px rounded bg-accent-500/20 text-[9px] font-semibold uppercase tracking-wider text-accent-300 shrink-0">
                    Preview
                  </span>
                )}
              </div>
              <ChevronDown
                className={`w-3.5 h-3.5 text-ink-400 shrink-0 transition-transform ${
                  isBlendMenuOpen ? "rotate-180 text-accent-300" : ""
                }`}
              />
            </button>

            <p className="mt-1 text-[10px] text-ink-500 leading-snug line-clamp-2">
              {displayedBlendInfo.description}
            </p>

            {!hasVisibleLayerBeneath &&
              displayedBlendMode !== DEFAULT_BLEND_MODE && (
                <p className="mt-1 text-[10px] text-accent-300/85 leading-snug">
                  Add an overlay or move this layer above another visible layer to
                  see {displayedBlendInfo.label} blending.
                </p>
              )}
          </div>

          {/* Alpha Blending / Layer Opacity Control */}
          <div className="pt-2 border-t border-ink-800/60">
            <div className="flex items-center justify-between mb-1.5">
              <button
                type="button"
                disabled={disabled}
                onDoubleClick={() => onUpdateLayerOpacity(selectedLayer.id, 1)}
                title="Layer alpha opacity (Double-click to reset to 100%)"
                className="flex items-center gap-1.5 text-[11px] font-medium text-ink-300 hover:text-ink-100 transition-colors cursor-pointer disabled:cursor-not-allowed"
              >
                <span>Opacity</span>
                {selectedLayer.opacity < 0.995 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-accent-400" />
                )}
              </button>

              <div className="flex items-center gap-1.5">
                <span
                  className={`text-[11px] font-mono tabular-nums ${
                    selectedLayer.opacity < 0.995
                      ? "text-accent-300 font-medium"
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
                    className="p-0.5 rounded hover:bg-ink-800 text-ink-500 hover:text-ink-200 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="relative flex items-center">
              <div
                className="pointer-events-none absolute left-0 h-1.5 rounded-full bg-accent-500/75"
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
                className="kapri-slider w-full bg-ink-800 disabled:opacity-40"
              />
            </div>
          </div>
        </div>
      )}

      {/* Portal Blending Mode Menu (Categorized Clip Studio Paint Palette) */}
      {isBlendMenuOpen &&
        selectedLayer &&
        menuAnchor &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={blendMenuRef}
            role="listbox"
            aria-label="Clip Studio layer blending modes"
            onMouseLeave={() => onPreviewLayerBlendMode(null)}
            style={{
              top: `${menuAnchor.top}px`,
              left: `${menuAnchor.left}px`,
              width: `${menuAnchor.width}px`,
              maxHeight: `${menuAnchor.maxHeight}px`,
            }}
            className="fixed z-50 overflow-y-auto rounded-xl bg-ink-950/98 backdrop-blur-md border border-ink-700/90 shadow-2xl shadow-black/85 py-1.5 select-none"
          >
            {BLEND_MODE_GROUPS.map((group, groupIdx) => (
              <div
                key={group.id}
                className={
                  groupIdx > 0 ? "mt-1 pt-1 border-t border-ink-800/80" : ""
                }
              >
                <div className="px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wider text-ink-500">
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
                      className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                        isCommitted
                          ? "bg-accent-500/18 text-accent-200 font-medium"
                          : isPreviewed
                            ? "bg-ink-800/90 text-ink-50"
                            : "text-ink-300 hover:bg-ink-900 hover:text-ink-100"
                      }`}
                      title={opt.description}
                    >
                      <span className="truncate">{opt.label}</span>
                      {isCommitted && (
                        <Check className="w-3.5 h-3.5 text-accent-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>,
          document.body
        )}

      {/* Scrollable Layer Stack (Top-to-Bottom) */}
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
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectLayer(layer.id);
                }
              }}
              aria-pressed={isSelected}
              className={`group rounded-xl border p-2 flex items-center gap-2 transition-all cursor-pointer ${
                isSelected
                  ? "bg-accent-500/12 border-accent-500/50 shadow-xs"
                  : "bg-ink-900/45 border-ink-800/80 hover:border-ink-700 hover:bg-ink-900/80"
              } ${!layer.visible ? "opacity-60" : ""}`}
            >
              <LayerThumbnail
                preview={layer.editedPreview}
                visible={layer.visible}
              />

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`text-xs font-medium truncate ${
                      isSelected ? "text-ink-100" : "text-ink-300"
                    }`}
                    title={layer.name}
                  >
                    {layer.name}
                  </span>
                  {edited && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0"
                      title="Layer has Kapri adjustments or blending"
                    />
                  )}
                </div>

                <div className="flex items-center flex-wrap gap-1 mt-0.5">
                  <span
                    className={`px-1 py-px rounded text-[9px] font-semibold uppercase tracking-wider ${
                      layer.isBackground
                        ? "bg-ink-800 text-ink-300"
                        : "bg-accent-500/15 text-accent-300"
                    }`}
                  >
                    {layer.isBackground ? "Base" : "Overlay"}
                  </span>
                  {layerBlendLabel ? (
                    <span
                      className="px-1 py-px rounded bg-accent-500/20 border border-accent-500/35 text-[9px] font-medium text-accent-200 truncate max-w-[5.5rem]"
                      title={`Blend mode: ${layerBlendLabel}`}
                    >
                      {layerBlendLabel}
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-ink-500 truncate">
                      {layer.metadata.fullWidth}×{layer.metadata.fullHeight}
                    </span>
                  )}
                  {layer.opacity < 0.995 && (
                    <span className="px-1 py-px rounded bg-ink-800 text-[9px] font-mono text-accent-300 shrink-0">
                      {Math.round(layer.opacity * 100)}%
                    </span>
                  )}
                </div>
              </div>

              {/* Layer Visibility & Z-Order Controls */}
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
                  className={`p-1 rounded-md transition-colors cursor-pointer disabled:opacity-35 ${
                    layer.visible
                      ? "text-ink-300 hover:bg-ink-800 hover:text-ink-100"
                      : "text-ink-500 hover:bg-ink-800 hover:text-ink-300"
                  }`}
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
                  title="Move layer up (bring forward)"
                  className="p-1 rounded-md text-ink-400 hover:bg-ink-800 hover:text-ink-100 transition-colors disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  disabled={disabled || isBottomMost}
                  onClick={() => onMoveLayerDown(layer.id)}
                  aria-label="Move layer downward"
                  title="Move layer down (send backward)"
                  className="p-1 rounded-md text-ink-400 hover:bg-ink-800 hover:text-ink-100 transition-colors disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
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
                    className="p-1 rounded-md text-ink-500 hover:bg-red-950/70 hover:text-red-300 transition-colors disabled:opacity-30 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer: Selected Layer Placement Readout */}
      {selectedLayer && (
        <div className="px-3 py-2 border-t border-ink-900 bg-ink-950/80 text-[10px] text-ink-500 space-y-1 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-ink-400 truncate">
              X {offsetXPct > 0 ? "+" : ""}
              {offsetXPct}% · Y {offsetYPct > 0 ? "+" : ""}
              {offsetYPct}% · {scalePct}%
            </span>
            {!isSelectedAtDefaultPlacement && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => onResetLayerPlacement(selectedLayer.id)}
                title="Reset layer position and size"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-ink-900 hover:bg-ink-800 border border-ink-800 text-[10px] font-medium text-ink-300 hover:text-accent-300 transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>Reset Pos</span>
              </button>
            )}
          </div>
          <div className="text-[10px] text-ink-500">
            Drag on canvas to move · Corners resize
          </div>
        </div>
      )}
    </aside>
  );
}
