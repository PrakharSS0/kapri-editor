import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorClient } from "../engine/EditorClient";
import { decodeImageFile } from "../engine/decode";
import { exportFullResFrame, stripFileExtension } from "../engine/export";
import { DEFAULT_BLEND_MODE, type BlendMode } from "../types/blend";
import {
  LinearHistory,
  sameLayerOrder,
  sameLayersAsSnapshot,
  sameRenderInputs,
  snapshotDoc,
  snapshotLayer,
  type DocSnapshot,
  type LayerEditSnapshot,
} from "../engine/history";

/** Max undo steps kept (each step is a handful of shared object references, no pixels). */
const HISTORY_CAPACITY = 100;
/** Removed / undone-added layers keep their WASM engine alive so undo is instant; bounded. */
const MAX_HIDDEN_LAYERS = 3;
/** Non-pointer continuous edits (e.g. holding arrow keys on a focused slider) coalesce within this window. */
const KEY_COALESCE_MS = 350;
import {
  clearPersistedSession,
  deleteLayerAsset,
  loadLayerAsset,
  loadPersistedSession,
  pruneLayerAssetsExcept,
  resetAndSaveBackgroundAsset,
  saveLayerAsset,
  saveSessionManifest,
  type PersistedLayerManifestEntry,
} from "../engine/storage";
import {
  CROP_PRESETS,
  NEUTRAL_CROP_PARAMS,
  cloneCropParams,
  computeCenteredAspectCrop,
  hasActiveCropBox,
  hasActiveFreeCrop,
  isNeutralCropParams,
  resolvePixelCropDimensions,
  type CropParamsData,
  type CropPresetId,
  type CropToolMode,
  type CropTransformKey,
  type NormalizedPoint,
} from "../types/crop";
import {
  NEUTRAL_CUTOUT_PARAMS,
  cloneCutoutParams,
  hasActiveCutout,
  isNeutralCutoutParams,
  type CutoutBrushStroke,
  type CutoutCanvasTool,
  type CutoutParamsData,
  type CutoutSourceBounds,
} from "../types/cutout";
import {
  CURVE_PRESETS,
  NEUTRAL_CHANNEL_POINTS,
  NEUTRAL_CURVES_PARAMS,
  cloneCurvePoints,
  cloneCurvesParams,
  isNeutralCurvesParams,
  sanitizeCurvePoints,
  unpackPackedHistogram,
  type CurveChannel,
  type CurvePoint,
  type CurvePresetId,
  type PreCurveProbeData,
  type SampledPreCurveTone,
} from "../types/curves";
import {
  NEUTRAL_TEXTURE_PARAMS,
  isNeutralTextureParams,
  type TextureParamsData,
} from "../types/texture";
import {
  NEUTRAL_STYLIZE_PARAMS,
  isNeutralStylizeParams,
  type StylizeParamsData,
} from "../types/stylize";
import {
  NEUTRAL_EDIT_PARAMS,
  isNeutralParams,
  type CompositeExportLayerSpec,
  type EditParamsData,
  type ExportOptions,
  type InspectorTab,
  type PreviewCurvesStatsPayload,
} from "../types/editor";
import {
  DEFAULT_BACKGROUND_PLACEMENT,
  buildEffectiveCropWithCutoutTrim,
  computeInitialOverlayPlacement,
  computeLayerVisibleRect,
  hasLayerEdits,
  isDefaultPlacement,
  type DocumentInfo,
  type LayerPlacement,
  type LayerState,
} from "../types/layers";

function sameCutoutBounds(
  a: CutoutSourceBounds | null,
  b: CutoutSourceBounds | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const eps = 1e-5;
  return (
    Math.abs(a.x - b.x) < eps &&
    Math.abs(a.y - b.y) < eps &&
    Math.abs(a.w - b.w) < eps &&
    Math.abs(a.h - b.h) < eps
  );
}

function layerHasActiveFraming(
  layer: Pick<LayerState, "cropParams" | "cutoutParams">
): boolean {
  return (
    hasActiveCropBox(layer.cropParams) ||
    (hasActiveCutout(layer.cutoutParams) && layer.cutoutParams.trimToSubject)
  );
}

/**
 * When the user is actively framing a selected layer in the Crop tab (`previewCropped === false`)
 * or inspecting/brushing a cutout in the Cutout tab (`previewCutoutTrimmed === false`),
 * render its full uncropped rotated/translated canvas so interactive overlays align 1:1.
 */
function buildEffectivePreviewCropForLayer(
  layer: Pick<
    LayerState,
    "id" | "metadata" | "cropParams" | "cutoutParams" | "cutoutBounds"
  >,
  selectedId: string | null,
  tab: InspectorTab,
  previewCropped: boolean,
  previewCutoutTrimmed: boolean
): { crop: CropParamsData; suppressSubjectTrim: boolean } {
  const suppressFraming =
    layer.id === selectedId &&
    ((tab === "crop" && !previewCropped) ||
      (tab === "cutout" && !previewCutoutTrimmed));

  if (suppressFraming) {
    return {
      crop: {
        ...layer.cropParams,
        cropX: 0,
        cropY: 0,
        cropW: 1,
        cropH: 1,
        freeCropTrimBounds: false,
        subjectTrimBounds: null,
      },
      suppressSubjectTrim: true,
    };
  }

  return {
    crop: buildEffectiveCropWithCutoutTrim(
      layer.cropParams,
      layer.cutoutParams,
      layer.cutoutBounds,
      layer.metadata.fullWidth,
      layer.metadata.fullHeight
    ),
    suppressSubjectTrim: false,
  };
}

function sameEffectiveCrop(a: CropParamsData, b: CropParamsData): boolean {
  const eps = 1e-5;
  if (
    Math.abs(a.cropX - b.cropX) >= eps ||
    Math.abs(a.cropY - b.cropY) >= eps ||
    Math.abs(a.cropW - b.cropW) >= eps ||
    Math.abs(a.cropH - b.cropH) >= eps ||
    Math.abs(a.rotationDeg - b.rotationDeg) >= eps ||
    Math.abs(a.translateX - b.translateX) >= eps ||
    Math.abs(a.translateY - b.translateY) >= eps ||
    Math.abs(a.translateZ - b.translateZ) >= eps ||
    !sameCutoutBounds(a.subjectTrimBounds ?? null, b.subjectTrimBounds ?? null)
  ) {
    return false;
  }

  const aActive = hasActiveFreeCrop(a);
  const bActive = hasActiveFreeCrop(b);
  if (aActive !== bActive) return false;
  if (!aActive) return true;

  if (
    a.freeCropMode !== b.freeCropMode ||
    a.freeCropTrimBounds !== b.freeCropTrimBounds ||
    a.freeCropPoints.length !== b.freeCropPoints.length
  ) {
    return false;
  }

  for (let i = 0; i < a.freeCropPoints.length; i++) {
    if (
      Math.abs(a.freeCropPoints[i].x - b.freeCropPoints[i].x) >= eps ||
      Math.abs(a.freeCropPoints[i].y - b.freeCropPoints[i].y) >= eps
    ) {
      return false;
    }
  }
  return true;
}

interface LayerClipboardEntry {
  sourceLayerId: string;
  snapshot: LayerEditSnapshot;
  cutoutBounds: CutoutSourceBounds | null;
  kpimContainer: ArrayBuffer | null;
  originalPreview: LayerState["originalPreview"];
  editedPreview: LayerState["editedPreview"];
  curvesHistogram: LayerState["curvesHistogram"];
  preCurveProbe: LayerState["preCurveProbe"];
  wasCut: boolean;
  pasteCount: number;
}

const CLONE_OFFSET_STEP = 0.025;

function makeDuplicateLayerName(rawName: string): string {
  const trimmed = rawName.trim() || "Layer";
  const numbered = /^(.*)\s+Copy(?:\s+(\d+))?$/i.exec(trimmed);
  if (numbered) {
    const base = numbered[1].trim() || "Layer";
    const nextNum = numbered[2] ? Number(numbered[2]) + 1 : 2;
    return `${base} Copy ${nextNum}`;
  }
  return `${trimmed} Copy`;
}

function defaultPlacementForLayer(
  layer: LayerState,
  doc: DocumentInfo | null
): LayerPlacement {
  if (layer.isBackground || !doc) {
    return { ...DEFAULT_BACKGROUND_PLACEMENT };
  }
  return computeInitialOverlayPlacement(
    layer.metadata.fullWidth,
    layer.metadata.fullHeight,
    doc.fullWidth,
    doc.fullHeight
  );
}

/**
 * Lightweight parameter-only fingerprint of the active document and its layers
 * (excludes preview pixel buffers & histograms so async worker frames do not invalidate export state).
 */
function buildProjectExportSignature(
  doc: DocumentInfo | null,
  layers: readonly LayerState[]
): string | null {
  if (!doc || layers.length === 0) return null;
  return JSON.stringify({
    docId: doc.id,
    layers: layers.map((l) => ({
      id: l.id,
      visible: l.visible,
      opacity: l.opacity,
      blendMode: l.blendMode,
      placement: l.placement,
      params: l.params,
      curvesParams: l.curvesParams,
      textureParams: l.textureParams,
      stylizeParams: l.stylizeParams,
      cropParams: l.cropParams,
      cutoutParams: l.cutoutParams,
    })),
  });
}

function decodeCurvesStats(stats: PreviewCurvesStatsPayload): {
  curvesHistogram: LayerState["curvesHistogram"];
  preCurveProbe: PreCurveProbeData | null;
} {
  const curvesHistogram = unpackPackedHistogram(
    new Uint32Array(stats.histogramBuffer)
  );
  const preCurveProbe: PreCurveProbeData | null =
    stats.probeWidth > 0 &&
    stats.probeHeight > 0 &&
    stats.probeBuffer.byteLength >= stats.probeWidth * stats.probeHeight * 3
      ? {
          rgb: new Uint8Array(stats.probeBuffer),
          width: stats.probeWidth,
          height: stats.probeHeight,
        }
      : null;
  return { curvesHistogram, preCurveProbe };
}

export function usePhotoEditor() {
  const clientRef = useRef<EditorClient | null>(null);
  const nextLayerCounterRef = useRef(1);

  const [activeTab, setActiveTabState] = useState<InspectorTab>("adjustments");
  const [activeCurveChannel, setActiveCurveChannel] =
    useState<CurveChannel>("rgb");
  const [isCurvesEyedropperActive, setIsCurvesEyedropperActiveState] =
    useState(false);
  const [eyedropperHoverTone, setEyedropperHoverTone] =
    useState<SampledPreCurveTone | null>(null);
  const [cropTool, setCropToolState] = useState<CropToolMode>("box");
  const [previewCroppedInCropTab, setPreviewCroppedState] = useState(false);

  const [cutoutTool, setCutoutToolState] = useState<CutoutCanvasTool>("none");
  const [cutoutBrushRadius, setCutoutBrushRadiusState] = useState(0.03);
  const [cutoutBrushHardness, setCutoutBrushHardnessState] = useState(0.55);
  const [previewTrimmedInCutoutTab, setPreviewTrimmedInCutoutState] =
    useState(false);

  const [documentInfo, setDocumentInfo] = useState<DocumentInfo | null>(null);
  const [layers, setLayers] = useState<LayerState[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [previewBlendMode, setPreviewBlendMode] = useState<{
    layerId: string;
    mode: BlendMode;
  } | null>(null);
  const [lastRenderMs, setLastRenderMs] = useState<number | null>(null);

  const [isLoadingImage, setIsLoadingImage] = useState(false);
  const [isRestoringSession, setIsRestoringSession] = useState(true);
  const [isSessionSaved, setIsSessionSaved] = useState(false);
  const [isAddingLayer, setIsAddingLayer] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [hasClipboardLayer, setHasClipboardLayer] = useState(false);
  const [lastExportedSignature, setLastExportedSignature] = useState<string | null>(null);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Refs for synchronous access inside stable callbacks
  const documentInfoRef = useRef(documentInfo);
  documentInfoRef.current = documentInfo;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const selectedLayerIdRef = useRef(selectedLayerId);
  selectedLayerIdRef.current = selectedLayerId;
  const tabRef = useRef(activeTab);
  tabRef.current = activeTab;
  const cropToolRef = useRef(cropTool);
  cropToolRef.current = cropTool;
  const previewCroppedRef = useRef(previewCroppedInCropTab);
  previewCroppedRef.current = previewCroppedInCropTab;
  const previewCutoutTrimmedRef = useRef(previewTrimmedInCutoutTab);
  previewCutoutTrimmedRef.current = previewTrimmedInCutoutTab;
  const lastDispatchedCropByLayerRef = useRef<Map<string, CropParamsData>>(new Map());
  const sessionEpochRef = useRef(0);
  const isHydratingSessionRef = useRef(true);
  const saveTimerRef = useRef<number | null>(null);
  const hasPendingSaveRef = useRef(false);

  const getSelectedLayerSync = useCallback((): LayerState | null => {
    const currentLayers = layersRef.current;
    if (currentLayers.length === 0) return null;
    const selId = selectedLayerIdRef.current;
    return currentLayers.find((l) => l.id === selId) ?? currentLayers[0];
  }, []);

  const dispatchLayerPreview = useCallback(
    (
      layer: LayerState,
      nextSelectedId: string | null,
      nextTab: InspectorTab,
      nextPreviewCropped: boolean,
      force = false,
      nextPreviewCutoutTrimmed = previewCutoutTrimmedRef.current
    ) => {
      const { crop: effectiveCrop, suppressSubjectTrim } =
        buildEffectivePreviewCropForLayer(
          layer,
          nextSelectedId,
          nextTab,
          nextPreviewCropped,
          nextPreviewCutoutTrimmed
        );
      const lastCrop = lastDispatchedCropByLayerRef.current.get(layer.id);
      if (!force && lastCrop && sameEffectiveCrop(effectiveCrop, lastCrop)) {
        return;
      }
      lastDispatchedCropByLayerRef.current.set(
        layer.id,
        cloneCropParams(effectiveCrop)
      );
      clientRef.current?.requestPreview(
        layer.id,
        layer.params,
        layer.curvesParams,
        layer.textureParams,
        layer.stylizeParams,
        effectiveCrop,
        layer.cutoutParams,
        suppressSubjectTrim
      );
    },
    []
  );

  // ---------------------------------------------------------------------------
  // Linear undo / redo. Only parameter snapshots are stored; pixels stay in WASM.
  // ---------------------------------------------------------------------------
  const [history] = useState(() => new LinearHistory(HISTORY_CAPACITY));
  const [historyFlags, setHistoryFlags] = useState({
    canUndo: false,
    canRedo: false,
  });
  /** State as of the last closed gesture: the "before" image of the next edit. */
  const settledRef = useRef<DocSnapshot | null>(null);
  /** Last editable state seen by the history watcher (filters out pixel-only `onPreviewFrame` updates). */
  const lastObservedRef = useRef<DocSnapshot | null>(null);
  const gestureOpenRef = useRef(false);
  const isPointerDownRef = useRef(false);
  const historyTimerRef = useRef<number | null>(null);
  const clipboardRef = useRef<LayerClipboardEntry | null>(null);
  /** Layers not in the document right now whose WASM engines are kept for undo/redo. */
  const hiddenLayersRef = useRef<Map<string, LayerState>>(new Map());

  const syncHistoryFlags = useCallback(() => {
    const canUndo = history.canUndo;
    const canRedo = history.canRedo;
    setHistoryFlags((prev) =>
      prev.canUndo === canUndo && prev.canRedo === canRedo
        ? prev
        : { canUndo, canRedo }
    );
  }, [history]);

  const releaseHiddenLayer = useCallback((layerId: string) => {
    hiddenLayersRef.current.delete(layerId);
    lastDispatchedCropByLayerRef.current.delete(layerId);
    clientRef.current?.removeLayer(layerId);
    void deleteLayerAsset(layerId);
  }, []);

  /** Free engines no history step can reach any more, and enforce the hidden-engine cap. */
  const collectHiddenLayers = useCallback(() => {
    const hidden = hiddenLayersRef.current;
    while (hidden.size > MAX_HIDDEN_LAYERS) {
      const oldest = hidden.keys().next().value as string;
      history.pruneThroughLayer(oldest);
      releaseHiddenLayer(oldest);
    }
    if (hidden.size === 0) return;
    const referenced = history.referencedLayerIds();
    for (const id of [...hidden.keys()]) {
      if (!referenced.has(id)) releaseHiddenLayer(id);
    }
  }, [history, releaseHiddenLayer]);

  const clearHistoryTimer = useCallback(() => {
    if (historyTimerRef.current !== null) {
      window.clearTimeout(historyTimerRef.current);
      historyTimerRef.current = null;
    }
  }, []);

  /** Close the open gesture: the live state becomes the new "settled" baseline. */
  const commitGesture = useCallback(() => {
    clearHistoryTimer();
    gestureOpenRef.current = false;
    const current = layersRef.current;
    const snap =
      current.length === 0
        ? null
        : snapshotDoc(current, selectedLayerIdRef.current);
    settledRef.current = snap;
    lastObservedRef.current = snap;
  }, [clearHistoryTimer]);

  const scheduleCommit = useCallback(
    (delayMs: number) => {
      clearHistoryTimer();
      historyTimerRef.current = window.setTimeout(commitGesture, delayMs);
    },
    [clearHistoryTimer, commitGesture]
  );

  /** New document (upload / restore / close): history never spans documents. */
  const resetHistory = useCallback(() => {
    clearHistoryTimer();
    history.clear();
    settledRef.current = null;
    lastObservedRef.current = null;
    gestureOpenRef.current = false;
    isPointerDownRef.current = false;
    // Their engines are released by the caller (clearExisting / clearAllLayers).
    hiddenLayersRef.current.clear();
    syncHistoryFlags();
  }, [clearHistoryTimer, history, syncHistoryFlags]);

  /**
   * Detect edits centrally instead of instrumenting every mutator. Preview-frame updates only
   * replace pixel/histogram fields, so `sameLayersAsSnapshot(lastObservedRef, layers)` hits the
   * reference-equality fast path in O(layers) and neither pushes nor extends any timer.
   */
  useEffect(() => {
    if (layers.length === 0) {
      settledRef.current = null;
      lastObservedRef.current = null;
      return;
    }
    const settled = settledRef.current;
    if (!settled) {
      const initial = snapshotDoc(layers, selectedLayerIdRef.current);
      settledRef.current = initial;
      lastObservedRef.current = initial;
      return;
    }

    // Ignore worker preview-frame / histogram callbacks where no editable parameter changed
    if (
      lastObservedRef.current &&
      sameLayersAsSnapshot(lastObservedRef.current, layers)
    ) {
      return;
    }

    const nextSnap = snapshotDoc(layers, selectedLayerIdRef.current);
    lastObservedRef.current = nextSnap;

    // Layer additions, deletions, and z-order moves are always distinct atomic undo steps
    if (!sameLayerOrder(settled, layers)) {
      history.push(settled);
      clearHistoryTimer();
      gestureOpenRef.current = false;
      settledRef.current = nextSnap;
      collectHiddenLayers();
      syncHistoryFlags();
      return;
    }

    if (gestureOpenRef.current) {
      if (!isPointerDownRef.current) {
        scheduleCommit(KEY_COALESCE_MS);
      }
      return;
    }

    if (sameLayersAsSnapshot(settled, layers)) return;

    history.push(settled);
    gestureOpenRef.current = true;
    if (!isPointerDownRef.current) {
      scheduleCommit(KEY_COALESCE_MS);
    }
    collectHiddenLayers();
    syncHistoryFlags();
  }, [
    layers,
    history,
    clearHistoryTimer,
    scheduleCommit,
    collectHiddenLayers,
    syncHistoryFlags,
  ]);

  // Keep the idle baseline's selectedLayerId aligned when the user switches layers without editing
  useEffect(() => {
    if (!gestureOpenRef.current && settledRef.current) {
      if (settledRef.current.selectedLayerId !== selectedLayerId) {
        settledRef.current = { ...settledRef.current, selectedLayerId };
        if (lastObservedRef.current) {
          lastObservedRef.current = {
            ...lastObservedRef.current,
            selectedLayerId,
          };
        }
      }
    }
  }, [selectedLayerId]);

  useEffect(() => {
    // A new press closes any prior gesture; releasing closes the active drag gesture immediately.
    const onPointerDown = () => {
      isPointerDownRef.current = true;
      if (gestureOpenRef.current) commitGesture();
    };
    const onPointerRelease = () => {
      isPointerDownRef.current = false;
      if (gestureOpenRef.current) commitGesture();
    };
    const onDiscreteKey = (e: KeyboardEvent) => {
      if (
        gestureOpenRef.current &&
        (e.key === "Backspace" ||
          e.key === "Delete" ||
          e.key === "Enter" ||
          e.key === "Escape")
      ) {
        commitGesture();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerRelease, true);
    window.addEventListener("pointercancel", onPointerRelease, true);
    window.addEventListener("keydown", onDiscreteKey, true);
    window.addEventListener("blur", onPointerRelease);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerRelease, true);
      window.removeEventListener("pointercancel", onPointerRelease, true);
      window.removeEventListener("keydown", onDiscreteKey, true);
      window.removeEventListener("blur", onPointerRelease);
      clearHistoryTimer();
    };
  }, [commitGesture, clearHistoryTimer]);

  /**
   * Replace the live parameter state with `target`. Pixels are untouched: the engines already
   * hold the source image, so each layer whose render inputs changed is simply re-rendered.
   * `settledRef` is updated here, so applying a step never records a new step.
   */
  const applySnapshot = useCallback(
    (target: DocSnapshot): boolean => {
      const current = layersRef.current;
      const hidden = hiddenLayersRef.current;
      const currentById = new Map(current.map((l) => [l.id, l] as const));

      const next: LayerState[] = [];
      const rerender = new Set<string>();
      for (const snap of target.layers) {
        const source = currentById.get(snap.id) ?? hidden.get(snap.id);
        if (!source) continue;
        next.push({
          ...snap,
          cutoutBounds: source.cutoutBounds,
          originalPreview: source.originalPreview,
          editedPreview: source.editedPreview,
          curvesHistogram: source.curvesHistogram,
          preCurveProbe: source.preCurveProbe,
        });
        if (!currentById.has(snap.id) || !sameRenderInputs(snap, source)) {
          rerender.add(snap.id);
        }
      }
      if (next.length === 0) return false;

      const keep = new Set(next.map((l) => l.id));
      for (const l of current) {
        if (!keep.has(l.id)) hidden.set(l.id, l);
      }
      for (const id of keep) hidden.delete(id);

      const prevSelected = selectedLayerIdRef.current;
      const nextSelected =
        target.selectedLayerId && keep.has(target.selectedLayerId)
          ? target.selectedLayerId
          : next[0].id;

      layersRef.current = next;
      selectedLayerIdRef.current = nextSelected;
      setLayers(next);
      setSelectedLayerId(nextSelected);
      setPreviewBlendMode(null);

      if (
        prevSelected !== nextSelected &&
        ((tabRef.current === "crop" && !previewCroppedRef.current) ||
          (tabRef.current === "cutout" && !previewCutoutTrimmedRef.current))
      ) {
        if (prevSelected) rerender.add(prevSelected);
        rerender.add(nextSelected);
      }
      for (const layer of next) {
        if (rerender.has(layer.id)) {
          dispatchLayerPreview(
            layer,
            nextSelected,
            tabRef.current,
            previewCroppedRef.current,
            true
          );
        }
      }

      clearHistoryTimer();
      gestureOpenRef.current = false;
      isPointerDownRef.current = false;
      const appliedSnap = snapshotDoc(next, nextSelected);
      settledRef.current = appliedSnap;
      lastObservedRef.current = appliedSnap;
      collectHiddenLayers();
      return true;
    },
    [clearHistoryTimer, collectHiddenLayers, dispatchLayerPreview]
  );

  const stepHistory = useCallback(
    (direction: "undo" | "redo") => {
      commitGesture();
      const settled = settledRef.current;
      if (!settled) return;
      const target =
        direction === "undo" ? history.undo(settled) : history.redo(settled);
      if (target && !applySnapshot(target)) {
        history.clear();
      }
      syncHistoryFlags();
    },
    [applySnapshot, commitGesture, history, syncHistoryFlags]
  );

  const undo = useCallback(() => stepHistory("undo"), [stepHistory]);
  const redo = useCallback(() => stepHistory("redo"), [stepHistory]);

  const flushSessionSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    hasPendingSaveRef.current = false;

    if (isHydratingSessionRef.current) return;
    const client = clientRef.current;
    const doc = documentInfoRef.current;
    const currentLayers = layersRef.current;
    if (!client || !doc || currentLayers.length === 0) return;

    const epoch = sessionEpochRef.current;
    try {
      const encoded = await client.encodeSessionLayers(
        currentLayers.map((l) => ({
          layerId: l.id,
          visible: l.visible,
          isBackground: l.isBackground,
          opacity: l.opacity,
          blendMode: l.blendMode,
          centerX: l.placement.centerX,
          centerY: l.placement.centerY,
          scale: l.placement.scale,
          params: l.params,
          curves: l.curvesParams,
          texture: l.textureParams,
          stylize: l.stylizeParams,
          crop: l.cropParams,
          cutout: l.cutoutParams,
          cutoutBounds: l.cutoutBounds,
        }))
      );

      if (epoch !== sessionEpochRef.current || !documentInfoRef.current) {
        return;
      }

      const encodedById = new Map<string, Uint8Array>();
      for (const item of encoded) {
        encodedById.set(item.layerId, new Uint8Array(item.stateBuffer));
      }

      const entries: PersistedLayerManifestEntry[] = [];
      for (const l of currentLayers) {
        const wasmStateBytes = encodedById.get(l.id);
        if (!wasmStateBytes) return;
        entries.push({
          id: l.id,
          name: l.name,
          metadata: { ...l.metadata },
          cropPreset: l.cropPreset,
          customAspectRatio: l.customAspectRatio,
          customAspectLabel: l.customAspectLabel,
          wasmStateBytes,
        });
      }

      const ok = await saveSessionManifest({
        schemaVersion: 1,
        savedAt: Date.now(),
        documentInfo: { ...doc },
        selectedLayerId: selectedLayerIdRef.current ?? currentLayers[0].id,
        activeTab: tabRef.current,
        cropTool: cropToolRef.current,
        previewCroppedInCropTab: previewCroppedRef.current,
        nextLayerCounter: nextLayerCounterRef.current,
        layers: entries,
      });

      if (epoch === sessionEpochRef.current) {
        setIsSessionSaved(ok);
      }
    } catch {
      // Keep active session running in memory even if IndexedDB storage is unavailable
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const restoreEpoch = sessionEpochRef.current;
    const isCancelled = () => disposed || restoreEpoch !== sessionEpochRef.current;

    const client = new EditorClient({
      onPreviewFrame: (layerId, frame, curvesStats, cutoutBounds) => {
        const pixels = new Uint8ClampedArray(frame.buffer);
        const imageData = new ImageData(pixels, frame.width, frame.height);
        const decodedStats = decodeCurvesStats(curvesStats);
        setLayers((prev) => {
          const idx = prev.findIndex((l) => l.id === layerId);
          if (idx === -1) return prev;
          const current = prev[idx];
          const nextBounds = sameCutoutBounds(current.cutoutBounds, cutoutBounds)
            ? current.cutoutBounds
            : cutoutBounds;
          const next = [...prev];
          next[idx] = {
            ...current,
            cutoutBounds: nextBounds,
            editedPreview: {
              imageData,
              width: frame.width,
              height: frame.height,
            },
            ...decodedStats,
          };
          layersRef.current = next;
          return next;
        });
        setLastRenderMs(frame.renderMs);
      },
      onError: (msg) => {
        setErrorMessage(msg);
      },
    });

    clientRef.current = client;

    void (async () => {
      try {
        const persisted = await loadPersistedSession();
        if (!persisted || isCancelled()) {
          return;
        }

        const { manifest, layerAssets } = persisted;
        const hasSavedSelected = manifest.layers.some(
          (l) => l.id === manifest.selectedLayerId
        );
        const restoredSelectedId = hasSavedSelected
          ? manifest.selectedLayerId
          : manifest.layers[0].id;

        const restoredLayers: LayerState[] = [];
        const nextCropDispatchMap = new Map<string, CropParamsData>();
        let maxLayerNum = 0;
        let latestRenderMs: number | null = null;

        for (let i = 0; i < manifest.layers.length; i++) {
          const entry = manifest.layers[i];
          const match = /^layer-(\d+)$/.exec(entry.id);
          if (match) {
            maxLayerNum = Math.max(maxLayerNum, Number(match[1]));
          }

          const kpimContainer = layerAssets.get(entry.id);
          if (!kpimContainer) {
            throw new Error(`Missing persisted WASM image container for ${entry.id}.`);
          }

          // 1. Verify CRC32 & unpack image bytes inside Rust WebAssembly
          const unpacked = await client.unpackLayerAsset(kpimContainer);
          if (isCancelled()) return;

          // 2. Decode compressed source image bytes back to RGBA8
          const mimeType =
            unpacked.mimeType || entry.metadata.mimeType || "image/png";
          const fileName = unpacked.fileName || entry.metadata.fileName;
          const restoredFile = new File([unpacked.encodedBuffer], fileName, {
            type: mimeType,
          });
          const decodedImg = await decodeImageFile(restoredFile);
          if (isCancelled()) return;

          // 3. Decode KPRI binary edit state & render preview frames inside Rust WebAssembly
          const suppressCropFraming =
            entry.id === restoredSelectedId &&
            ((manifest.activeTab === "crop" &&
              !manifest.previewCroppedInCropTab) ||
              manifest.activeTab === "cutout");

          const restored = await client.restoreLayerFromWasm(
            entry.id,
            decodedImg.rgbaBuffer,
            decodedImg.width,
            decodedImg.height,
            entry.wasmStateBytes.slice().buffer,
            {
              clearExisting: i === 0,
              maxPreviewDim: 1280,
              suppressCropFraming,
            }
          );
          if (isCancelled()) return;

          const origImgData = new ImageData(
            new Uint8ClampedArray(restored.originalFrame.buffer),
            restored.originalFrame.width,
            restored.originalFrame.height
          );
          const editedImgData = new ImageData(
            new Uint8ClampedArray(restored.editedFrame.buffer),
            restored.editedFrame.width,
            restored.editedFrame.height
          );

          const ds = restored.decodedState;
          const decodedStats = decodeCurvesStats(restored.curvesStats);
          const layerMeta = {
            ...entry.metadata,
            fileName,
            mimeType,
            fullWidth: restored.fullWidth,
            fullHeight: restored.fullHeight,
            previewWidth: restored.previewWidth,
            previewHeight: restored.previewHeight,
          };

          const { crop: effectiveCrop } = buildEffectivePreviewCropForLayer(
            {
              id: entry.id,
              metadata: layerMeta,
              cropParams: ds.crop,
              cutoutParams: ds.cutout,
              cutoutBounds: ds.cutoutBounds,
            },
            restoredSelectedId,
            manifest.activeTab,
            manifest.previewCroppedInCropTab,
            false
          );
          nextCropDispatchMap.set(entry.id, cloneCropParams(effectiveCrop));
          latestRenderMs = restored.editedFrame.renderMs;

          restoredLayers.push({
            id: entry.id,
            name: entry.name || fileName,
            isBackground: ds.isBackground,
            visible: ds.visible,
            opacity: ds.opacity,
            blendMode: ds.blendMode,
            metadata: layerMeta,
            placement: {
              centerX: ds.centerX,
              centerY: ds.centerY,
              scale: ds.scale,
            },
            params: ds.params,
            curvesParams: ds.curves,
            textureParams: ds.texture,
            stylizeParams: ds.stylize,
            cropParams: ds.crop,
            cutoutParams: ds.cutout,
            cutoutBounds: ds.cutoutBounds,
            cropPreset: entry.cropPreset,
            customAspectRatio: entry.customAspectRatio,
            customAspectLabel: entry.customAspectLabel,
            originalPreview: {
              imageData: origImgData,
              width: restored.originalFrame.width,
              height: restored.originalFrame.height,
            },
            editedPreview: {
              imageData: editedImgData,
              width: restored.editedFrame.width,
              height: restored.editedFrame.height,
            },
            ...decodedStats,
          });
        }

        if (isCancelled() || restoredLayers.length === 0) return;

        if (!restoredLayers.some((l) => l.isBackground)) {
          restoredLayers[0] = { ...restoredLayers[0], isBackground: true };
        }

        const bgMeta = (
          restoredLayers.find((l) => l.isBackground) ?? restoredLayers[0]
        ).metadata;
        const restoredDoc: DocumentInfo = {
          ...manifest.documentInfo,
          fullWidth: bgMeta.fullWidth,
          fullHeight: bgMeta.fullHeight,
          previewWidth: bgMeta.previewWidth,
          previewHeight: bgMeta.previewHeight,
        };

        nextLayerCounterRef.current = Math.max(
          manifest.nextLayerCounter || 1,
          maxLayerNum + 1
        );
        lastDispatchedCropByLayerRef.current = nextCropDispatchMap;

        documentInfoRef.current = restoredDoc;
        layersRef.current = restoredLayers;
        selectedLayerIdRef.current = restoredSelectedId;
        tabRef.current = manifest.activeTab;
        cropToolRef.current = manifest.cropTool;
        previewCroppedRef.current = manifest.previewCroppedInCropTab;

        resetHistory();
        setDocumentInfo(restoredDoc);
        setLayers(restoredLayers);
        void pruneLayerAssetsExcept(restoredLayers.map((l) => l.id));
        setSelectedLayerId(restoredSelectedId);
        setActiveTabState(manifest.activeTab);
        setCropToolState(manifest.cropTool);
        setPreviewCroppedState(manifest.previewCroppedInCropTab);
        setLastRenderMs(latestRenderMs);
        setIsComparingOriginal(false);
        setLastExportedSignature(null);
        setIsSessionSaved(true);
      } catch (err) {
        if (!isCancelled()) {
          client.clearAllLayers();
          void clearPersistedSession();
          setErrorMessage(
            err instanceof Error
              ? `Could not restore previous session: ${err.message}`
              : "Could not restore previous local WASM session."
          );
        }
      } finally {
        if (!isCancelled()) {
          isHydratingSessionRef.current = false;
          setIsRestoringSession(false);
        }
      }
    })();

    return () => {
      disposed = true;
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (isHydratingSessionRef.current || !documentInfo || layers.length === 0) {
      return;
    }
    hasPendingSaveRef.current = true;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void flushSessionSave();
    }, 150);
  }, [
    documentInfo,
    layers,
    selectedLayerId,
    activeTab,
    cropTool,
    previewCroppedInCropTab,
    flushSessionSave,
  ]);

  useEffect(() => {
    const handlePageHide = () => {
      if (hasPendingSaveRef.current) {
        void flushSessionSave();
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden" && hasPendingSaveRef.current) {
        void flushSessionSave();
      }
    };
    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [flushSessionSave]);

  const uploadImage = useCallback(async (file: File) => {
    const client = clientRef.current;
    if (!client) return;

    sessionEpochRef.current += 1;
    const uploadEpoch = sessionEpochRef.current;
    isHydratingSessionRef.current = false;
    setIsRestoringSession(false);
    setIsSessionSaved(false);
    setLastExportedSignature(null);
    setIsLoadingImage(true);
    setErrorMessage(null);

    try {
      const [decoded, rawFileBuffer] = await Promise.all([
        decodeImageFile(file),
        file.arrayBuffer(),
      ]);
      const layerId = `layer-${nextLayerCounterRef.current++}`;
      const info = await client.loadLayer(
        layerId,
        decoded.rgbaBuffer,
        decoded.width,
        decoded.height,
        { clearExisting: true, maxPreviewDim: 1280 }
      );

      const origPixels = new Uint8ClampedArray(info.initialFrame.buffer);
      const editedPixels = new Uint8ClampedArray(origPixels);

      const origImgData = new ImageData(
        origPixels,
        info.previewWidth,
        info.previewHeight
      );
      const editedImgData = new ImageData(
        editedPixels,
        info.previewWidth,
        info.previewHeight
      );

      const metadata = {
        fileName: file.name,
        mimeType: file.type || "image/png",
        fileSize: file.size,
        fullWidth: info.fullWidth,
        fullHeight: info.fullHeight,
        previewWidth: info.previewWidth,
        previewHeight: info.previewHeight,
      };

      // Pack source image bytes into a CRC32-protected KPIM binary container via Rust WASM
      try {
        const kpimBuffer = await client.packLayerAsset(
          metadata.fileName,
          metadata.mimeType,
          metadata.fullWidth,
          metadata.fullHeight,
          rawFileBuffer
        );
        if (uploadEpoch === sessionEpochRef.current) {
          await resetAndSaveBackgroundAsset(layerId, kpimBuffer);
        }
      } catch {
        // Non-fatal if storage quota is exceeded
      }

      if (uploadEpoch !== sessionEpochRef.current) return;

      const neutralCrop = cloneCropParams(NEUTRAL_CROP_PARAMS);
      const decodedStats = decodeCurvesStats(info.curvesStats);
      const bgLayer: LayerState = {
        id: layerId,
        name: file.name,
        isBackground: true,
        visible: true,
        opacity: 1,
        blendMode: DEFAULT_BLEND_MODE,
        metadata,
        placement: { ...DEFAULT_BACKGROUND_PLACEMENT },
        params: { ...NEUTRAL_EDIT_PARAMS },
        curvesParams: cloneCurvesParams(NEUTRAL_CURVES_PARAMS),
        textureParams: { ...NEUTRAL_TEXTURE_PARAMS },
        stylizeParams: { ...NEUTRAL_STYLIZE_PARAMS },
        cropParams: neutralCrop,
        cutoutParams: cloneCutoutParams(NEUTRAL_CUTOUT_PARAMS),
        cutoutBounds: null,
        cropPreset: "free",
        customAspectRatio: null,
        customAspectLabel: "",
        originalPreview: {
          imageData: origImgData,
          width: info.previewWidth,
          height: info.previewHeight,
        },
        editedPreview: {
          imageData: editedImgData,
          width: info.previewWidth,
          height: info.previewHeight,
        },
        ...decodedStats,
      };

      const nextDoc: DocumentInfo = {
        id: `doc-${layerId}`,
        ...metadata,
      };

      lastDispatchedCropByLayerRef.current.clear();
      lastDispatchedCropByLayerRef.current.set(layerId, neutralCrop);

      documentInfoRef.current = nextDoc;
      layersRef.current = [bgLayer];
      selectedLayerIdRef.current = layerId;

      setDocumentInfo(nextDoc);
      resetHistory();
      setLayers([bgLayer]);
      setSelectedLayerId(layerId);
      setPreviewBlendMode(null);
      setPreviewCroppedState(false);
      setPreviewTrimmedInCutoutState(false);
      previewCutoutTrimmedRef.current = false;
      setCutoutToolState("none");
      setLastRenderMs(info.initialFrame.renderMs);
      setIsComparingOriginal(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load image into Kapri Editor."
      );
    } finally {
      setIsLoadingImage(false);
    }
  }, []);

  const addOverlayImage = useCallback(
    async (file: File) => {
      const client = clientRef.current;
      const doc = documentInfoRef.current;
      if (!client || !doc) return;

      setIsAddingLayer(true);
      setErrorMessage(null);

      const addEpoch = sessionEpochRef.current;
      try {
        const [decoded, rawFileBuffer] = await Promise.all([
          decodeImageFile(file),
          file.arrayBuffer(),
        ]);
        const layerId = `layer-${nextLayerCounterRef.current++}`;
        const info = await client.loadLayer(
          layerId,
          decoded.rgbaBuffer,
          decoded.width,
          decoded.height,
          { clearExisting: false, maxPreviewDim: 1280 }
        );

        const origPixels = new Uint8ClampedArray(info.initialFrame.buffer);
        const editedPixels = new Uint8ClampedArray(origPixels);

        const origImgData = new ImageData(
          origPixels,
          info.previewWidth,
          info.previewHeight
        );
        const editedImgData = new ImageData(
          editedPixels,
          info.previewWidth,
          info.previewHeight
        );

        const metadata = {
          fileName: file.name,
          mimeType: file.type || "image/png",
          fileSize: file.size,
          fullWidth: info.fullWidth,
          fullHeight: info.fullHeight,
          previewWidth: info.previewWidth,
          previewHeight: info.previewHeight,
        };

        try {
          const kpimBuffer = await client.packLayerAsset(
            metadata.fileName,
            metadata.mimeType,
            metadata.fullWidth,
            metadata.fullHeight,
            rawFileBuffer
          );
          if (addEpoch === sessionEpochRef.current) {
            await saveLayerAsset(layerId, kpimBuffer);
          }
        } catch {
          // Non-fatal if storage quota is exceeded
        }

        if (addEpoch !== sessionEpochRef.current) return;

        const placement = computeInitialOverlayPlacement(
          info.fullWidth,
          info.fullHeight,
          doc.fullWidth,
          doc.fullHeight
        );

        const neutralCrop = cloneCropParams(NEUTRAL_CROP_PARAMS);
        const decodedStats = decodeCurvesStats(info.curvesStats);
        const overlayLayer: LayerState = {
          id: layerId,
          name: file.name,
          isBackground: false,
          visible: true,
          opacity: 1,
          blendMode: DEFAULT_BLEND_MODE,
          metadata,
          placement,
          params: { ...NEUTRAL_EDIT_PARAMS },
          curvesParams: cloneCurvesParams(NEUTRAL_CURVES_PARAMS),
          textureParams: { ...NEUTRAL_TEXTURE_PARAMS },
          stylizeParams: { ...NEUTRAL_STYLIZE_PARAMS },
          cropParams: neutralCrop,
          cutoutParams: cloneCutoutParams(NEUTRAL_CUTOUT_PARAMS),
          cutoutBounds: null,
          cropPreset: "free",
          customAspectRatio: null,
          customAspectLabel: "",
          originalPreview: {
            imageData: origImgData,
            width: info.previewWidth,
            height: info.previewHeight,
          },
          editedPreview: {
            imageData: editedImgData,
            width: info.previewWidth,
            height: info.previewHeight,
          },
          ...decodedStats,
        };

        // If the previously selected layer was in uncropped Crop framing mode and has a crop box,
        // re-render it in cropped mode before selecting the newly added overlay.
        const prevSelected = getSelectedLayerSync();
        if (
          prevSelected &&
          ((tabRef.current === "crop" && !previewCroppedRef.current) ||
            (tabRef.current === "cutout" && !previewCutoutTrimmedRef.current)) &&
          layerHasActiveFraming(prevSelected)
        ) {
          dispatchLayerPreview(
            prevSelected,
            layerId,
            tabRef.current,
            previewCroppedRef.current,
            true
          );
        }

        lastDispatchedCropByLayerRef.current.set(layerId, neutralCrop);

        const nextLayers = [...layersRef.current, overlayLayer];
        layersRef.current = nextLayers;
        selectedLayerIdRef.current = layerId;

        setLayers(nextLayers);
        setSelectedLayerId(layerId);
        setPreviewBlendMode(null);
        setLastRenderMs(info.initialFrame.renderMs);
        setIsComparingOriginal(false);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to add overlay image."
        );
      } finally {
        setIsAddingLayer(false);
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  const selectLayer = useCallback(
    (layerId: string) => {
      if (layerId === selectedLayerIdRef.current) return;
      const target = layersRef.current.find((l) => l.id === layerId);
      if (!target) return;

      const prevSelected = getSelectedLayerSync();
      selectedLayerIdRef.current = layerId;
      setSelectedLayerId(layerId);
      setPreviewBlendMode(null);
      setEyedropperHoverTone(null);

      if (
        (tabRef.current === "crop" && !previewCroppedRef.current) ||
        (tabRef.current === "cutout" && !previewCutoutTrimmedRef.current)
      ) {
        if (prevSelected && layerHasActiveFraming(prevSelected)) {
          dispatchLayerPreview(
            prevSelected,
            layerId,
            tabRef.current,
            previewCroppedRef.current,
            true
          );
        }
        if (layerHasActiveFraming(target)) {
          dispatchLayerPreview(
            target,
            layerId,
            tabRef.current,
            previewCroppedRef.current,
            true
          );
        }
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  const toggleLayerVisibility = useCallback((layerId: string) => {
    setLayers((prev) => {
      const next = prev.map((l) =>
        l.id === layerId ? { ...l, visible: !l.visible } : l
      );
      layersRef.current = next;
      return next;
    });
  }, []);

  const moveLayerUp = useCallback((layerId: string) => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === layerId);
      if (idx === -1 || idx >= prev.length - 1) return prev;
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[idx + 1];
      next[idx + 1] = temp;
      layersRef.current = next;
      return next;
    });
  }, []);

  const moveLayerDown = useCallback((layerId: string) => {
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === layerId);
      if (idx <= 0) return prev;
      const next = [...prev];
      const temp = next[idx];
      next[idx] = next[idx - 1];
      next[idx - 1] = temp;
      layersRef.current = next;
      return next;
    });
  }, []);

  const removeLayer = useCallback(
    (layerId: string) => {
      const current = layersRef.current;
      const removedIdx = current.findIndex((l) => l.id === layerId);
      if (removedIdx === -1 || current[removedIdx].isBackground) return;

      // Soft delete: keep the WASM engine alive so Ctrl+Z restores the layer instantly.
      // It is released by collectHiddenLayers() once no history step can reach it.
      hiddenLayersRef.current.set(layerId, current[removedIdx]);
      lastDispatchedCropByLayerRef.current.delete(layerId);
      // (persisted source asset is deleted together with the engine, see releaseHiddenLayer)

      const nextLayers = current.filter((l) => l.id !== layerId);
      layersRef.current = nextLayers;
      setLayers(nextLayers);

      if (selectedLayerIdRef.current === layerId && nextLayers.length > 0) {
        const fallback = nextLayers[Math.min(removedIdx, nextLayers.length - 1)];
        selectedLayerIdRef.current = fallback.id;
        setSelectedLayerId(fallback.id);
        if (
          ((tabRef.current === "crop" && !previewCroppedRef.current) ||
            (tabRef.current === "cutout" && !previewCutoutTrimmedRef.current)) &&
          layerHasActiveFraming(fallback)
        ) {
          dispatchLayerPreview(
            fallback,
            fallback.id,
            tabRef.current,
            previewCroppedRef.current,
            true
          );
        }
      }
    },
    [dispatchLayerPreview]
  );

  const cloneAndInsertLayer = useCallback(
    async (
      source: {
        sourceLayerId: string;
        snapshot: LayerEditSnapshot;
        cutoutBounds: CutoutSourceBounds | null;
        kpimContainer?: ArrayBuffer | null;
        originalPreview: LayerState["originalPreview"];
        editedPreview: LayerState["editedPreview"];
        curvesHistogram: LayerState["curvesHistogram"];
        preCurveProbe: LayerState["preCurveProbe"];
      },
      options?: {
        insertAfterId?: string | null;
        offsetSteps?: number;
        preserveName?: boolean;
      }
    ) => {
      const client = clientRef.current;
      const doc = documentInfoRef.current;
      if (!client || !doc) return;

      const epoch = sessionEpochRef.current;
      setIsAddingLayer(true);
      setErrorMessage(null);

      try {
        // Resolve the highest-quality source bytes: cached KPIM container -> IndexedDB -> preview fallback
        let kpimBytes: ArrayBuffer | null = source.kpimContainer
          ? source.kpimContainer.slice(0)
          : await loadLayerAsset(source.sourceLayerId);

        let rgbaBuffer: ArrayBuffer;
        let width: number;
        let height: number;
        let kpimForStorage: ArrayBuffer | null = null;
        const mimeType = source.snapshot.metadata.mimeType || "image/png";
        const fileName = source.snapshot.metadata.fileName || source.snapshot.name;

        if (kpimBytes) {
          kpimForStorage = kpimBytes.slice(0);
          const unpacked = await client.unpackLayerAsset(kpimBytes);
          if (epoch !== sessionEpochRef.current) return;
          const file = new File([unpacked.encodedBuffer], unpacked.fileName || fileName, {
            type: unpacked.mimeType || mimeType,
          });
          const decoded = await decodeImageFile(file);
          rgbaBuffer = decoded.rgbaBuffer;
          width = decoded.width;
          height = decoded.height;
        } else {
          // Fallback when IndexedDB is unavailable (e.g., private browsing quota blocked)
          const copy = new Uint8ClampedArray(source.originalPreview.imageData.data);
          rgbaBuffer = copy.buffer;
          width = source.originalPreview.width;
          height = source.originalPreview.height;
        }

        if (epoch !== sessionEpochRef.current) return;

        const newLayerId = `layer-${nextLayerCounterRef.current++}`;
        const info = await client.loadLayer(newLayerId, rgbaBuffer, width, height, {
          clearExisting: false,
          maxPreviewDim: 1280,
        });

        if (epoch !== sessionEpochRef.current) {
          client.removeLayer(newLayerId);
          return;
        }

        if (kpimForStorage) {
          void saveLayerAsset(newLayerId, kpimForStorage);
        }

        const origPixels = new Uint8ClampedArray(info.initialFrame.buffer);
        const origImgData = new ImageData(
          origPixels,
          info.previewWidth,
          info.previewHeight
        );
        const editedImgData = new ImageData(
          new Uint8ClampedArray(source.editedPreview.imageData.data),
          source.editedPreview.width,
          source.editedPreview.height
        );

        const steps = options?.offsetSteps ?? 1;
        const offset = steps * CLONE_OFFSET_STEP;
        const nextPlacement: LayerPlacement = {
          centerX: Math.min(1.5, Math.max(-0.5, source.snapshot.placement.centerX + offset)),
          centerY: Math.min(1.5, Math.max(-0.5, source.snapshot.placement.centerY + offset)),
          scale: source.snapshot.placement.scale,
        };

        const clonedCrop = cloneCropParams(source.snapshot.cropParams);
        const newLayer: LayerState = {
          id: newLayerId,
          name: options?.preserveName
            ? source.snapshot.name
            : makeDuplicateLayerName(source.snapshot.name),
          isBackground: false,
          visible: true,
          opacity: source.snapshot.opacity,
          blendMode: source.snapshot.blendMode,
          metadata: {
            ...source.snapshot.metadata,
            fullWidth: info.fullWidth,
            fullHeight: info.fullHeight,
            previewWidth: info.previewWidth,
            previewHeight: info.previewHeight,
          },
          placement: nextPlacement,
          params: { ...source.snapshot.params },
          curvesParams: cloneCurvesParams(source.snapshot.curvesParams),
          textureParams: { ...source.snapshot.textureParams },
          stylizeParams: { ...source.snapshot.stylizeParams },
          cropParams: clonedCrop,
          cutoutParams: cloneCutoutParams(source.snapshot.cutoutParams),
          cutoutBounds: source.cutoutBounds ? { ...source.cutoutBounds } : null,
          cropPreset: source.snapshot.cropPreset,
          customAspectRatio: source.snapshot.customAspectRatio,
          customAspectLabel: source.snapshot.customAspectLabel,
          originalPreview: {
            imageData: origImgData,
            width: info.previewWidth,
            height: info.previewHeight,
          },
          editedPreview: {
            imageData: editedImgData,
            width: source.editedPreview.width,
            height: source.editedPreview.height,
          },
          curvesHistogram: source.curvesHistogram,
          preCurveProbe: source.preCurveProbe,
        };

        const prevSelected = getSelectedLayerSync();
        if (
          prevSelected &&
          ((tabRef.current === "crop" && !previewCroppedRef.current) ||
            (tabRef.current === "cutout" && !previewCutoutTrimmedRef.current)) &&
          layerHasActiveFraming(prevSelected)
        ) {
          dispatchLayerPreview(
            prevSelected,
            newLayerId,
            tabRef.current,
            previewCroppedRef.current,
            true
          );
        }

        const current = layersRef.current;
        const insertAfterIdx = options?.insertAfterId
          ? current.findIndex((l) => l.id === options.insertAfterId)
          : -1;
        const nextLayers = [...current];
        if (insertAfterIdx !== -1) {
          nextLayers.splice(insertAfterIdx + 1, 0, newLayer);
        } else {
          nextLayers.push(newLayer);
        }

        layersRef.current = nextLayers;
        selectedLayerIdRef.current = newLayerId;
        setLayers(nextLayers);
        setSelectedLayerId(newLayerId);
        setPreviewBlendMode(null);
        setIsComparingOriginal(false);
        setLastRenderMs(info.initialFrame.renderMs);

        // Render the cloned layer's exact non-destructive edit stack in WASM
        dispatchLayerPreview(
          newLayer,
          newLayerId,
          tabRef.current,
          previewCroppedRef.current,
          true
        );
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to duplicate or paste layer."
        );
      } finally {
        setIsAddingLayer(false);
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  const copyLayer = useCallback(
    (layerId?: string) => {
      const target = layerId
        ? layersRef.current.find((l) => l.id === layerId) ?? null
        : getSelectedLayerSync();
      if (!target) return;

      const entry: LayerClipboardEntry = {
        sourceLayerId: target.id,
        snapshot: snapshotLayer(target),
        cutoutBounds: target.cutoutBounds ? { ...target.cutoutBounds } : null,
        kpimContainer: null,
        originalPreview: target.originalPreview,
        editedPreview: target.editedPreview,
        curvesHistogram: target.curvesHistogram,
        preCurveProbe: target.preCurveProbe,
        wasCut: false,
        pasteCount: 0,
      };
      clipboardRef.current = entry;
      setHasClipboardLayer(true);

      // Snapshot the lossless KPIM asset right away so Paste keeps working even if the source is deleted
      void loadLayerAsset(target.id).then((buf) => {
        if (buf && clipboardRef.current === entry) {
          entry.kpimContainer = buf;
        }
      });
    },
    [getSelectedLayerSync]
  );

  const cutLayer = useCallback(
    (layerId?: string) => {
      const target = layerId
        ? layersRef.current.find((l) => l.id === layerId) ?? null
        : getSelectedLayerSync();
      if (!target || target.isBackground) return;

      const entry: LayerClipboardEntry = {
        sourceLayerId: target.id,
        snapshot: snapshotLayer(target),
        cutoutBounds: target.cutoutBounds ? { ...target.cutoutBounds } : null,
        kpimContainer: null,
        originalPreview: target.originalPreview,
        editedPreview: target.editedPreview,
        curvesHistogram: target.curvesHistogram,
        preCurveProbe: target.preCurveProbe,
        wasCut: true,
        pasteCount: 0,
      };
      clipboardRef.current = entry;
      setHasClipboardLayer(true);

      void loadLayerAsset(target.id).then((buf) => {
        if (buf && clipboardRef.current === entry) {
          entry.kpimContainer = buf;
        }
      });

      removeLayer(target.id);
    },
    [getSelectedLayerSync, removeLayer]
  );

  const pasteLayer = useCallback(() => {
    const entry = clipboardRef.current;
    if (!entry) return;

    const isFirstPasteAfterCut = entry.wasCut && entry.pasteCount === 0;
    const offsetSteps = isFirstPasteAfterCut ? 0 : entry.pasteCount + 1;
    entry.pasteCount += 1;

    void cloneAndInsertLayer(entry, {
      insertAfterId: null,
      offsetSteps,
      preserveName: isFirstPasteAfterCut,
    });
  }, [cloneAndInsertLayer]);

  const duplicateLayer = useCallback(
    (layerId?: string) => {
      const target = layerId
        ? layersRef.current.find((l) => l.id === layerId) ?? null
        : getSelectedLayerSync();
      if (!target) return;

      void cloneAndInsertLayer(
        {
          sourceLayerId: target.id,
          snapshot: snapshotLayer(target),
          cutoutBounds: target.cutoutBounds ? { ...target.cutoutBounds } : null,
          originalPreview: target.originalPreview,
          editedPreview: target.editedPreview,
          curvesHistogram: target.curvesHistogram,
          preCurveProbe: target.preCurveProbe,
        },
        {
          insertAfterId: target.id,
          offsetSteps: 1,
          preserveName: false,
        }
      );
    },
    [cloneAndInsertLayer, getSelectedLayerSync]
  );

  const updateLayerPlacement = useCallback(
    (layerId: string, placement: LayerPlacement) => {
      setLayers((prev) => {
        const idx = prev.findIndex((l) => l.id === layerId);
        if (idx === -1) return prev;
        const next = [...prev];
        next[idx] = { ...next[idx], placement };
        layersRef.current = next;
        return next;
      });
    },
    []
  );

  const resetLayerPlacement = useCallback((layerId: string) => {
    const doc = documentInfoRef.current;
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === layerId);
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = {
        ...next[idx],
        placement: defaultPlacementForLayer(next[idx], doc),
      };
      layersRef.current = next;
      return next;
    });
  }, []);

  const updateLayerOpacity = useCallback((layerId: string, opacity: number) => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(opacity) ? opacity : 1));
    setLayers((prev) => {
      const idx = prev.findIndex((l) => l.id === layerId);
      if (idx === -1) return prev;
      const next = [...prev];
      next[idx] = { ...next[idx], opacity: clamped };
      layersRef.current = next;
      return next;
    });
  }, []);

  const updateLayerBlendMode = useCallback(
    (layerId: string, blendMode: BlendMode) => {
      setPreviewBlendMode(null);
      setLayers((prev) => {
        const idx = prev.findIndex((l) => l.id === layerId);
        if (idx === -1) return prev;
        if (prev[idx].blendMode === blendMode) return prev;
        const next = [...prev];
        next[idx] = { ...next[idx], blendMode };
        layersRef.current = next;
        return next;
      });
    },
    []
  );

  const setLayerBlendModePreview = useCallback(
    (layerId: string | null, mode?: BlendMode) => {
      if (!layerId || !mode) {
        setPreviewBlendMode(null);
        return;
      }
      setPreviewBlendMode((prev) =>
        prev && prev.layerId === layerId && prev.mode === mode
          ? prev
          : { layerId, mode }
      );
    },
    []
  );

  const updateSelectedLayer = useCallback(
    (
      updater: (layer: LayerState) => LayerState,
      options?: { renderPreview?: boolean; forceRender?: boolean }
    ) => {
      const target = getSelectedLayerSync();
      if (!target) return;

      const updated = updater(target);
      setLayers((prev) => {
        const idx = prev.findIndex((l) => l.id === target.id);
        if (idx === -1) return prev;
        const next = [...prev];
        next[idx] = updated;
        layersRef.current = next;
        return next;
      });

      if (options?.renderPreview !== false) {
        dispatchLayerPreview(
          updated,
          selectedLayerIdRef.current,
          tabRef.current,
          previewCroppedRef.current,
          options?.forceRender ?? true
        );
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  const setIsCurvesEyedropperActive = useCallback((active: boolean) => {
    setIsCurvesEyedropperActiveState(active);
    if (!active) {
      setEyedropperHoverTone(null);
    }
  }, []);

  const setActiveTab = useCallback(
    (nextTab: InspectorTab) => {
      setActiveTabState(nextTab);
      tabRef.current = nextTab;
      if (nextTab !== "curves") {
        setIsCurvesEyedropperActiveState(false);
        setEyedropperHoverTone(null);
      }
      if (nextTab !== "cutout") {
        setCutoutToolState("none");
      }
      const selected = getSelectedLayerSync();
      if (selected) {
        // Always normalize diagnostic Ruby/Alpha view back to Composite when leaving Cutout tab
        if (
          nextTab !== "cutout" &&
          selected.cutoutParams.viewMode !== "composite"
        ) {
          const normalized: LayerState = {
            ...selected,
            cutoutParams: { ...selected.cutoutParams, viewMode: "composite" },
          };
          setLayers((prev) => {
            const idx = prev.findIndex((l) => l.id === selected.id);
            if (idx === -1) return prev;
            const next = [...prev];
            next[idx] = normalized;
            layersRef.current = next;
            return next;
          });
          dispatchLayerPreview(
            normalized,
            normalized.id,
            nextTab,
            previewCroppedRef.current,
            true
          );
          return;
        }
        dispatchLayerPreview(
          selected,
          selected.id,
          nextTab,
          previewCroppedRef.current,
          true
        );
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  const setPreviewCroppedInCropTab = useCallback(
    (enabled: boolean) => {
      setPreviewCroppedState(enabled);
      previewCroppedRef.current = enabled;
      const selected = getSelectedLayerSync();
      if (selected) {
        dispatchLayerPreview(
          selected,
          selected.id,
          tabRef.current,
          enabled,
          true
        );
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  // Tone & Color adjustments (applied to active selected layer)
  const updateParam = useCallback(
    <K extends keyof EditParamsData>(key: K, value: EditParamsData[K]) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        params: { ...layer.params, [key]: value },
      }));
    },
    [updateSelectedLayer]
  );

  const resetParam = useCallback(
    (key: keyof EditParamsData) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        params: { ...layer.params, [key]: NEUTRAL_EDIT_PARAMS[key] },
      }));
    },
    [updateSelectedLayer]
  );

  // Texture (Sharpness, Clarity, Vignette)
  const updateTextureParam = useCallback(
    <K extends keyof TextureParamsData>(key: K, value: TextureParamsData[K]) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        textureParams: { ...layer.textureParams, [key]: value },
      }));
    },
    [updateSelectedLayer]
  );

  const resetTextureParam = useCallback(
    (key: keyof TextureParamsData) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        textureParams: {
          ...layer.textureParams,
          [key]: NEUTRAL_TEXTURE_PARAMS[key],
        },
      }));
    },
    [updateSelectedLayer]
  );

  const resetToneAndColorParams = useCallback(() => {
    updateSelectedLayer((layer) => ({
      ...layer,
      params: { ...NEUTRAL_EDIT_PARAMS },
      textureParams: { ...NEUTRAL_TEXTURE_PARAMS },
    }));
  }, [updateSelectedLayer]);

  // sRGB Tone & Channel Curves (Master RGB, Red, Green, Blue)
  const updateCurveChannelPoints = useCallback(
    (channel: CurveChannel, points: readonly CurvePoint[]) => {
      const clean = sanitizeCurvePoints(points);
      updateSelectedLayer((layer) => ({
        ...layer,
        curvesParams: {
          ...layer.curvesParams,
          [channel]: clean,
        },
      }));
    },
    [updateSelectedLayer]
  );

  const resetCurveChannel = useCallback(
    (channel: CurveChannel) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        curvesParams: {
          ...layer.curvesParams,
          [channel]: cloneCurvePoints(NEUTRAL_CHANNEL_POINTS),
        },
      }));
    },
    [updateSelectedLayer]
  );

  const applyCurvePreset = useCallback(
    (presetId: CurvePresetId) => {
      const preset = CURVE_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      setActiveCurveChannel("rgb");
      updateSelectedLayer((layer) => ({
        ...layer,
        curvesParams: {
          ...layer.curvesParams,
          rgb: cloneCurvePoints(preset.points),
        },
      }));
    },
    [updateSelectedLayer]
  );

  const resetCurvesParams = useCallback(() => {
    updateSelectedLayer((layer) => ({
      ...layer,
      curvesParams: cloneCurvesParams(NEUTRAL_CURVES_PARAMS),
    }));
  }, [updateSelectedLayer]);

  // Stylize Effects (Dithering & Halftone)
  const updateStylizeParam = useCallback(
    <K extends keyof StylizeParamsData>(key: K, value: StylizeParamsData[K]) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        stylizeParams: { ...layer.stylizeParams, [key]: value },
      }));
    },
    [updateSelectedLayer]
  );

  const resetStylizeParam = useCallback(
    (key: keyof StylizeParamsData) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        stylizeParams: {
          ...layer.stylizeParams,
          [key]: NEUTRAL_STYLIZE_PARAMS[key],
        },
      }));
    },
    [updateSelectedLayer]
  );

  const resetStylizeParams = useCallback(() => {
    updateSelectedLayer((layer) => ({
      ...layer,
      stylizeParams: { ...NEUTRAL_STYLIZE_PARAMS },
    }));
  }, [updateSelectedLayer]);

  // Crop, Freeform Pen Crop/Mask, Central Rotation & Planar/Z Translation
  const selectCropTool = useCallback(
    (tool: CropToolMode) => {
      setCropToolState(tool);
      if (previewCroppedRef.current) {
        setPreviewCroppedInCropTab(false);
      }
    },
    [setPreviewCroppedInCropTab]
  );

  const updateFreeCrop = useCallback(
    (
      patch: Partial<
        Pick<
          CropParamsData,
          | "freeCropPoints"
          | "freeCropClosed"
          | "freeCropMode"
          | "freeCropTrimBounds"
        >
      >
    ) => {
      updateSelectedLayer(
        (layer) => {
          const nextPoints = patch.freeCropPoints
            ? patch.freeCropPoints.map((pt) => ({ x: pt.x, y: pt.y }))
            : layer.cropParams.freeCropPoints;
          const nextClosed =
            (patch.freeCropClosed ?? layer.cropParams.freeCropClosed) &&
            nextPoints.length >= 3;
          return {
            ...layer,
            cropParams: {
              ...layer.cropParams,
              ...patch,
              freeCropPoints: nextPoints,
              freeCropClosed: nextClosed,
            },
          };
        },
        { renderPreview: true, forceRender: false }
      );
    },
    [updateSelectedLayer]
  );

  const updateCropBox = useCallback(
    (box: Pick<CropParamsData, "cropX" | "cropY" | "cropW" | "cropH">) => {
      updateSelectedLayer(
        (layer) => ({
          ...layer,
          cropParams: { ...layer.cropParams, ...box },
        }),
        { renderPreview: true, forceRender: false }
      );
    },
    [updateSelectedLayer]
  );

  const selectCropPreset = useCallback(
    (presetId: CropPresetId) => {
      setCropToolState("box");
      if (presetId === "custom") {
        updateSelectedLayer(
          (layer) => ({ ...layer, cropPreset: "custom" }),
          { renderPreview: false }
        );
        return;
      }

      const preset = CROP_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;

      if (preset.ratio === null) {
        updateSelectedLayer(
          (layer) => ({ ...layer, cropPreset: presetId }),
          { renderPreview: false }
        );
        return;
      }

      const ratio = preset.ratio;
      updateSelectedLayer(
        (layer) => {
          const fitted = computeCenteredAspectCrop(
            ratio,
            layer.metadata.fullWidth,
            layer.metadata.fullHeight
          );
          return {
            ...layer,
            cropPreset: presetId,
            cropParams: { ...layer.cropParams, ...fitted },
          };
        },
        { renderPreview: true, forceRender: false }
      );
    },
    [updateSelectedLayer]
  );

  const applyCustomCropRatio = useCallback(
    (ratio: number, label: string) => {
      setCropToolState("box");
      updateSelectedLayer(
        (layer) => {
          const fitted = computeCenteredAspectCrop(
            ratio,
            layer.metadata.fullWidth,
            layer.metadata.fullHeight
          );
          return {
            ...layer,
            cropPreset: "custom",
            customAspectRatio: ratio,
            customAspectLabel: label,
            cropParams: { ...layer.cropParams, ...fitted },
          };
        },
        { renderPreview: true, forceRender: false }
      );
    },
    [updateSelectedLayer]
  );

  const updateCropTransform = useCallback(
    <K extends CropTransformKey>(key: K, value: CropParamsData[K]) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        cropParams: { ...layer.cropParams, [key]: value },
      }));
    },
    [updateSelectedLayer]
  );

  const stepRotation90 = useCallback(
    (deltaDeg: -90 | 90) => {
      const selected = getSelectedLayerSync();
      if (!selected) return;
      let nextAngle = selected.cropParams.rotationDeg + deltaDeg;
      if (nextAngle > 180) nextAngle -= 360;
      if (nextAngle < -180) nextAngle += 360;
      updateCropTransform("rotationDeg", Number(nextAngle.toFixed(2)));
    },
    [getSelectedLayerSync, updateCropTransform]
  );

  const resetCropOnly = useCallback(() => {
    setPreviewCroppedState(false);
    previewCroppedRef.current = false;
    updateSelectedLayer((layer) => ({
      ...layer,
      cropParams: cloneCropParams(NEUTRAL_CROP_PARAMS),
      cropPreset: "free",
      customAspectRatio: null,
      customAspectLabel: "",
    }));
  }, [updateSelectedLayer]);

  // Background Cutout Studio (Perceptual CIELAB Backdrop/Color Keying & Brush Refinement)
  const setCutoutTool = useCallback(
    (tool: CutoutCanvasTool) => {
      setCutoutToolState(tool);
      if (tool !== "none" && previewCutoutTrimmedRef.current) {
        setPreviewTrimmedInCutoutState(false);
        previewCutoutTrimmedRef.current = false;
        const selected = getSelectedLayerSync();
        if (selected) {
          dispatchLayerPreview(
            selected,
            selected.id,
            tabRef.current,
            previewCroppedRef.current,
            true,
            false
          );
        }
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  const setCutoutBrushRadius = useCallback((radius: number) => {
    if (!Number.isFinite(radius)) return;
    setCutoutBrushRadiusState(Math.min(0.2, Math.max(0.003, radius)));
  }, []);

  const setCutoutBrushHardness = useCallback((hardness: number) => {
    if (!Number.isFinite(hardness)) return;
    setCutoutBrushHardnessState(Math.min(1, Math.max(0, hardness)));
  }, []);

  const setPreviewTrimmedInCutoutTab = useCallback(
    (enabled: boolean) => {
      setPreviewTrimmedInCutoutState(enabled);
      previewCutoutTrimmedRef.current = enabled;
      if (enabled) {
        setCutoutToolState("none");
      }
      const selected = getSelectedLayerSync();
      if (selected) {
        dispatchLayerPreview(
          selected,
          selected.id,
          tabRef.current,
          previewCroppedRef.current,
          true,
          enabled
        );
      }
    },
    [dispatchLayerPreview, getSelectedLayerSync]
  );

  const activateCutoutSourceMode = useCallback(
    (mode: CutoutParamsData["sourceMode"]) => {
      const selected = getSelectedLayerSync();
      if (!selected) return;

      if (
        (mode === "color-contiguous" || mode === "color-global") &&
        !selected.cutoutParams.hasSeed
      ) {
        setCutoutToolState("eyedropper");
      } else if (
        cutoutTool === "eyedropper" &&
        mode !== "color-contiguous" &&
        mode !== "color-global"
      ) {
        setCutoutToolState("none");
      }

      if (
        mode === "brush" &&
        cutoutTool !== "restore" &&
        cutoutTool !== "erase"
      ) {
        setCutoutToolState("erase");
      }

      updateSelectedLayer((layer) => ({
        ...layer,
        cutoutParams: {
          ...layer.cutoutParams,
          enabled: mode !== "none" || layer.cutoutParams.strokes.length > 0,
          sourceMode: mode,
        },
      }));
    },
    [cutoutTool, getSelectedLayerSync, updateSelectedLayer]
  );

  const pickCutoutSeedColor = useCallback(
    (sourcePoint: NormalizedPoint, hexColor: string) => {
      updateSelectedLayer((layer) => {
        const currentMode = layer.cutoutParams.sourceMode;
        const nextMode =
          currentMode === "color-global" ? "color-global" : "color-contiguous";
        return {
          ...layer,
          cutoutParams: {
            ...layer.cutoutParams,
            enabled: true,
            sourceMode: nextMode,
            seedX: Math.min(1, Math.max(0, sourcePoint.x)),
            seedY: Math.min(1, Math.max(0, sourcePoint.y)),
            seedColorHex: hexColor,
            hasSeed: true,
          },
        };
      });
    },
    [updateSelectedLayer]
  );

  const updateCutoutParam = useCallback(
    <K extends keyof CutoutParamsData>(key: K, value: CutoutParamsData[K]) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        cutoutParams: { ...layer.cutoutParams, [key]: value },
      }));
    },
    [updateSelectedLayer]
  );

  const resetCutoutParam = useCallback(
    (key: keyof CutoutParamsData) => {
      updateSelectedLayer((layer) => ({
        ...layer,
        cutoutParams: {
          ...layer.cutoutParams,
          [key]: NEUTRAL_CUTOUT_PARAMS[key],
        },
      }));
    },
    [updateSelectedLayer]
  );

  const beginCutoutBrushStroke = useCallback(
    (stroke: CutoutBrushStroke) => {
      updateSelectedLayer((layer) => {
        const nextMode =
          layer.cutoutParams.sourceMode === "none"
            ? "brush"
            : layer.cutoutParams.sourceMode;
        return {
          ...layer,
          cutoutParams: {
            ...layer.cutoutParams,
            enabled: true,
            sourceMode: nextMode,
            strokes: [...layer.cutoutParams.strokes, stroke],
          },
        };
      });
    },
    [updateSelectedLayer]
  );

  const updateActiveCutoutBrushStroke = useCallback(
    (stroke: CutoutBrushStroke) => {
      updateSelectedLayer((layer) => {
        const prevStrokes = layer.cutoutParams.strokes;
        if (prevStrokes.length === 0) {
          return {
            ...layer,
            cutoutParams: {
              ...layer.cutoutParams,
              enabled: true,
              strokes: [stroke],
            },
          };
        }
        const nextStrokes = prevStrokes.slice(0, -1);
        nextStrokes.push(stroke);
        return {
          ...layer,
          cutoutParams: {
            ...layer.cutoutParams,
            strokes: nextStrokes,
          },
        };
      });
    },
    [updateSelectedLayer]
  );

  const undoLastCutoutBrushStroke = useCallback(() => {
    updateSelectedLayer((layer) => {
      if (layer.cutoutParams.strokes.length === 0) return layer;
      const nextStrokes = layer.cutoutParams.strokes.slice(0, -1);
      const shouldDisable =
        nextStrokes.length === 0 &&
        (layer.cutoutParams.sourceMode === "none" ||
          (layer.cutoutParams.sourceMode === "brush" &&
            !layer.cutoutParams.invert));
      return {
        ...layer,
        cutoutParams: {
          ...layer.cutoutParams,
          enabled: shouldDisable ? false : layer.cutoutParams.enabled,
          strokes: nextStrokes,
        },
      };
    });
  }, [updateSelectedLayer]);

  const clearCutoutBrushStrokes = useCallback(() => {
    updateSelectedLayer((layer) => {
      if (layer.cutoutParams.strokes.length === 0) return layer;
      const shouldDisable =
        layer.cutoutParams.sourceMode === "none" ||
        (layer.cutoutParams.sourceMode === "brush" &&
          !layer.cutoutParams.invert);
      return {
        ...layer,
        cutoutParams: {
          ...layer.cutoutParams,
          enabled: shouldDisable ? false : layer.cutoutParams.enabled,
          strokes: [],
        },
      };
    });
  }, [updateSelectedLayer]);

  const resetCutoutOnly = useCallback(() => {
    setPreviewTrimmedInCutoutState(false);
    previewCutoutTrimmedRef.current = false;
    setCutoutToolState("none");
    updateSelectedLayer((layer) => ({
      ...layer,
      cutoutBounds: null,
      cutoutParams: cloneCutoutParams(NEUTRAL_CUTOUT_PARAMS),
    }));
  }, [updateSelectedLayer]);

  const resetAllParams = useCallback(() => {
    const doc = documentInfoRef.current;
    setPreviewBlendMode(null);
    setPreviewCroppedState(false);
    previewCroppedRef.current = false;
    setPreviewTrimmedInCutoutState(false);
    previewCutoutTrimmedRef.current = false;
    setCutoutToolState("none");
    updateSelectedLayer((layer) => ({
      ...layer,
      opacity: 1,
      blendMode: DEFAULT_BLEND_MODE,
      params: { ...NEUTRAL_EDIT_PARAMS },
      curvesParams: cloneCurvesParams(NEUTRAL_CURVES_PARAMS),
      textureParams: { ...NEUTRAL_TEXTURE_PARAMS },
      stylizeParams: { ...NEUTRAL_STYLIZE_PARAMS },
      cropParams: cloneCropParams(NEUTRAL_CROP_PARAMS),
      cutoutParams: cloneCutoutParams(NEUTRAL_CUTOUT_PARAMS),
      cutoutBounds: null,
      cropPreset: "free",
      customAspectRatio: null,
      customAspectLabel: "",
      placement: defaultPlacementForLayer(layer, doc),
    }));
  }, [updateSelectedLayer]);

  const selectedLayer =
    layers.find((l) => l.id === selectedLayerId) ?? layers[0] ?? null;

  const isSingleLayerCroppedMode =
    layers.length === 1 &&
    layers[0].visible &&
    isDefaultPlacement(layers[0].placement, DEFAULT_BACKGROUND_PLACEMENT);

  const exportFullResolution = useCallback(
    async (options: ExportOptions) => {
      const client = clientRef.current;
      const doc = documentInfoRef.current;
      if (!client || !doc) return;

      const currentLayers = layersRef.current;
      const visibleLayers = currentLayers.filter((l) => l.visible);
      if (visibleLayers.length === 0) {
        const msg = "Enable at least one visible layer before exporting.";
        setErrorMessage(msg);
        throw new Error(msg);
      }

      const exportedSignature = buildProjectExportSignature(doc, currentLayers);
      setIsExporting(true);
      setErrorMessage(null);
      try {
        const singleCroppedMode =
          currentLayers.length === 1 &&
          currentLayers[0].visible &&
          isDefaultPlacement(
            currentLayers[0].placement,
            DEFAULT_BACKGROUND_PLACEMENT
          );

        if (singleCroppedMode && Math.abs(visibleLayers[0].opacity - 1) < 1e-4) {
          const base = visibleLayers[0];
          const fullFrame = await client.renderFullResolution(
            base.id,
            base.params,
            base.curvesParams,
            base.textureParams,
            base.stylizeParams,
            base.cropParams,
            base.cutoutParams
          );
          await exportFullResFrame(fullFrame, options);
          setLastExportedSignature(exportedSignature);
          return;
        }

        const outDims = singleCroppedMode
          ? resolvePixelCropDimensions(
              buildEffectiveCropWithCutoutTrim(
                visibleLayers[0].cropParams,
                visibleLayers[0].cutoutParams,
                visibleLayers[0].cutoutBounds,
                visibleLayers[0].metadata.fullWidth,
                visibleLayers[0].metadata.fullHeight
              ),
              visibleLayers[0].metadata.fullWidth,
              visibleLayers[0].metadata.fullHeight
            )
          : { width: doc.fullWidth, height: doc.fullHeight };

        const compositeSpecs: CompositeExportLayerSpec[] = visibleLayers.map(
          (layer) => ({
            layerId: layer.id,
            params: layer.params,
            curves: layer.curvesParams,
            texture: layer.textureParams,
            stylize: layer.stylizeParams,
            crop: layer.cropParams,
            cutout: layer.cutoutParams,
            rect: singleCroppedMode
              ? { left: 0, top: 0, width: 1, height: 1 }
              : computeLayerVisibleRect(
                  layer,
                  doc.fullWidth,
                  doc.fullHeight,
                  false
                ),
            opacity: layer.opacity,
            blendMode: layer.blendMode,
          })
        );

        const compositedFrame = await client.renderCompositeFullResolution(
          outDims.width,
          outDims.height,
          compositeSpecs,
          options.format === "image/jpeg"
        );
        await exportFullResFrame(compositedFrame, options);
        setLastExportedSignature(exportedSignature);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Full-resolution export failed."
        );
        throw err;
      } finally {
        setIsExporting(false);
      }
    },
    []
  );

  const params = selectedLayer?.params ?? NEUTRAL_EDIT_PARAMS;
  const curvesParams = selectedLayer?.curvesParams ?? NEUTRAL_CURVES_PARAMS;
  const curvesHistogram = selectedLayer?.curvesHistogram ?? null;
  const preCurveProbe = selectedLayer?.preCurveProbe ?? null;
  const textureParams = selectedLayer?.textureParams ?? NEUTRAL_TEXTURE_PARAMS;
  const stylizeParams = selectedLayer?.stylizeParams ?? NEUTRAL_STYLIZE_PARAMS;
  const cropParams = selectedLayer?.cropParams ?? NEUTRAL_CROP_PARAMS;
  const cutoutParams = selectedLayer?.cutoutParams ?? NEUTRAL_CUTOUT_PARAMS;
  const cutoutBounds = selectedLayer?.cutoutBounds ?? null;
  const cropPreset = selectedLayer?.cropPreset ?? "free";
  const customAspectRatio = selectedLayer?.customAspectRatio ?? null;
  const customAspectLabel = selectedLayer?.customAspectLabel ?? "";

  const hasToneOrColorEdits =
    !isNeutralParams(params) || !isNeutralTextureParams(textureParams);
  const hasCurvesEdits = !isNeutralCurvesParams(curvesParams);
  const hasStylizeEdits = !isNeutralStylizeParams(stylizeParams);
  const hasCropOrTransformEdits = !isNeutralCropParams(cropParams);
  const hasCutoutEdits = !isNeutralCutoutParams(cutoutParams);
  const hasAnyEdits = layers.some(hasLayerEdits);
  const selectedLayerHasResettableState = selectedLayer
    ? hasLayerEdits(selectedLayer) ||
      !isDefaultPlacement(
        selectedLayer.placement,
        defaultPlacementForLayer(selectedLayer, documentInfo)
      )
    : false;
  const hasVisibleLayers = layers.some((l) => l.visible);

  const selectedLayerCroppedDimensions = selectedLayer
    ? resolvePixelCropDimensions(
        buildEffectiveCropWithCutoutTrim(
          selectedLayer.cropParams,
          selectedLayer.cutoutParams,
          selectedLayer.cutoutBounds,
          selectedLayer.metadata.fullWidth,
          selectedLayer.metadata.fullHeight
        ),
        selectedLayer.metadata.fullWidth,
        selectedLayer.metadata.fullHeight
      )
    : null;

  const exportDimensions = documentInfo
    ? isSingleLayerCroppedMode
      ? resolvePixelCropDimensions(
          buildEffectiveCropWithCutoutTrim(
            layers[0].cropParams,
            layers[0].cutoutParams,
            layers[0].cutoutBounds,
            layers[0].metadata.fullWidth,
            layers[0].metadata.fullHeight
          ),
          layers[0].metadata.fullWidth,
          layers[0].metadata.fullHeight
        )
      : { width: documentInfo.fullWidth, height: documentInfo.fullHeight }
    : null;

  const activePresetRatio =
    cropPreset === "custom"
      ? customAspectRatio
      : (CROP_PRESETS.find((p) => p.id === cropPreset)?.ratio ?? null);

  const showInteractiveCropOverlay = Boolean(
    documentInfo &&
      selectedLayer &&
      selectedLayer.visible &&
      activeTab === "crop" &&
      !previewCroppedInCropTab &&
      !isComparingOriginal &&
      selectedLayer.editedPreview.width === selectedLayer.metadata.previewWidth &&
      selectedLayer.editedPreview.height === selectedLayer.metadata.previewHeight
  );

  const showInteractiveCutoutOverlay = Boolean(
    documentInfo &&
      selectedLayer &&
      selectedLayer.visible &&
      activeTab === "cutout" &&
      !previewTrimmedInCutoutTab &&
      !isComparingOriginal &&
      selectedLayer.editedPreview.width === selectedLayer.metadata.previewWidth &&
      selectedLayer.editedPreview.height === selectedLayer.metadata.previewHeight
  );

  const currentProjectSignature = useMemo(
    () => buildProjectExportSignature(documentInfo, layers),
    [documentInfo, layers]
  );
  const hasUnexportedProject = Boolean(
    currentProjectSignature && currentProjectSignature !== lastExportedSignature
  );

  const defaultExportBaseName = documentInfo
    ? `${stripFileExtension(documentInfo.fileName)}-kapri`
    : "kapri-edited";

  const closeDocument = useCallback(async () => {
    sessionEpochRef.current += 1;
    isHydratingSessionRef.current = false;
    hasPendingSaveRef.current = false;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    clientRef.current?.clearAllLayers();
    lastDispatchedCropByLayerRef.current.clear();

    documentInfoRef.current = null;
    layersRef.current = [];
    selectedLayerIdRef.current = null;
    tabRef.current = "adjustments";
    cropToolRef.current = "box";
    previewCroppedRef.current = false;
    previewCutoutTrimmedRef.current = false;

    setDocumentInfo(null);
    resetHistory();
    setLayers([]);
    setSelectedLayerId(null);
    setPreviewBlendMode(null);
    setActiveTabState("adjustments");
    setIsCurvesEyedropperActiveState(false);
    setEyedropperHoverTone(null);
    setCropToolState("box");
    setPreviewCroppedState(false);
    setCutoutToolState("none");
    setPreviewTrimmedInCutoutState(false);
    setLastRenderMs(null);
    setIsComparingOriginal(false);
    setIsSessionSaved(false);
    setLastExportedSignature(null);
    clipboardRef.current = null;
    setHasClipboardLayer(false);
    setErrorMessage(null);

    await clearPersistedSession();
  }, []);

  return {
    activeTab,
    setActiveTab,
    documentInfo,
    layers,
    selectedLayer,
    selectedLayerId,
    previewBlendMode,
    isSingleLayerCroppedMode,
    params,
    curvesParams,
    curvesHistogram,
    preCurveProbe,
    activeCurveChannel,
    setActiveCurveChannel,
    isCurvesEyedropperActive,
    setIsCurvesEyedropperActive,
    eyedropperHoverTone,
    setEyedropperHoverTone,
    textureParams,
    stylizeParams,
    cropParams,
    cutoutParams,
    cutoutBounds,
    cutoutTool,
    setCutoutTool,
    cutoutBrushRadius,
    setCutoutBrushRadius,
    cutoutBrushHardness,
    setCutoutBrushHardness,
    previewTrimmedInCutoutTab,
    setPreviewTrimmedInCutoutTab,
    cropTool,
    cropPreset,
    customAspectLabel,
    activePresetRatio,
    previewCroppedInCropTab,
    setPreviewCroppedInCropTab,
    hasToneOrColorEdits,
    hasCurvesEdits,
    hasStylizeEdits,
    hasCropOrTransformEdits,
    hasCutoutEdits,
    hasEdits: hasAnyEdits,
    hasUnexportedProject,
    selectedLayerHasResettableState,
    hasVisibleLayers,
    hasClipboardLayer,
    selectedLayerCroppedDimensions,
    exportDimensions,
    showInteractiveCropOverlay,
    showInteractiveCutoutOverlay,
    lastRenderMs,
    isLoadingImage,
    isRestoringSession,
    isSessionSaved,
    isAddingLayer,
    isExporting,
    isComparingOriginal,
    errorMessage,
    defaultExportBaseName,
    setIsComparingOriginal,
    dismissError: () => setErrorMessage(null),
    uploadImage,
    addOverlayImage,
    closeDocument,
    undo,
    redo,
    canUndo: historyFlags.canUndo,
    canRedo: historyFlags.canRedo,
    selectLayer,
    toggleLayerVisibility,
    moveLayerUp,
    moveLayerDown,
    removeLayer,
    copyLayer,
    cutLayer,
    pasteLayer,
    duplicateLayer,
    updateLayerPlacement,
    resetLayerPlacement,
    updateLayerOpacity,
    updateLayerBlendMode,
    setLayerBlendModePreview,
    updateParam,
    resetParam,
    updateTextureParam,
    resetTextureParam,
    resetToneAndColorParams,
    updateCurveChannelPoints,
    resetCurveChannel,
    applyCurvePreset,
    resetCurvesParams,
    updateStylizeParam,
    resetStylizeParam,
    resetStylizeParams,
    selectCropTool,
    updateFreeCrop,
    updateCropBox,
    selectCropPreset,
    applyCustomCropRatio,
    updateCropTransform,
    stepRotation90,
    resetCropOnly,
    activateCutoutSourceMode,
    pickCutoutSeedColor,
    updateCutoutParam,
    resetCutoutParam,
    beginCutoutBrushStroke,
    updateActiveCutoutBrushStroke,
    undoLastCutoutBrushStroke,
    clearCutoutBrushStrokes,
    resetCutoutOnly,
    resetAllParams,
    exportFullResolution,
  };
}
