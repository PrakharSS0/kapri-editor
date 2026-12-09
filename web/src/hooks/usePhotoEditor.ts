import { useCallback, useEffect, useRef, useState } from "react";
import { EditorClient } from "../engine/EditorClient";
import { createSamplePhotoFile, decodeImageFile } from "../engine/decode";
import {
  exportCompositedLayers,
  exportFullResFrame,
  stripFileExtension,
  type CompositeLayerFrame,
} from "../engine/export";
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
} from "../types/crop";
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
  type EditParamsData,
  type ExportOptions,
  type InspectorTab,
} from "../types/editor";
import {
  DEFAULT_BACKGROUND_PLACEMENT,
  computeInitialOverlayPlacement,
  computeLayerVisibleRect,
  hasLayerEdits,
  isDefaultPlacement,
  type DocumentInfo,
  type LayerPlacement,
  type LayerState,
} from "../types/layers";

/**
 * When the user is actively framing a selected layer in the Crop tab (`previewCropped === false`),
 * render its full uncropped rotated/translated canvas so the interactive CropOverlay
 * can display the dimmed outer regions cleanly.
 */
function buildEffectivePreviewCropForLayer(
  layerId: string,
  crop: CropParamsData,
  selectedId: string | null,
  tab: InspectorTab,
  previewCropped: boolean
): CropParamsData {
  if (layerId === selectedId && tab === "crop" && !previewCropped) {
    return {
      ...crop,
      cropX: 0,
      cropY: 0,
      cropW: 1,
      cropH: 1,
      freeCropTrimBounds: false,
    };
  }
  return crop;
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
    Math.abs(a.translateZ - b.translateZ) >= eps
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

export function usePhotoEditor() {
  const clientRef = useRef<EditorClient | null>(null);
  const nextLayerCounterRef = useRef(1);

  const [activeTab, setActiveTabState] = useState<InspectorTab>("adjustments");
  const [cropTool, setCropToolState] = useState<CropToolMode>("box");
  const [previewCroppedInCropTab, setPreviewCroppedState] = useState(false);

  const [documentInfo, setDocumentInfo] = useState<DocumentInfo | null>(null);
  const [layers, setLayers] = useState<LayerState[]>([]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [lastRenderMs, setLastRenderMs] = useState<number | null>(null);

  const [isLoadingImage, setIsLoadingImage] = useState(false);
  const [isAddingLayer, setIsAddingLayer] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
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
  const previewCroppedRef = useRef(previewCroppedInCropTab);
  previewCroppedRef.current = previewCroppedInCropTab;
  const lastDispatchedCropByLayerRef = useRef<Map<string, CropParamsData>>(new Map());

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
      force = false
    ) => {
      const effectiveCrop = buildEffectivePreviewCropForLayer(
        layer.id,
        layer.cropParams,
        nextSelectedId,
        nextTab,
        nextPreviewCropped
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
        layer.textureParams,
        layer.stylizeParams,
        effectiveCrop
      );
    },
    []
  );

  useEffect(() => {
    const client = new EditorClient({
      onPreviewFrame: (layerId, frame) => {
        const pixels = new Uint8ClampedArray(frame.buffer);
        const imageData = new ImageData(pixels, frame.width, frame.height);
        setLayers((prev) => {
          const idx = prev.findIndex((l) => l.id === layerId);
          if (idx === -1) return prev;
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            editedPreview: {
              imageData,
              width: frame.width,
              height: frame.height,
            },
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
    return () => {
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  const uploadImage = useCallback(async (file: File) => {
    const client = clientRef.current;
    if (!client) return;

    setIsLoadingImage(true);
    setErrorMessage(null);

    try {
      const decoded = await decodeImageFile(file);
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

      const neutralCrop = cloneCropParams(NEUTRAL_CROP_PARAMS);
      const bgLayer: LayerState = {
        id: layerId,
        name: file.name,
        isBackground: true,
        visible: true,
        opacity: 1,
        metadata,
        placement: { ...DEFAULT_BACKGROUND_PLACEMENT },
        params: { ...NEUTRAL_EDIT_PARAMS },
        textureParams: { ...NEUTRAL_TEXTURE_PARAMS },
        stylizeParams: { ...NEUTRAL_STYLIZE_PARAMS },
        cropParams: neutralCrop,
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
      setLayers([bgLayer]);
      setSelectedLayerId(layerId);
      setPreviewCroppedState(false);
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

      try {
        const decoded = await decodeImageFile(file);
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

        const placement = computeInitialOverlayPlacement(
          info.fullWidth,
          info.fullHeight,
          doc.fullWidth,
          doc.fullHeight
        );

        const neutralCrop = cloneCropParams(NEUTRAL_CROP_PARAMS);
        const overlayLayer: LayerState = {
          id: layerId,
          name: file.name,
          isBackground: false,
          visible: true,
          opacity: 1,
          metadata,
          placement,
          params: { ...NEUTRAL_EDIT_PARAMS },
          textureParams: { ...NEUTRAL_TEXTURE_PARAMS },
          stylizeParams: { ...NEUTRAL_STYLIZE_PARAMS },
          cropParams: neutralCrop,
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
        };

        // If the previously selected layer was in uncropped Crop framing mode and has a crop box,
        // re-render it in cropped mode before selecting the newly added overlay.
        const prevSelected = getSelectedLayerSync();
        if (
          prevSelected &&
          tabRef.current === "crop" &&
          !previewCroppedRef.current &&
          hasActiveCropBox(prevSelected.cropParams)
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

  const loadSamplePhoto = useCallback(async () => {
    setIsLoadingImage(true);
    setErrorMessage(null);
    try {
      const sampleFile = await createSamplePhotoFile();
      await uploadImage(sampleFile);
    } catch (err) {
      setIsLoadingImage(false);
      setErrorMessage(
        err instanceof Error ? err.message : "Could not generate sample photo."
      );
    }
  }, [uploadImage]);

  const selectLayer = useCallback(
    (layerId: string) => {
      if (layerId === selectedLayerIdRef.current) return;
      const target = layersRef.current.find((l) => l.id === layerId);
      if (!target) return;

      const prevSelected = getSelectedLayerSync();
      selectedLayerIdRef.current = layerId;
      setSelectedLayerId(layerId);

      if (tabRef.current === "crop" && !previewCroppedRef.current) {
        if (prevSelected && hasActiveCropBox(prevSelected.cropParams)) {
          dispatchLayerPreview(
            prevSelected,
            layerId,
            tabRef.current,
            previewCroppedRef.current,
            true
          );
        }
        if (hasActiveCropBox(target.cropParams)) {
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

      clientRef.current?.removeLayer(layerId);
      lastDispatchedCropByLayerRef.current.delete(layerId);

      const nextLayers = current.filter((l) => l.id !== layerId);
      layersRef.current = nextLayers;
      setLayers(nextLayers);

      if (selectedLayerIdRef.current === layerId && nextLayers.length > 0) {
        const fallback = nextLayers[Math.min(removedIdx, nextLayers.length - 1)];
        selectedLayerIdRef.current = fallback.id;
        setSelectedLayerId(fallback.id);
        if (
          tabRef.current === "crop" &&
          !previewCroppedRef.current &&
          hasActiveCropBox(fallback.cropParams)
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
      if (idx === -1 || prev[idx].isBackground) return prev;
      const next = [...prev];
      next[idx] = { ...next[idx], opacity: clamped };
      layersRef.current = next;
      return next;
    });
  }, []);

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

  const setActiveTab = useCallback(
    (nextTab: InspectorTab) => {
      setActiveTabState(nextTab);
      tabRef.current = nextTab;
      const selected = getSelectedLayerSync();
      if (selected) {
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

  const resetAllParams = useCallback(() => {
    const doc = documentInfoRef.current;
    setPreviewCroppedState(false);
    previewCroppedRef.current = false;
    updateSelectedLayer((layer) => ({
      ...layer,
      opacity: 1,
      params: { ...NEUTRAL_EDIT_PARAMS },
      textureParams: { ...NEUTRAL_TEXTURE_PARAMS },
      stylizeParams: { ...NEUTRAL_STYLIZE_PARAMS },
      cropParams: cloneCropParams(NEUTRAL_CROP_PARAMS),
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

        if (singleCroppedMode) {
          const base = visibleLayers[0];
          const fullFrame = await client.renderFullResolution(
            base.id,
            base.params,
            base.textureParams,
            base.stylizeParams,
            base.cropParams
          );
          await exportFullResFrame(fullFrame, options);
          return;
        }

        const rendered: CompositeLayerFrame[] = [];
        for (const layer of visibleLayers) {
          const frame = await client.renderFullResolution(
            layer.id,
            layer.params,
            layer.textureParams,
            layer.stylizeParams,
            layer.cropParams
          );
          const rect = computeLayerVisibleRect(
            layer,
            doc.fullWidth,
            doc.fullHeight,
            false
          );
          rendered.push({ frame, rect, opacity: layer.opacity });
        }

        await exportCompositedLayers(
          rendered,
          doc.fullWidth,
          doc.fullHeight,
          options
        );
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
  const textureParams = selectedLayer?.textureParams ?? NEUTRAL_TEXTURE_PARAMS;
  const stylizeParams = selectedLayer?.stylizeParams ?? NEUTRAL_STYLIZE_PARAMS;
  const cropParams = selectedLayer?.cropParams ?? NEUTRAL_CROP_PARAMS;
  const cropPreset = selectedLayer?.cropPreset ?? "free";
  const customAspectRatio = selectedLayer?.customAspectRatio ?? null;
  const customAspectLabel = selectedLayer?.customAspectLabel ?? "";

  const hasToneOrColorEdits =
    !isNeutralParams(params) || !isNeutralTextureParams(textureParams);
  const hasStylizeEdits = !isNeutralStylizeParams(stylizeParams);
  const hasCropOrTransformEdits = !isNeutralCropParams(cropParams);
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
        selectedLayer.cropParams,
        selectedLayer.metadata.fullWidth,
        selectedLayer.metadata.fullHeight
      )
    : null;

  const exportDimensions = documentInfo
    ? isSingleLayerCroppedMode
      ? resolvePixelCropDimensions(
          layers[0].cropParams,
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

  const defaultExportBaseName = documentInfo
    ? `${stripFileExtension(documentInfo.fileName)}-kapri`
    : "kapri-edited";

  return {
    activeTab,
    setActiveTab,
    documentInfo,
    layers,
    selectedLayer,
    selectedLayerId,
    isSingleLayerCroppedMode,
    params,
    textureParams,
    stylizeParams,
    cropParams,
    cropTool,
    cropPreset,
    customAspectLabel,
    activePresetRatio,
    previewCroppedInCropTab,
    setPreviewCroppedInCropTab,
    hasToneOrColorEdits,
    hasStylizeEdits,
    hasCropOrTransformEdits,
    hasEdits: hasAnyEdits,
    selectedLayerHasResettableState,
    hasVisibleLayers,
    selectedLayerCroppedDimensions,
    exportDimensions,
    showInteractiveCropOverlay,
    lastRenderMs,
    isLoadingImage,
    isAddingLayer,
    isExporting,
    isComparingOriginal,
    errorMessage,
    defaultExportBaseName,
    setIsComparingOriginal,
    dismissError: () => setErrorMessage(null),
    uploadImage,
    addOverlayImage,
    loadSamplePhoto,
    selectLayer,
    toggleLayerVisibility,
    moveLayerUp,
    moveLayerDown,
    removeLayer,
    updateLayerPlacement,
    resetLayerPlacement,
    updateLayerOpacity,
    updateParam,
    resetParam,
    updateTextureParam,
    resetTextureParam,
    resetToneAndColorParams,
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
    resetAllParams,
    exportFullResolution,
  };
}
