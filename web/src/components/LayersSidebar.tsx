import { useEffect, useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  ImagePlus,
  Layers,
  Loader2,
  RotateCcw,
  Trash2,
} from "lucide-react";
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
      className={`w-10 h-10 rounded-lg border border-zinc-800 kapri-checkerboard shrink-0 transition-opacity ${
        visible ? "opacity-100" : "opacity-45"
      }`}
    />
  );
}

export function LayersSidebar({
  documentInfo,
  layers,
  selectedLayerId,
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
}: LayersSidebarProps) {
  const addInputRef = useRef<HTMLInputElement | null>(null);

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

  const selectedLayer =
    layers.find((l) => l.id === selectedLayerId) ?? layers[0] ?? null;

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
      className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-zinc-800/80 bg-zinc-950 flex flex-col max-h-[28vh] lg:max-h-none select-none"
    >
      {/* Header + Add Image Action */}
      <div className="px-3 py-2.5 border-b border-zinc-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span className="text-xs font-semibold tracking-tight text-zinc-100">
            Layers
          </span>
          <span className="px-1.5 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[10px] font-mono text-zinc-400">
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
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 transition-colors disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed shrink-0"
        >
          {isAddingLayer ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <ImagePlus className="w-3.5 h-3.5" />
          )}
          <span>Add Image</span>
        </button>
      </div>

      {/* Selected Overlay Opacity / Transparency Control */}
      {selectedLayer && !selectedLayer.isBackground && (
        <div className="px-3 py-2.5 border-b border-zinc-800/80 bg-zinc-900/35 shrink-0">
          <div className="flex items-center justify-between mb-1.5">
            <button
              type="button"
              disabled={disabled}
              onDoubleClick={() => onUpdateLayerOpacity(selectedLayer.id, 1)}
              title="Overlay layer opacity (Double-click to reset to 100%)"
              className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <span>Opacity</span>
              {selectedLayer.opacity < 0.995 && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              )}
            </button>

            <div className="flex items-center gap-1.5">
              <span
                className={`text-[11px] font-mono tabular-nums ${
                  selectedLayer.opacity < 0.995
                    ? "text-amber-300 font-medium"
                    : "text-zinc-400"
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
                  className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="relative flex items-center">
            <div
              className="pointer-events-none absolute left-0 h-1.5 rounded-full bg-amber-500/75"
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
                onUpdateLayerOpacity(selectedLayer.id, parseFloat(e.target.value))
              }
              aria-label="Layer opacity"
              className="kapri-slider w-full bg-zinc-800 disabled:opacity-40"
            />
          </div>
        </div>
      )}

      {/* Scrollable Layer Stack (Top-to-Bottom) */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
        {displayEntries.map(({ layer, stackIndex }) => {
          const isSelected = layer.id === selectedLayer?.id;
          const isTopMost = stackIndex === layers.length - 1;
          const isBottomMost = stackIndex === 0;
          const edited = hasLayerEdits(layer);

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
                  ? "bg-amber-500/12 border-amber-500/50 shadow-xs"
                  : "bg-zinc-900/45 border-zinc-800/80 hover:border-zinc-700 hover:bg-zinc-900/80"
              } ${!layer.visible ? "opacity-60" : ""}`}
            >
              <LayerThumbnail preview={layer.editedPreview} visible={layer.visible} />

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`text-xs font-medium truncate ${
                      isSelected ? "text-zinc-100" : "text-zinc-300"
                    }`}
                    title={layer.name}
                  >
                    {layer.name}
                  </span>
                  {edited && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                      title="Layer has Kapri adjustments"
                    />
                  )}
                </div>

                <div className="flex items-center gap-1.5 mt-0.5">
                  <span
                    className={`px-1 py-px rounded text-[9px] font-semibold uppercase tracking-wider ${
                      layer.isBackground
                        ? "bg-zinc-800 text-zinc-300"
                        : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {layer.isBackground ? "Base" : "Overlay"}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500 truncate">
                    {layer.metadata.fullWidth}×{layer.metadata.fullHeight}
                  </span>
                  {!layer.isBackground && layer.opacity < 0.995 && (
                    <span className="px-1 py-px rounded bg-zinc-800 text-[9px] font-mono text-amber-300 shrink-0">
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
                      ? "text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
                      : "text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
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
                  className="p-1 rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition-colors disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  disabled={disabled || isBottomMost}
                  onClick={() => onMoveLayerDown(layer.id)}
                  aria-label="Move layer downward"
                  title="Move layer down (send backward)"
                  className="p-1 rounded-md text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition-colors disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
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
                    className="p-1 rounded-md text-zinc-500 hover:bg-red-950/70 hover:text-red-300 transition-colors disabled:opacity-30 cursor-pointer"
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
        <div className="px-3 py-2 border-t border-zinc-900 bg-zinc-950/80 text-[10px] text-zinc-500 space-y-1 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-zinc-400 truncate">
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
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] font-medium text-zinc-300 hover:text-amber-300 transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                <span>Reset Pos</span>
              </button>
            )}
          </div>
          <div className="text-[10px] text-zinc-500">
            Drag on canvas to move · Corners resize
          </div>
        </div>
      )}
    </aside>
  );
}
