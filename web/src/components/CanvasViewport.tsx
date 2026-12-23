import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Maximize2, Upload, ZoomIn, ZoomOut } from "lucide-react";
import { ContextMenu, type ContextMenuEntry } from "./ContextMenu";
import { CropOverlay } from "./CropOverlay";
import { CutoutOverlay } from "./CutoutOverlay";
import { PenCropOverlay } from "./PenCropOverlay";
import {
  compositePreviewLayersWasm,
  ensureMainThreadWasmCompositor,
  isMainThreadWasmCompositorReady,
  type PreviewCompositeInputLayer,
} from "../engine/wasmCompositor";
import { DEFAULT_BLEND_MODE, type BlendMode } from "../types/blend";
import {
  hasActiveCropBox,
  resolvePixelCropDimensions,
  type CropParamsData,
  type CropToolMode,
  type NormalizedPoint,
} from "../types/crop";
import type { CutoutBrushStroke, CutoutCanvasTool } from "../types/cutout";
import {
  cloneCurvePoints,
  evaluateCurveAt,
  getToneForChannel,
  samplePreCurveProbe,
  upsertCurvePointAtX,
  type CurveChannel,
  type CurvePoint,
  type SampledPreCurveTone,
} from "../types/curves";
import {
  DEFAULT_BACKGROUND_PLACEMENT,
  buildEffectiveCropWithCutoutTrim,
  computeBackgroundMargins,
  computeLayerUncroppedRect,
  computeLayerVisibleRect,
  isDefaultPlacement,
  snapTranslationToMargins,
  type BackgroundMarginGuides,
  type DocumentInfo,
  type HorizontalSnapTarget,
  type LayerPlacement,
  type LayerState,
  type NormalizedRect,
  type VerticalSnapTarget,
} from "../types/layers";

const SNAP_THRESHOLD_PX = 10;
const DRAG_MOVE_THRESHOLD_PX = 2;

type LayerDragHandle = "move" | "nw" | "ne" | "sw" | "se";

interface LayerDragSession {
  layerId: string;
  handle: LayerDragHandle;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  lastClientY: number;
  stageWidth: number;
  stageHeight: number;
  startPlacement: LayerPlacement;
  startRect: NormalizedRect;
  hasMoved: boolean;
  margins: BackgroundMarginGuides | null;
}

interface EyedropperDragSession {
  pointerId: number;
  startClientY: number;
  lockedTone: SampledPreCurveTone;
  basePoints: CurvePoint[];
  pointIndex: number;
  startY: number;
}

const EYEDROPPER_DRAG_RANGE_PX = 180;

interface CanvasViewportProps {
  documentInfo: DocumentInfo;
  layers: LayerState[];
  selectedLayerId: string | null;
  previewBlendMode: { layerId: string; mode: BlendMode } | null;
  isSingleLayerCroppedMode: boolean;
  cropTool: CropToolMode;
  lockedPixelRatio: number | null;
  showCropOverlay: boolean;
  showCutoutOverlay: boolean;
  cutoutTool: CutoutCanvasTool;
  cutoutBrushRadius: number;
  cutoutBrushHardness: number;
  isCurvesEyedropperActive: boolean;
  activeCurveChannel: CurveChannel;
  activeCurveChannelPoints: readonly CurvePoint[];
  eyedropperHoverTone: SampledPreCurveTone | null;
  isComparingOriginal: boolean;
  isLoadingImage: boolean;
  isAddingLayer: boolean;
  hasClipboardLayer: boolean;
  zoomScale: number | "fit";
  onSetZoomScale: (zoom: number | "fit") => void;
  onStepZoom: (delta: number) => void;
  onSelectLayer: (layerId: string) => void;
  onCopyLayer: (layerId: string) => void;
  onCutLayer: (layerId: string) => void;
  onPasteLayer: () => void;
  onDuplicateLayer: (layerId: string) => void;
  onRemoveLayer: (layerId: string) => void;
  onUpdateLayerPlacement: (layerId: string, placement: LayerPlacement) => void;
  onChangeCropBox: (
    box: Pick<CropParamsData, "cropX" | "cropY" | "cropW" | "cropH">
  ) => void;
  onChangeFreeCrop: (
    patch: Partial<
      Pick<
        CropParamsData,
        | "freeCropPoints"
        | "freeCropClosed"
        | "freeCropMode"
        | "freeCropTrimBounds"
      >
    >
  ) => void;
  onEyedropperHoverTone: (tone: SampledPreCurveTone | null) => void;
  onChangeCurveChannelPoints: (
    channel: CurveChannel,
    points: readonly CurvePoint[]
  ) => void;
  onSelectCutoutTool: (tool: CutoutCanvasTool) => void;
  onChangeCutoutBrushRadius: (radius: number) => void;
  onPickCutoutSeedColor: (
    sourcePoint: NormalizedPoint,
    hexColor: string
  ) => void;
  onBeginCutoutBrushStroke: (stroke: CutoutBrushStroke) => void;
  onUpdateCutoutBrushStroke: (stroke: CutoutBrushStroke) => void;
  onDropOverlayFile: (file: File) => void;
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, val));
}

export function CanvasViewport({
  documentInfo,
  layers,
  selectedLayerId,
  previewBlendMode,
  isSingleLayerCroppedMode,
  cropTool,
  lockedPixelRatio,
  showCropOverlay,
  showCutoutOverlay,
  cutoutTool,
  cutoutBrushRadius,
  cutoutBrushHardness,
  isCurvesEyedropperActive,
  activeCurveChannel,
  activeCurveChannelPoints,
  eyedropperHoverTone,
  isComparingOriginal,
  isLoadingImage,
  isAddingLayer,
  hasClipboardLayer,
  zoomScale,
  onSetZoomScale,
  onStepZoom,
  onSelectLayer,
  onCopyLayer,
  onCutLayer,
  onPasteLayer,
  onDuplicateLayer,
  onRemoveLayer,
  onUpdateLayerPlacement,
  onChangeCropBox,
  onChangeFreeCrop,
  onEyedropperHoverTone,
  onChangeCurveChannelPoints,
  onSelectCutoutTool,
  onChangeCutoutBrushRadius,
  onPickCutoutSeedColor,
  onBeginCutoutBrushStroke,
  onUpdateCutoutBrushStroke,
  onDropOverlayFile,
}: CanvasViewportProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageOverlayRef = useRef<HTMLDivElement | null>(null);
  const eyedropperOverlayRef = useRef<HTMLDivElement | null>(null);
  const eyedropperDragRef = useRef<EyedropperDragSession | null>(null);
  const layerCanvasCacheRef = useRef<
    Map<string, { imageData: ImageData; canvas: HTMLCanvasElement }>
  >(new Map());
  const compositeBufferRef = useRef<ImageData | null>(null);
  const dragSessionRef = useRef<LayerDragSession | null>(null);
  const shiftHeldRef = useRef(false);
  const reapplyDragForModifierRef = useRef<() => void>(() => {});

  const [wasmCompositorReady, setWasmCompositorReady] = useState(() =>
    isMainThreadWasmCompositorReady()
  );
  const [isDragOverlay, setIsDragOverlay] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    layerId: string | null;
  } | null>(null);
  const [draggingLayerId, setDraggingLayerId] = useState<string | null>(null);
  const [isMoveDragging, setIsMoveDragging] = useState(false);
  const [isShiftHeld, setIsShiftHeld] = useState(false);
  const [activeMargins, setActiveMargins] = useState<{
    guides: BackgroundMarginGuides;
    snappedX: HorizontalSnapTarget;
    snappedY: VerticalSnapTarget;
  } | null>(null);

  const singleCroppedOutput =
    isSingleLayerCroppedMode &&
    !showCropOverlay &&
    !showCutoutOverlay &&
    !isComparingOriginal;

  const canvasWidth =
    singleCroppedOutput && layers[0]
      ? layers[0].editedPreview.width
      : documentInfo.previewWidth;
  const canvasHeight =
    singleCroppedOutput && layers[0]
      ? layers[0].editedPreview.height
      : documentInfo.previewHeight;

  useEffect(() => {
    if (wasmCompositorReady) return;
    let cancelled = false;
    void ensureMainThreadWasmCompositor()
      .then(() => {
        if (!cancelled) {
          setWasmCompositorReady(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [wasmCompositorReady]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || canvasWidth <= 0 || canvasHeight <= 0) return;

    if (canvas.width !== canvasWidth || canvas.height !== canvasHeight) {
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resolveLayerRect = (
      layer: LayerState,
      srcWidth: number,
      srcHeight: number
    ): NormalizedRect => {
      if (singleCroppedOutput) {
        return { left: 0, top: 0, width: 1, height: 1 };
      }
      const effectiveCrop = buildEffectiveCropWithCutoutTrim(
        layer.cropParams,
        layer.cutoutParams,
        layer.cutoutBounds,
        layer.metadata.previewWidth,
        layer.metadata.previewHeight
      );
      const expectedCroppedPrev = hasActiveCropBox(effectiveCrop)
        ? resolvePixelCropDimensions(
            effectiveCrop,
            layer.metadata.previewWidth,
            layer.metadata.previewHeight
          )
        : null;
      const isUncroppedPreviewInFlight =
        expectedCroppedPrev !== null &&
        srcWidth === layer.metadata.previewWidth &&
        srcHeight === layer.metadata.previewHeight &&
        (expectedCroppedPrev.width !== layer.metadata.previewWidth ||
          expectedCroppedPrev.height !== layer.metadata.previewHeight);

      const useUncropped =
        isComparingOriginal ||
        ((showCropOverlay || showCutoutOverlay) &&
          layer.id === selectedLayerId) ||
        isUncroppedPreviewInFlight;
      return computeLayerVisibleRect(
        layer,
        documentInfo.fullWidth,
        documentInfo.fullHeight,
        useUncropped
      );
    };

    if (wasmCompositorReady) {
      let targetImgData = compositeBufferRef.current;
      if (
        !targetImgData ||
        targetImgData.width !== canvasWidth ||
        targetImgData.height !== canvasHeight
      ) {
        targetImgData = new ImageData(canvasWidth, canvasHeight);
        compositeBufferRef.current = targetImgData;
      }

      const compositeInputs: PreviewCompositeInputLayer[] = [];
      for (const layer of layers) {
        if (!layer.visible) continue;
        const src = isComparingOriginal
          ? layer.originalPreview
          : layer.editedPreview;
        const effectiveOpacity = isComparingOriginal
          ? 1
          : clamp(layer.opacity, 0, 1);
        if (effectiveOpacity <= 0) continue;

        const effectiveBlendMode: BlendMode = isComparingOriginal
          ? DEFAULT_BLEND_MODE
          : previewBlendMode && previewBlendMode.layerId === layer.id
            ? previewBlendMode.mode
            : (layer.blendMode ?? DEFAULT_BLEND_MODE);

        compositeInputs.push({
          imageData: src.imageData,
          width: src.width,
          height: src.height,
          rect: resolveLayerRect(layer, src.width, src.height),
          opacity: effectiveOpacity,
          blendMode: effectiveBlendMode,
        });
      }

      if (compositePreviewLayersWasm(compositeInputs, targetImgData)) {
        ctx.putImageData(targetImgData, 0, 0);
        return;
      }
    }

    const cache = layerCanvasCacheRef.current;
    const activeIds = new Set(layers.map((l) => l.id));
    for (const cachedId of cache.keys()) {
      if (!activeIds.has(cachedId)) {
        cache.delete(cachedId);
      }
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    for (const layer of layers) {
      if (!layer.visible) continue;

      const src = isComparingOriginal
        ? layer.originalPreview
        : layer.editedPreview;
      let entry = cache.get(layer.id);
      if (!entry) {
        entry = {
          imageData: src.imageData,
          canvas: document.createElement("canvas"),
        };
        cache.set(layer.id, entry);
      }
      if (
        entry.canvas.width !== src.width ||
        entry.canvas.height !== src.height
      ) {
        entry.canvas.width = src.width;
        entry.canvas.height = src.height;
        const offCtx = entry.canvas.getContext("2d");
        offCtx?.putImageData(src.imageData, 0, 0);
        entry.imageData = src.imageData;
      } else if (entry.imageData !== src.imageData) {
        const offCtx = entry.canvas.getContext("2d");
        offCtx?.putImageData(src.imageData, 0, 0);
        entry.imageData = src.imageData;
      }

      ctx.globalAlpha = isComparingOriginal ? 1 : clamp(layer.opacity, 0, 1);
      const rect = resolveLayerRect(layer, src.width, src.height);
      ctx.drawImage(
        entry.canvas,
        rect.left * canvas.width,
        rect.top * canvas.height,
        rect.width * canvas.width,
        rect.height * canvas.height
      );
    }
    ctx.globalAlpha = 1;
  }, [
    canvasHeight,
    canvasWidth,
    documentInfo.fullHeight,
    documentInfo.fullWidth,
    isComparingOriginal,
    layers,
    previewBlendMode,
    selectedLayerId,
    showCropOverlay,
    showCutoutOverlay,
    singleCroppedOutput,
    wasmCompositorReady,
  ]);

  useEffect(() => {
    reapplyDragForModifierRef.current = reapplyDragForModifier;
  });

  useEffect(() => {
    const setShift = (held: boolean) => {
      if (shiftHeldRef.current === held) return;
      shiftHeldRef.current = held;
      setIsShiftHeld(held);
      reapplyDragForModifierRef.current();
    };
    const handleKey = (e: KeyboardEvent) => setShift(e.shiftKey);
    const handleReset = () => setShift(false);
    const handleVisibility = () => {
      if (document.hidden) setShift(false);
    };

    window.addEventListener("keydown", handleKey);
    window.addEventListener("keyup", handleKey);
    window.addEventListener("blur", handleReset);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("keyup", handleKey);
      window.removeEventListener("blur", handleReset);
      document.removeEventListener("visibilitychange", handleVisibility);
      shiftHeldRef.current = false;
    };
  }, []);

  const beginLayerDrag = (
    layer: LayerState,
    rect: NormalizedRect,
    handle: LayerDragHandle,
    e: React.PointerEvent
  ) => {
    e.preventDefault();
    e.stopPropagation();

    onSelectLayer(layer.id);
    shiftHeldRef.current = e.shiftKey;
    setIsShiftHeld(e.shiftKey);

    const canvasEl = canvasRef.current;
    const overlayEl = stageOverlayRef.current;
    if (!canvasEl || !overlayEl) return;

    const stageRect = canvasEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    let margins: BackgroundMarginGuides | null = null;
    if (handle === "move") {
      const bgLayer = layers.find((l) => l.isBackground);
      const refFrame: NormalizedRect =
        !layer.isBackground && bgLayer && bgLayer.visible && !singleCroppedOutput
          ? computeLayerVisibleRect(
              bgLayer,
              documentInfo.fullWidth,
              documentInfo.fullHeight,
              false
            )
          : { left: 0, top: 0, width: 1, height: 1 };
      margins = computeBackgroundMargins(
        refFrame,
        documentInfo.fullWidth,
        documentInfo.fullHeight
      );
    }

    overlayEl.setPointerCapture(e.pointerId);
    setDraggingLayerId(layer.id);
    setIsMoveDragging(handle === "move");
    dragSessionRef.current = {
      layerId: layer.id,
      handle,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      startPlacement: { ...layer.placement },
      startRect: { ...rect },
      hasMoved: false,
      margins,
    };
  };

  const applyMoveDrag = (
    session: LayerDragSession,
    clientX: number,
    clientY: number
  ) => {
    const rawDx = (clientX - session.startClientX) / session.stageWidth;
    const rawDy = (clientY - session.startClientY) / session.stageHeight;

    let appliedDx = rawDx;
    let appliedDy = rawDy;

    if (session.margins && shiftHeldRef.current) {
      const threshX = SNAP_THRESHOLD_PX / session.stageWidth;
      const threshY = SNAP_THRESHOLD_PX / session.stageHeight;
      const snap = snapTranslationToMargins(
        session.startRect,
        rawDx,
        rawDy,
        session.margins,
        threshX,
        threshY
      );
      appliedDx = snap.snappedDx;
      appliedDy = snap.snappedDy;
      setActiveMargins({
        guides: session.margins,
        snappedX: snap.snappedX,
        snappedY: snap.snappedY,
      });
    } else {
      setActiveMargins(null);
    }

    onUpdateLayerPlacement(session.layerId, {
      ...session.startPlacement,
      centerX: clamp(session.startPlacement.centerX + appliedDx, -1.5, 2.5),
      centerY: clamp(session.startPlacement.centerY + appliedDy, -1.5, 2.5),
    });
  };

  const reapplyDragForModifier = () => {
    const session = dragSessionRef.current;
    if (!session || session.handle !== "move" || !session.hasMoved) return;
    applyMoveDrag(session, session.lastClientX, session.lastClientY);
  };

  const handleLayerPointerMove = (e: React.PointerEvent) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    session.lastClientX = e.clientX;
    session.lastClientY = e.clientY;
    shiftHeldRef.current = e.shiftKey;
    setIsShiftHeld(e.shiftKey);

    const rawDx = (e.clientX - session.startClientX) / session.stageWidth;
    const rawDy = (e.clientY - session.startClientY) / session.stageHeight;

    if (session.handle === "move") {
      if (!session.hasMoved) {
        if (
          Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY
          ) < DRAG_MOVE_THRESHOLD_PX
        ) {
          return;
        }
        session.hasMoved = true;
      }

      applyMoveDrag(session, e.clientX, e.clientY);
      return;
    }

    const { startRect, startPlacement, handle } = session;
    const eastAligned = handle.includes("e");
    const southAligned = handle.includes("s");

    const anchorX = eastAligned
      ? startRect.left
      : startRect.left + startRect.width;
    const anchorY = southAligned
      ? startRect.top
      : startRect.top + startRect.height;

    const safeW = Math.max(startRect.width, 1e-4);
    const safeH = Math.max(startRect.height, 1e-4);

    const proposedW = startRect.width + (eastAligned ? rawDx : -rawDx);
    const proposedH = startRect.height + (southAligned ? rawDy : -rawDy);
    const rawScaleFactor = (proposedW / safeW + proposedH / safeH) * 0.5;

    const minScaleForSize =
      startPlacement.scale * Math.max(0.03 / safeW, 0.03 / safeH);
    const minScale = Math.min(
      startPlacement.scale,
      Math.max(0.05, minScaleForSize)
    );
    const nextScale = clamp(startPlacement.scale * rawScaleFactor, minScale, 5.0);
    const appliedFactor = nextScale / startPlacement.scale;

    onUpdateLayerPlacement(session.layerId, {
      centerX: anchorX + (startPlacement.centerX - anchorX) * appliedFactor,
      centerY: anchorY + (startPlacement.centerY - anchorY) * appliedFactor,
      scale: nextScale,
    });
  };

  const endLayerDrag = (e: React.PointerEvent) => {
    const session = dragSessionRef.current;
    if (session && session.pointerId === e.pointerId) {
      dragSessionRef.current = null;
      setDraggingLayerId(null);
      setIsMoveDragging(false);
      setActiveMargins(null);
      if (stageOverlayRef.current?.hasPointerCapture(e.pointerId)) {
        stageOverlayRef.current.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverlay(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setIsDragOverlay(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverlay(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onDropOverlayFile(file);
    }
  };

  const selectedLayer =
    layers.find((l) => l.id === selectedLayerId) ?? layers[0] ?? null;
  const cropHostRect =
    showCropOverlay && selectedLayer
      ? computeLayerUncroppedRect(
          selectedLayer,
          documentInfo.fullWidth,
          documentInfo.fullHeight
        )
      : null;

  const cutoutHostRect =
    showCutoutOverlay && selectedLayer
      ? computeLayerUncroppedRect(
          selectedLayer,
          documentInfo.fullWidth,
          documentInfo.fullHeight
        )
      : null;

  const isCutoutToolCapturing = showCutoutOverlay && cutoutTool !== "none";

  const selectedLayerVisibleRect: NormalizedRect | null =
    selectedLayer && selectedLayer.visible
      ? singleCroppedOutput
        ? { left: 0, top: 0, width: 1, height: 1 }
        : computeLayerVisibleRect(
            selectedLayer,
            documentInfo.fullWidth,
            documentInfo.fullHeight,
            false
          )
      : null;

  const sampleSelectedLayerToneAtPointer = (
    clientX: number,
    clientY: number
  ): SampledPreCurveTone | null => {
    const el = eyedropperOverlayRef.current;
    if (!el || !selectedLayer) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const u = (clientX - rect.left) / rect.width;
    const v = (clientY - rect.top) / rect.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;

    const preview = selectedLayer.editedPreview;
    if (preview.width > 0 && preview.height > 0) {
      const px = Math.min(preview.width - 1, Math.floor(u * preview.width));
      const py = Math.min(preview.height - 1, Math.floor(v * preview.height));
      const alpha = preview.imageData.data[(py * preview.width + px) * 4 + 3];
      if (alpha < 8) return null;
    }

    return samplePreCurveProbe(selectedLayer.preCurveProbe, u, v);
  };

  const handleEyedropperPointerDown = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (e.button !== 0) return;
    const tone = sampleSelectedLayerToneAtPointer(e.clientX, e.clientY);
    if (!tone) return;

    e.preventDefault();
    e.stopPropagation();

    const toneX = getToneForChannel(tone, activeCurveChannel);
    const startY = evaluateCurveAt(activeCurveChannelPoints, toneX);
    const { points, index } = upsertCurvePointAtX(
      activeCurveChannelPoints,
      toneX,
      startY
    );

    eyedropperDragRef.current = {
      pointerId: e.pointerId,
      startClientY: e.clientY,
      lockedTone: tone,
      basePoints: points,
      pointIndex: index,
      startY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    onEyedropperHoverTone(tone);
    onChangeCurveChannelPoints(activeCurveChannel, points);
  };

  const handleEyedropperPointerMove = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    const session = eyedropperDragRef.current;
    if (session && session.pointerId === e.pointerId) {
      const deltaY =
        (session.startClientY - e.clientY) / EYEDROPPER_DRAG_RANGE_PX;
      const nextY = clamp(session.startY + deltaY, 0, 1);
      const nextPoints = cloneCurvePoints(session.basePoints);
      nextPoints[session.pointIndex] = {
        x: session.basePoints[session.pointIndex].x,
        y: nextY,
      };
      onEyedropperHoverTone(session.lockedTone);
      onChangeCurveChannelPoints(activeCurveChannel, nextPoints);
      return;
    }

    const tone = sampleSelectedLayerToneAtPointer(e.clientX, e.clientY);
    onEyedropperHoverTone(tone);
  };

  const endEyedropperDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = eyedropperDragRef.current;
    if (session && session.pointerId === e.pointerId) {
      eyedropperDragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 min-h-0 flex flex-col kapri-stage overflow-hidden select-none"
    >
      <div
        className={`flex-1 min-h-0 flex items-center justify-center p-4 sm:p-8 ${
          zoomScale === "fit" ? "overflow-hidden" : "overflow-auto"
        }`}
      >
        <div
          className={`relative border border-ink-700 shadow-2xl shadow-black/80 kapri-checkerboard ${
            zoomScale === "fit"
              ? "max-w-full max-h-full flex items-center justify-center"
              : "shrink-0"
          }`}
        >
          <canvas
            ref={canvasRef}
            style={
              zoomScale === "fit"
                ? {
                    maxWidth: "100%",
                    maxHeight: "calc(100vh - 8.5rem)",
                    width: "auto",
                    height: "auto",
                  }
                : {
                    width: `${Math.round(canvasWidth * zoomScale)}px`,
                    height: `${Math.round(canvasHeight * zoomScale)}px`,
                  }
            }
            className="block"
          />

          {!showCropOverlay &&
            !isCutoutToolCapturing &&
            !isComparingOriginal &&
            !isCurvesEyedropperActive && (
              <div
                ref={stageOverlayRef}
                onPointerMove={handleLayerPointerMove}
                onPointerUp={endLayerDrag}
                onPointerCancel={endLayerDrag}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    layerId: selectedLayer?.id ?? null,
                  });
                }}
                className="absolute inset-0 z-10 select-none touch-none"
              >
                {layers.map((layer, idx) => {
                  if (!layer.visible) return null;

                  const isSelected = layer.id === selectedLayer?.id;
                  const isDragging = draggingLayerId === layer.id;
                  const rect: NormalizedRect = singleCroppedOutput
                    ? { left: 0, top: 0, width: 1, height: 1 }
                    : computeLayerVisibleRect(
                        layer,
                        documentInfo.fullWidth,
                        documentInfo.fullHeight,
                        showCutoutOverlay && isSelected
                      );

                  const showSubtleBgBox =
                    layer.isBackground &&
                    isSelected &&
                    (layers.length > 1 ||
                      !isDefaultPlacement(
                        layer.placement,
                        DEFAULT_BACKGROUND_PLACEMENT
                      ));

                  const boxBorderClass = !layer.isBackground
                    ? isSelected
                      ? "ring-2 ring-white shadow-[0_0_0_1px_#000000]"
                      : "ring-1 ring-white/55 shadow-[0_0_0_1px_#000000] hover:ring-white"
                    : showSubtleBgBox
                      ? "ring-1 ring-white/75"
                      : "ring-0 hover:ring-1 hover:ring-white/40";

                  const showHandles = !layer.isBackground && isSelected;

                  return (
                    <div
                      key={layer.id}
                      data-layer-id={layer.id}
                      onPointerDown={(e) =>
                        beginLayerDrag(layer, rect, "move", e)
                      }
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectLayer(layer.id);
                        setContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          layerId: layer.id,
                        });
                      }}
                      style={{
                        left: `${rect.left * 100}%`,
                        top: `${rect.top * 100}%`,
                        width: `${rect.width * 100}%`,
                        height: `${rect.height * 100}%`,
                        zIndex: idx + 1,
                      }}
                      className={`absolute ${boxBorderClass} ${
                        isDragging ? "cursor-grabbing" : "cursor-grab"
                      }`}
                    >
                      {showHandles && (
                        <>
                          <div className="pointer-events-none absolute -top-5 left-0 max-w-full truncate px-1.5 py-0.5 bg-white text-black border border-black text-[10px] font-semibold leading-none">
                            {layer.name}
                          </div>

                          <div
                            onPointerDown={(e) =>
                              beginLayerDrag(layer, rect, "nw", e)
                            }
                            className="absolute -left-1.5 -top-1.5 w-3 h-3 bg-white border border-black cursor-nwse-resize"
                          />
                          <div
                            onPointerDown={(e) =>
                              beginLayerDrag(layer, rect, "ne", e)
                            }
                            className="absolute -right-1.5 -top-1.5 w-3 h-3 bg-white border border-black cursor-nesw-resize"
                          />
                          <div
                            onPointerDown={(e) =>
                              beginLayerDrag(layer, rect, "sw", e)
                            }
                            className="absolute -left-1.5 -bottom-1.5 w-3 h-3 bg-white border border-black cursor-nesw-resize"
                          />
                          <div
                            onPointerDown={(e) =>
                              beginLayerDrag(layer, rect, "se", e)
                            }
                            className="absolute -right-1.5 -bottom-1.5 w-3 h-3 bg-white border border-black cursor-nwse-resize"
                          />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

          {activeMargins && !showCropOverlay && !isComparingOriginal && (
            <div className="pointer-events-none absolute inset-0 z-30">
              {(
                [
                  { key: "left", x: activeMargins.guides.leftMarginX },
                  { key: "center", x: activeMargins.guides.centerX },
                  { key: "right", x: activeMargins.guides.rightMarginX },
                ] as const
              ).map(({ key, x }) => {
                const isSnapped = activeMargins.snappedX === key;
                return (
                  <div
                    key={`v-${key}`}
                    style={{
                      left: `${x * 100}%`,
                      top: `${activeMargins.guides.frame.top * 100}%`,
                      height: `${activeMargins.guides.frame.height * 100}%`,
                    }}
                    className={`absolute -translate-x-1/2 ${
                      isSnapped
                        ? "w-[1.5px] bg-white shadow-[0_0_0_1px_#000000]"
                        : "w-0 border-l border-dashed border-white/55"
                    }`}
                  />
                );
              })}
              {(
                [
                  { key: "top", y: activeMargins.guides.topMarginY },
                  { key: "center", y: activeMargins.guides.centerY },
                  { key: "bottom", y: activeMargins.guides.bottomMarginY },
                ] as const
              ).map(({ key, y }) => {
                const isSnapped = activeMargins.snappedY === key;
                return (
                  <div
                    key={`h-${key}`}
                    style={{
                      top: `${y * 100}%`,
                      left: `${activeMargins.guides.frame.left * 100}%`,
                      width: `${activeMargins.guides.frame.width * 100}%`,
                    }}
                    className={`absolute -translate-y-1/2 ${
                      isSnapped
                        ? "h-[1.5px] bg-white shadow-[0_0_0_1px_#000000]"
                        : "h-0 border-t border-dashed border-white/55"
                    }`}
                  />
                );
              })}
            </div>
          )}

          {showCropOverlay && selectedLayer && cropHostRect && (
            <div
              className="absolute z-20"
              style={{
                left: `${cropHostRect.left * 100}%`,
                top: `${cropHostRect.top * 100}%`,
                width: `${cropHostRect.width * 100}%`,
                height: `${cropHostRect.height * 100}%`,
              }}
            >
              {cropTool === "pen" ? (
                <PenCropOverlay
                  crop={selectedLayer.cropParams}
                  fullWidth={selectedLayer.metadata.fullWidth}
                  fullHeight={selectedLayer.metadata.fullHeight}
                  onChangeFreeCrop={onChangeFreeCrop}
                />
              ) : (
                <CropOverlay
                  crop={selectedLayer.cropParams}
                  lockedPixelRatio={lockedPixelRatio}
                  fullWidth={selectedLayer.metadata.fullWidth}
                  fullHeight={selectedLayer.metadata.fullHeight}
                  onChangeCropBox={onChangeCropBox}
                />
              )}
            </div>
          )}

          {showCutoutOverlay && selectedLayer && cutoutHostRect && (
            <div
              className={`absolute z-20 ${
                cutoutTool === "none" ? "pointer-events-none" : ""
              }`}
              style={{
                left: `${cutoutHostRect.left * 100}%`,
                top: `${cutoutHostRect.top * 100}%`,
                width: `${cutoutHostRect.width * 100}%`,
                height: `${cutoutHostRect.height * 100}%`,
              }}
            >
              <CutoutOverlay
                cutoutTool={cutoutTool}
                brushRadius={cutoutBrushRadius}
                brushHardness={cutoutBrushHardness}
                crop={selectedLayer.cropParams}
                cutout={selectedLayer.cutoutParams}
                cutoutBounds={selectedLayer.cutoutBounds}
                originalPreview={selectedLayer.originalPreview}
                onChangeBrushRadius={onChangeCutoutBrushRadius}
                onExitTool={() => onSelectCutoutTool("none")}
                onPickSeedColor={onPickCutoutSeedColor}
                onBeginBrushStroke={onBeginCutoutBrushStroke}
                onUpdateBrushStroke={onUpdateCutoutBrushStroke}
              />
            </div>
          )}

          {isCurvesEyedropperActive &&
            !showCropOverlay &&
            !isComparingOriginal &&
            selectedLayerVisibleRect && (
              <div
                ref={eyedropperOverlayRef}
                onPointerDown={handleEyedropperPointerDown}
                onPointerMove={handleEyedropperPointerMove}
                onPointerUp={endEyedropperDrag}
                onPointerCancel={endEyedropperDrag}
                onPointerLeave={() => {
                  if (!eyedropperDragRef.current) {
                    onEyedropperHoverTone(null);
                  }
                }}
                style={{
                  left: `${selectedLayerVisibleRect.left * 100}%`,
                  top: `${selectedLayerVisibleRect.top * 100}%`,
                  width: `${selectedLayerVisibleRect.width * 100}%`,
                  height: `${selectedLayerVisibleRect.height * 100}%`,
                }}
                className="absolute z-20 cursor-crosshair select-none touch-none ring-1 ring-white"
              />
            )}

          {isComparingOriginal && (
            <div className="absolute top-3 left-3 z-20 px-2.5 py-1 bg-black/90 border border-ink-600 text-[11px] font-medium text-white">
              Original
            </div>
          )}
        </div>
      </div>

      {isCurvesEyedropperActive && eyedropperHoverTone && !isMoveDragging && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute bottom-14 sm:bottom-3 left-3 z-30 flex items-center gap-2 px-2.5 py-1.5 retro-window text-[11px] font-mono tabular-nums text-ink-100"
        >
          <span
            className="w-3.5 h-3.5 border border-ink-600 shrink-0"
            style={{
              backgroundColor: `rgb(${eyedropperHoverTone.r8}, ${eyedropperHoverTone.g8}, ${eyedropperHoverTone.b8})`,
            }}
          />
          <span>
            RGB({eyedropperHoverTone.r8}, {eyedropperHoverTone.g8},{" "}
            {eyedropperHoverTone.b8})
          </span>
        </div>
      )}

      <div
        role="status"
        aria-live="polite"
        aria-hidden={!isMoveDragging}
        className={`pointer-events-none absolute bottom-14 sm:bottom-3 left-3 z-30 flex items-center gap-2 px-2.5 py-1.5 retro-window text-[11px] transition-opacity duration-150 ${
          isMoveDragging ? "opacity-100" : "opacity-0"
        } ${isShiftHeld ? "text-white" : "text-ink-300"}`}
      >
        <kbd
          className={`px-1.5 py-0.5 border text-[10px] font-mono font-medium leading-none ${
            isShiftHeld
              ? "bg-white border-white text-black"
              : "bg-[#181818] border-ink-700 text-ink-300"
          }`}
        >
          Shift
        </kbd>
        <span>
          {isShiftHeld
            ? "Snapping to margins and center"
            : "Hold Shift to snap to margins"}
        </span>
      </div>

      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 p-1 retro-window text-xs">
        <button
          type="button"
          onClick={() => onStepZoom(-0.25)}
          title="Zoom out"
          className="retro-btn p-1.5 cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onSetZoomScale("fit")}
          title="Fit image to viewport"
          className={`px-2 py-1 text-[11px] font-mono tabular-nums cursor-pointer ${
            zoomScale === "fit" ? "retro-btn-active font-semibold" : "retro-btn"
          }`}
        >
          {zoomScale === "fit" ? "FIT" : `${Math.round(zoomScale * 100)}%`}
        </button>

        <button
          type="button"
          onClick={() => onSetZoomScale(1)}
          title="Actual preview pixels (100%)"
          className={`p-1.5 cursor-pointer ${
            zoomScale === 1 ? "retro-btn-active" : "retro-btn"
          }`}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onStepZoom(0.25)}
          title="Zoom in"
          className="retro-btn p-1.5 cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>

        <span className="px-2 py-1 text-[11px] font-mono tabular-nums text-ink-400">
          {canvasWidth}×{canvasHeight}
        </span>
      </div>

      {(isLoadingImage || isAddingLayer) && (
        <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-3 z-30">
          <div className="retro-window px-4 py-3 flex items-center gap-2.5 text-xs text-ink-100">
            <Loader2 className="w-4 h-4 text-white animate-spin shrink-0" />
            <span>
              {isAddingLayer ? "Adding overlay layer..." : "Loading image..."}
            </span>
          </div>
        </div>
      )}

      {isDragOverlay && (
        <div className="absolute inset-3 border border-dashed border-white bg-black/80 flex flex-col items-center justify-center gap-2 z-40 pointer-events-none">
          <Upload className="w-6 h-6 text-white" />
          <span className="text-xs font-medium text-white">
            Drop image to add as overlay layer
          </span>
        </div>
      )}

      {contextMenu &&
        typeof document !== "undefined" &&
        (() => {
          const targetLayer = contextMenu.layerId
            ? layers.find((l) => l.id === contextMenu.layerId) ?? selectedLayer
            : selectedLayer;
          const busy = isLoadingImage || isAddingLayer;
          const entries: ContextMenuEntry[] = [
            {
              kind: "item",
              label: "Cut",
              shortcut: "Ctrl+X",
              disabled: busy || !targetLayer || targetLayer.isBackground,
              onSelect: () => targetLayer && onCutLayer(targetLayer.id),
            },
            {
              kind: "item",
              label: "Copy",
              shortcut: "Ctrl+C",
              disabled: isLoadingImage || !targetLayer,
              onSelect: () => targetLayer && onCopyLayer(targetLayer.id),
            },
            {
              kind: "item",
              label: "Paste",
              shortcut: "Ctrl+V",
              disabled: busy || !hasClipboardLayer,
              onSelect: onPasteLayer,
            },
            {
              kind: "item",
              label: "Duplicate Layer",
              shortcut: "Ctrl+D",
              disabled: busy || !targetLayer,
              onSelect: () => targetLayer && onDuplicateLayer(targetLayer.id),
            },
            { kind: "divider" },
            {
              kind: "item",
              label: "Delete Layer",
              shortcut: "Backspace",
              danger: true,
              disabled: busy || !targetLayer || targetLayer.isBackground,
              onSelect: () => targetLayer && onRemoveLayer(targetLayer.id),
            },
          ];
          return createPortal(
            <ContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              entries={entries}
              ariaLabel="Canvas context menu"
              onClose={() => setContextMenu(null)}
            />,
            document.body
          );
        })()}
    </div>
  );
}
