import { useEffect, useRef, useState } from "react";
import {
  Loader2,
  Maximize2,
  TrendingDown,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { CropOverlay } from "./CropOverlay";
import { PenCropOverlay } from "./PenCropOverlay";
import {
  estimateStylizeCompression,
  formatByteSize,
  type CompressionStats,
} from "../engine/compression";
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
} from "../types/crop";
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
import { isNeutralStylizeParams } from "../types/stylize";
import {
  DEFAULT_BACKGROUND_PLACEMENT,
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
  isCurvesEyedropperActive: boolean;
  activeCurveChannel: CurveChannel;
  activeCurveChannelPoints: readonly CurvePoint[];
  eyedropperHoverTone: SampledPreCurveTone | null;
  isComparingOriginal: boolean;
  isLoadingImage: boolean;
  isAddingLayer: boolean;
  onSelectLayer: (layerId: string) => void;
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
  isCurvesEyedropperActive,
  activeCurveChannel,
  activeCurveChannelPoints,
  eyedropperHoverTone,
  isComparingOriginal,
  isLoadingImage,
  isAddingLayer,
  onSelectLayer,
  onUpdateLayerPlacement,
  onChangeCropBox,
  onChangeFreeCrop,
  onEyedropperHoverTone,
  onChangeCurveChannelPoints,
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
  // Shift acts as a temporary modifier: magnetic snapping + guides only while held
  const shiftHeldRef = useRef(false);
  const reapplyDragForModifierRef = useRef<() => void>(() => { });

  const [wasmCompositorReady, setWasmCompositorReady] = useState(() =>
    isMainThreadWasmCompositorReady()
  );
  const [zoomScale, setZoomScale] = useState<number | "fit">("fit");
  const [isDragOverlay, setIsDragOverlay] = useState(false);
  const [draggingLayerId, setDraggingLayerId] = useState<string | null>(null);
  // Mirrors of the drag/Shift refs so the contextual hint re-renders on change
  const [isMoveDragging, setIsMoveDragging] = useState(false);
  const [isShiftHeld, setIsShiftHeld] = useState(false);
  const [activeMargins, setActiveMargins] = useState<{
    guides: BackgroundMarginGuides;
    snappedX: HorizontalSnapTarget;
    snappedY: VerticalSnapTarget;
  } | null>(null);

  const singleCroppedOutput =
    isSingleLayerCroppedMode && !showCropOverlay && !isComparingOriginal;

  const canvasWidth =
    singleCroppedOutput && layers[0]
      ? layers[0].editedPreview.width
      : documentInfo.previewWidth;
  const canvasHeight =
    singleCroppedOutput && layers[0]
      ? layers[0].editedPreview.height
      : documentInfo.previewHeight;

  // Eagerly initialize main-thread Rust WASM LayerCompositor for zero-lag blend previews
  useEffect(() => {
    if (wasmCompositorReady) return;
    let cancelled = false;
    void ensureMainThreadWasmCompositor()
      .then(() => {
        if (!cancelled) {
          setWasmCompositorReady(true);
        }
      })
      .catch(() => {
        // Fallback 2D canvas path stays active if WASM init fails
      });
    return () => {
      cancelled = true;
    };
  }, [wasmCompositorReady]);

  // Composite all visible layers bottom-to-top onto the backing HTML5 Canvas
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
      const expectedCroppedPrev = hasActiveCropBox(layer.cropParams)
        ? resolvePixelCropDimensions(
          layer.cropParams,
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
        (showCropOverlay && layer.id === selectedLayerId) ||
        isUncroppedPreviewInFlight;
      return computeLayerVisibleRect(
        layer,
        documentInfo.fullWidth,
        documentInfo.fullHeight,
        useUncropped
      );
    };

    // Primary Path: Exact Rust WebAssembly Porter-Duff + 28 Clip Studio Blend Mode Compositor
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

    // Boot Fallback (first ~5 ms while WASM module compiles)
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
    singleCroppedOutput,
    wasmCompositorReady,
  ]);

  // Reset zoom to fit only when a brand-new base document is loaded
  useEffect(() => {
    setZoomScale("fit");
  }, [documentInfo.id]);

  // Keep the latest drag re-evaluation callback reachable from stable key listeners
  useEffect(() => {
    reapplyDragForModifierRef.current = reapplyDragForModifier;
  });

  // Track Shift as a temporary modifier; re-evaluate an in-progress drag immediately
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

  const stepZoom = (delta: number) => {
    setZoomScale((prev) => {
      const current = prev === "fit" ? 1 : prev;
      return Math.min(3, Math.max(0.25, Number((current + delta).toFixed(2))));
    });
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

    // Ignore transparent cutout holes (e.g. freeform polygon masks or rotated corners)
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

  // Prefer the selected layer if it uses Dithering / Halftone / Pixel Scale; otherwise fall back to topmost active stylized layer
  const activeStylizedLayer =
    selectedLayer &&
      selectedLayer.visible &&
      !isNeutralStylizeParams(selectedLayer.stylizeParams)
      ? selectedLayer
      : [...layers]
        .reverse()
        .find((l) => l.visible && !isNeutralStylizeParams(l.stylizeParams)) ??
      null;

  const stylizedFullCropDims = activeStylizedLayer
    ? resolvePixelCropDimensions(
      activeStylizedLayer.cropParams,
      activeStylizedLayer.metadata.fullWidth,
      activeStylizedLayer.metadata.fullHeight
    )
    : null;
  const stylizedFullWidth = stylizedFullCropDims?.width ?? 0;
  const stylizedFullHeight = stylizedFullCropDims?.height ?? 0;
  const stylizedPreviewData = activeStylizedLayer?.editedPreview ?? null;
  const stylizedParams = activeStylizedLayer?.stylizeParams ?? null;

  const [compressionStats, setCompressionStats] =
    useState<CompressionStats | null>(null);

  useEffect(() => {
    if (
      !stylizedPreviewData ||
      !stylizedParams ||
      stylizedFullWidth <= 0 ||
      stylizedFullHeight <= 0
    ) {
      setCompressionStats(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void estimateStylizeCompression(
        stylizedPreviewData.imageData,
        stylizedParams,
        stylizedFullWidth,
        stylizedFullHeight
      ).then((stats) => {
        if (!cancelled) {
          setCompressionStats(stats);
        }
      });
    }, 90);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    stylizedFullHeight,
    stylizedFullWidth,
    stylizedParams,
    stylizedPreviewData,
  ]);

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 min-h-0 flex flex-col kapri-glow overflow-hidden select-none"
    >
      {/* Canvas Stage */}
      <div
        className={`flex-1 min-h-0 flex items-center justify-center p-4 sm:p-8 ${zoomScale === "fit" ? "overflow-hidden" : "overflow-auto"
          }`}
      >
        <div
          className={`relative shadow-2xl shadow-black/70 ring-1 ring-ink-800/90 kapri-checkerboard rounded-sm ${zoomScale === "fit"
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

          {/* Interactive Layer Bounding Boxes (Select + Click & Drag Translation + Corner Resize) */}
          {!showCropOverlay && !isComparingOriginal && !isCurvesEyedropperActive && (
            <div
              ref={stageOverlayRef}
              onPointerMove={handleLayerPointerMove}
              onPointerUp={endLayerDrag}
              onPointerCancel={endLayerDrag}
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
                    false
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
                    ? "ring-2 ring-accent-400 shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"
                    : "ring-1 ring-white/55 shadow-[0_0_0_1px_rgba(0,0,0,0.55)] hover:ring-accent-300/85"
                  : showSubtleBgBox
                    ? "ring-1 ring-accent-400/75"
                    : "ring-0 hover:ring-1 hover:ring-ink-400/40";

                const showHandles = !layer.isBackground && isSelected;

                return (
                  <div
                    key={layer.id}
                    data-layer-id={layer.id}
                    onPointerDown={(e) => beginLayerDrag(layer, rect, "move", e)}
                    style={{
                      left: `${rect.left * 100}%`,
                      top: `${rect.top * 100}%`,
                      width: `${rect.width * 100}%`,
                      height: `${rect.height * 100}%`,
                      zIndex: idx + 1,
                    }}
                    className={`absolute transition-shadow ${boxBorderClass} ${isDragging ? "cursor-grabbing" : "cursor-grab"
                      }`}
                  >
                    {showHandles && (
                      <>
                        {/* Floating Selected Overlay Badge */}
                        <div className="pointer-events-none absolute -top-5 left-0 max-w-full truncate px-1.5 py-0.5 rounded bg-accent-500 text-ink-950 text-[10px] font-semibold leading-none shadow">
                          {layer.name}
                        </div>

                        {/* 4 Corner Proportional Resize Handles */}
                        <div
                          onPointerDown={(e) =>
                            beginLayerDrag(layer, rect, "nw", e)
                          }
                          className="absolute -left-1.5 -top-1.5 w-3 h-3 rounded-xs bg-accent-400 border border-ink-950 shadow cursor-nwse-resize"
                        />
                        <div
                          onPointerDown={(e) =>
                            beginLayerDrag(layer, rect, "ne", e)
                          }
                          className="absolute -right-1.5 -top-1.5 w-3 h-3 rounded-xs bg-accent-400 border border-ink-950 shadow cursor-nesw-resize"
                        />
                        <div
                          onPointerDown={(e) =>
                            beginLayerDrag(layer, rect, "sw", e)
                          }
                          className="absolute -left-1.5 -bottom-1.5 w-3 h-3 rounded-xs bg-accent-400 border border-ink-950 shadow cursor-nesw-resize"
                        />
                        <div
                          onPointerDown={(e) =>
                            beginLayerDrag(layer, rect, "se", e)
                          }
                          className="absolute -right-1.5 -bottom-1.5 w-3 h-3 rounded-xs bg-accent-400 border border-ink-950 shadow cursor-nwse-resize"
                        />
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Magnetic Background Margin Guides (visible ONLY while actively translating with mouse) */}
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
                    className={`absolute -translate-x-1/2 ${isSnapped
                        ? "w-[1.5px] bg-accent-400 shadow-[0_0_8px_rgba(227,3,252,0.85)]"
                        : "w-0 border-l border-dashed border-accent-300/45"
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
                    className={`absolute -translate-y-1/2 ${isSnapped
                        ? "h-[1.5px] bg-accent-400 shadow-[0_0_8px_rgba(227,3,252,0.85)]"
                        : "h-0 border-t border-dashed border-accent-300/45"
                      }`}
                  />
                );
              })}
            </div>
          )}

          {/* Interactive Crop Box or Free-Crop Pen Overlay scoped to Selected Layer */}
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

          {/* Curves Targeted Tone Eyedropper Surface (scoped to selected visible layer) */}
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
                className="absolute z-20 cursor-crosshair select-none touch-none ring-1 ring-accent-400/55"
              />
            )}

          {/* Before / After Compare Pill */}
          {isComparingOriginal && (
            <div className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded-md bg-ink-950/85 backdrop-blur-sm border border-accent-500/40 text-[11px] font-semibold uppercase tracking-wider text-accent-300 shadow-lg">
              Original (Unedited)
            </div>
          )}
        </div>
      </div>

      {/* Sampled Eyedropper Swatch Readout (bottom-left corner, only while sampling with Curves Eyedropper) */}
      {isCurvesEyedropperActive && eyedropperHoverTone && !isMoveDragging && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute bottom-14 sm:bottom-3 left-3 z-30 flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-ink-950/90 backdrop-blur-md border border-accent-500/40 text-[11px] font-mono text-ink-200 shadow-lg shadow-black/50"
        >
          <span
            className="w-3.5 h-3.5 rounded-sm border border-white/25 shrink-0"
            style={{
              backgroundColor: `rgb(${eyedropperHoverTone.r8}, ${eyedropperHoverTone.g8}, ${eyedropperHoverTone.b8})`,
            }}
          />
          <span className="tabular-nums">
            RGB {eyedropperHoverTone.r8} · {eyedropperHoverTone.g8} ·{" "}
            {eyedropperHoverTone.b8}
          </span>
        </div>
      )}

      {/* Contextual Shift hint (bottom-left corner, only while moving a layer) */}
      <div
        role="status"
        aria-live="polite"
        aria-hidden={!isMoveDragging}
        className={`pointer-events-none absolute bottom-14 sm:bottom-3 left-3 z-30 flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-ink-950/80 backdrop-blur-sm border text-[11px] font-medium shadow-md shadow-black/40 transition-opacity duration-150 ${isMoveDragging ? "opacity-100" : "opacity-0"
          } ${isShiftHeld
            ? "border-accent-500/50 text-accent-300"
            : "border-ink-800 text-ink-300"
          }`}
      >
        <kbd
          className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold leading-none ${isShiftHeld
              ? "bg-accent-500/20 border-accent-500/50 text-accent-200"
              : "bg-ink-900 border-ink-700 text-ink-400"
            }`}
        >
          ⇧ Shift
        </kbd>
        <span>
          {isShiftHeld
            ? "Margins and Alignment Enabled"
            : "Press Shift for Margins and Alignment"}
        </span>
      </div>

      {/* Bottom Floating Viewport HUD */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-xl bg-ink-900/90 backdrop-blur-md border border-ink-800 shadow-lg text-xs text-ink-300">
        <button
          type="button"
          onClick={() => stepZoom(-0.25)}
          title="Zoom out"
          className="p-1.5 rounded-lg hover:bg-ink-800 text-ink-400 hover:text-ink-100 transition-colors cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setZoomScale("fit")}
          title="Fit image to viewport"
          className={`px-2 py-1 rounded-lg font-mono text-[11px] transition-colors cursor-pointer ${zoomScale === "fit"
              ? "bg-ink-800 text-accent-400 font-semibold"
              : "hover:bg-ink-800 text-ink-300"
            }`}
        >
          {zoomScale === "fit" ? "FIT" : `${Math.round(zoomScale * 100)}%`}
        </button>

        <button
          type="button"
          onClick={() => setZoomScale(1)}
          title="1:1 Preview Pixels"
          className={`p-1.5 rounded-lg transition-colors cursor-pointer ${zoomScale === 1
              ? "bg-ink-800 text-accent-400"
              : "hover:bg-ink-800 text-ink-400 hover:text-ink-100"
            }`}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => stepZoom(0.25)}
          title="Zoom in"
          className="p-1.5 rounded-lg hover:bg-ink-800 text-ink-400 hover:text-ink-100 transition-colors cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>

        <span className="mx-1.5 h-3.5 w-px bg-ink-800" />
        <span className="px-1.5 text-[11px] font-mono text-ink-500">
          Preview {canvasWidth}×{canvasHeight}
        </span>
      </div>

      {/* Bottom-Right Space Saved HUD (visible when Dithering / Halftone / Pixel Scale is active) */}
      {activeStylizedLayer && compressionStats && (
        <div
          role="status"
          aria-live="polite"
          title={`Estimated full-resolution compression (${stylizedFullWidth}×${stylizedFullHeight}): ${formatByteSize(
            compressionStats.originalBytes
          )} raw RGB → ${formatByteSize(
            compressionStats.compressedBytes
          )} (${compressionStats.detailLabel})`}
          className={`absolute bottom-14 sm:bottom-3 right-3 z-20 flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-ink-900/92 backdrop-blur-md border border-accent-500/35 shadow-lg shadow-black/50 transition-opacity ${isComparingOriginal ? "opacity-55" : "opacity-100"
            }`}
        >
          <div className="w-7 h-7 rounded-lg bg-accent-500/15 border border-accent-500/30 flex items-center justify-center shrink-0">
            <TrendingDown className="w-3.5 h-3.5 text-accent-400" />
          </div>

          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-semibold text-ink-100">
                Saved {formatByteSize(compressionStats.savedBytes)}
              </span>
              <span className="px-1.5 py-0.5 rounded-md bg-accent-500/20 border border-accent-500/35 font-mono text-[10px] font-semibold text-accent-300 tabular-nums">
                −{compressionStats.savedPercent.toFixed(1)}%
              </span>
            </div>
            <div className="mt-0.5 text-[10px] font-mono text-ink-400 tabular-nums truncate max-w-60">
              {layers.length > 1 ? `${activeStylizedLayer.name} · ` : ""}
              {formatByteSize(compressionStats.originalBytes)} →{" "}
              {formatByteSize(compressionStats.compressedBytes)} ·{" "}
              {compressionStats.detailLabel}
            </div>
          </div>
        </div>
      )}

      {/* Loading Spinner Overlay */}
      {(isLoadingImage || isAddingLayer) && (
        <div className="absolute inset-0 bg-ink-950/75 backdrop-blur-xs flex flex-col items-center justify-center gap-3 z-30">
          <Loader2 className="w-8 h-8 text-accent-400 animate-spin" />
          <span className="text-sm font-medium text-ink-200">
            {isAddingLayer
              ? "Adding overlay image layer..."
              : "Building Linear-RGB WASM Cache..."}
          </span>
        </div>
      )}

      {/* Drag & Drop Overlay Image */}
      {isDragOverlay && (
        <div className="absolute inset-3 rounded-2xl border-2 border-dashed border-accent-400 bg-ink-950/85 backdrop-blur-xs flex flex-col items-center justify-center gap-2 z-40 pointer-events-none">
          <Upload className="w-8 h-8 text-accent-400" />
          <span className="text-sm font-semibold text-ink-100">
            Drop image to add as overlay layer
          </span>
        </div>
      )}
    </div>
  );
}