import { useCallback, useEffect, useRef, useState } from "react";
import { EditorClient } from "../engine/EditorClient";
import { createSamplePhotoFile, decodeImageFile } from "../engine/decode";
import { exportFullResFrame, stripFileExtension } from "../engine/export";
import {
  CROP_PRESETS,
  NEUTRAL_CROP_PARAMS,
  computeCenteredAspectCrop,
  isNeutralCropParams,
  resolvePixelCropDimensions,
  type CropParamsData,
  type CropPresetId,
  type CropTransformKey,
} from "../types/crop";
import {
  NEUTRAL_TEXTURE_PARAMS,
  isNeutralTextureParams,
  type TextureParamsData,
} from "../types/texture";
import {
  NEUTRAL_EDIT_PARAMS,
  isNeutralParams,
  type EditParamsData,
  type ExportOptions,
  type ImageMetadata,
  type InspectorTab,
} from "../types/editor";

export interface RenderedPreviewImage {
  imageData: ImageData;
  width: number;
  height: number;
}

/**
 * When the user is actively framing in the Crop tab (`previewCropped === false`),
 * render the full uncropped rotated/translated canvas so the interactive CropOverlay
 * can display the dimmed outer regions cleanly.
 */
function buildEffectivePreviewCrop(
  crop: CropParamsData,
  tab: InspectorTab,
  previewCropped: boolean
): CropParamsData {
  if (tab === "crop" && !previewCropped) {
    return {
      ...crop,
      cropX: 0,
      cropY: 0,
      cropW: 1,
      cropH: 1,
    };
  }
  return crop;
}

function sameEffectiveCrop(a: CropParamsData, b: CropParamsData): boolean {
  const eps = 1e-5;
  return (
    Math.abs(a.cropX - b.cropX) < eps &&
    Math.abs(a.cropY - b.cropY) < eps &&
    Math.abs(a.cropW - b.cropW) < eps &&
    Math.abs(a.cropH - b.cropH) < eps &&
    Math.abs(a.rotationDeg - b.rotationDeg) < eps &&
    Math.abs(a.translateX - b.translateX) < eps &&
    Math.abs(a.translateY - b.translateY) < eps &&
    Math.abs(a.translateZ - b.translateZ) < eps
  );
}

export function usePhotoEditor() {
  const clientRef = useRef<EditorClient | null>(null);

  const [activeTab, setActiveTabState] = useState<InspectorTab>("adjustments");
  const [params, setParams] = useState<EditParamsData>({ ...NEUTRAL_EDIT_PARAMS });
  const [textureParams, setTextureParams] = useState<TextureParamsData>({
    ...NEUTRAL_TEXTURE_PARAMS,
  });
  const [cropParams, setCropParams] = useState<CropParamsData>({ ...NEUTRAL_CROP_PARAMS });
  const [cropPreset, setCropPreset] = useState<CropPresetId>("free");
  const [customAspectRatio, setCustomAspectRatio] = useState<number | null>(null);
  const [customAspectLabel, setCustomAspectLabel] = useState<string>("");
  const [previewCroppedInCropTab, setPreviewCroppedState] = useState(false);

  const [metadata, setMetadata] = useState<ImageMetadata | null>(null);
  const [originalPreview, setOriginalPreview] = useState<RenderedPreviewImage | null>(null);
  const [editedPreview, setEditedPreview] = useState<RenderedPreviewImage | null>(null);
  const [lastRenderMs, setLastRenderMs] = useState<number | null>(null);

  const [isLoadingImage, setIsLoadingImage] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Refs for synchronous access inside stable callbacks
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const textureRef = useRef(textureParams);
  textureRef.current = textureParams;
  const cropRef = useRef(cropParams);
  cropRef.current = cropParams;
  const tabRef = useRef(activeTab);
  tabRef.current = activeTab;
  const previewCroppedRef = useRef(previewCroppedInCropTab);
  previewCroppedRef.current = previewCroppedInCropTab;
  const lastDispatchedCropRef = useRef<CropParamsData>({ ...NEUTRAL_CROP_PARAMS });

  const dispatchPreview = useCallback(
    (
      nextParams: EditParamsData,
      nextTexture: TextureParamsData,
      nextCrop: CropParamsData,
      nextTab: InspectorTab,
      nextPreviewCropped: boolean,
      force = false
    ) => {
      const effectiveCrop = buildEffectivePreviewCrop(
        nextCrop,
        nextTab,
        nextPreviewCropped
      );
      if (
        !force &&
        sameEffectiveCrop(effectiveCrop, lastDispatchedCropRef.current) &&
        nextParams === paramsRef.current &&
        nextTexture === textureRef.current
      ) {
        return;
      }
      lastDispatchedCropRef.current = effectiveCrop;
      clientRef.current?.requestPreview(nextParams, nextTexture, effectiveCrop);
    },
    []
  );

  useEffect(() => {
    const client = new EditorClient({
      onPreviewFrame: (frame) => {
        const pixels = new Uint8ClampedArray(frame.buffer);
        const imageData = new ImageData(pixels, frame.width, frame.height);
        setEditedPreview({
          imageData,
          width: frame.width,
          height: frame.height,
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
      const info = await client.loadImage(
        decoded.rgbaBuffer,
        decoded.width,
        decoded.height,
        1280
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

      setOriginalPreview({
        imageData: origImgData,
        width: info.previewWidth,
        height: info.previewHeight,
      });
      setEditedPreview({
        imageData: editedImgData,
        width: info.previewWidth,
        height: info.previewHeight,
      });
      setMetadata({
        fileName: file.name,
        mimeType: file.type || "image/png",
        fileSize: file.size,
        fullWidth: info.fullWidth,
        fullHeight: info.fullHeight,
        previewWidth: info.previewWidth,
        previewHeight: info.previewHeight,
      });

      const neutralEdit = { ...NEUTRAL_EDIT_PARAMS };
      const neutralTexture = { ...NEUTRAL_TEXTURE_PARAMS };
      const neutralCrop = { ...NEUTRAL_CROP_PARAMS };
      setParams(neutralEdit);
      setTextureParams(neutralTexture);
      setCropParams(neutralCrop);
      setCropPreset("free");
      setCustomAspectRatio(null);
      setCustomAspectLabel("");
      setPreviewCroppedState(false);
      lastDispatchedCropRef.current = neutralCrop;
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

  const setActiveTab = useCallback(
    (nextTab: InspectorTab) => {
      setActiveTabState(nextTab);
      if (metadata) {
        dispatchPreview(
          paramsRef.current,
          textureRef.current,
          cropRef.current,
          nextTab,
          previewCroppedRef.current,
          true
        );
      }
    },
    [dispatchPreview, metadata]
  );

  const setPreviewCroppedInCropTab = useCallback(
    (enabled: boolean) => {
      setPreviewCroppedState(enabled);
      if (metadata) {
        dispatchPreview(
          paramsRef.current,
          textureRef.current,
          cropRef.current,
          tabRef.current,
          enabled,
          true
        );
      }
    },
    [dispatchPreview, metadata]
  );

  // Tone & Color adjustments
  const updateParam = useCallback(
    <K extends keyof EditParamsData>(key: K, value: EditParamsData[K]) => {
      const next = { ...paramsRef.current, [key]: value };
      setParams(next);
      dispatchPreview(
        next,
        textureRef.current,
        cropRef.current,
        tabRef.current,
        previewCroppedRef.current,
        true
      );
    },
    [dispatchPreview]
  );

  const resetParam = useCallback(
    (key: keyof EditParamsData) => {
      const next = { ...paramsRef.current, [key]: NEUTRAL_EDIT_PARAMS[key] };
      setParams(next);
      dispatchPreview(
        next,
        textureRef.current,
        cropRef.current,
        tabRef.current,
        previewCroppedRef.current,
        true
      );
    },
    [dispatchPreview]
  );

  // Texture (Sharpness, Clarity, Vignette)
  const updateTextureParam = useCallback(
    <K extends keyof TextureParamsData>(key: K, value: TextureParamsData[K]) => {
      const next = { ...textureRef.current, [key]: value };
      setTextureParams(next);
      dispatchPreview(
        paramsRef.current,
        next,
        cropRef.current,
        tabRef.current,
        previewCroppedRef.current,
        true
      );
    },
    [dispatchPreview]
  );

  const resetTextureParam = useCallback(
    (key: keyof TextureParamsData) => {
      const next = { ...textureRef.current, [key]: NEUTRAL_TEXTURE_PARAMS[key] };
      setTextureParams(next);
      dispatchPreview(
        paramsRef.current,
        next,
        cropRef.current,
        tabRef.current,
        previewCroppedRef.current,
        true
      );
    },
    [dispatchPreview]
  );

  const resetToneAndColorParams = useCallback(() => {
    const neutral = { ...NEUTRAL_EDIT_PARAMS };
    const neutralTexture = { ...NEUTRAL_TEXTURE_PARAMS };
    setParams(neutral);
    setTextureParams(neutralTexture);
    dispatchPreview(
      neutral,
      neutralTexture,
      cropRef.current,
      tabRef.current,
      previewCroppedRef.current,
      true
    );
  }, [dispatchPreview]);

  // Crop, Central Rotation & Planar/Z Translation
  const updateCropBox = useCallback(
    (box: Pick<CropParamsData, "cropX" | "cropY" | "cropW" | "cropH">) => {
      const next: CropParamsData = {
        ...cropRef.current,
        ...box,
      };
      setCropParams(next);
      // Only re-renders WASM immediately if cropped preview is active; otherwise overlay updates in 0 ms
      dispatchPreview(
        paramsRef.current,
        textureRef.current,
        next,
        tabRef.current,
        previewCroppedRef.current,
        false
      );
    },
    [dispatchPreview]
  );

  const selectCropPreset = useCallback(
    (presetId: CropPresetId) => {
      setCropPreset(presetId);
      if (presetId === "custom") {
        return;
      }
      const preset = CROP_PRESETS.find((p) => p.id === presetId);
      if (!preset || preset.ratio === null || !metadata) {
        return;
      }

      const fitted = computeCenteredAspectCrop(
        preset.ratio,
        metadata.fullWidth,
        metadata.fullHeight
      );
      const next: CropParamsData = {
        ...cropRef.current,
        ...fitted,
      };
      setCropParams(next);
      dispatchPreview(
        paramsRef.current,
        textureRef.current,
        next,
        tabRef.current,
        previewCroppedRef.current,
        false
      );
    },
    [dispatchPreview, metadata]
  );

  const applyCustomCropRatio = useCallback(
    (ratio: number, label: string) => {
      setCropPreset("custom");
      setCustomAspectRatio(ratio);
      setCustomAspectLabel(label);
      if (!metadata) return;

      const fitted = computeCenteredAspectCrop(
        ratio,
        metadata.fullWidth,
        metadata.fullHeight
      );
      const next: CropParamsData = {
        ...cropRef.current,
        ...fitted,
      };
      setCropParams(next);
      dispatchPreview(
        paramsRef.current,
        textureRef.current,
        next,
        tabRef.current,
        previewCroppedRef.current,
        false
      );
    },
    [dispatchPreview, metadata]
  );

  const updateCropTransform = useCallback(
    <K extends CropTransformKey>(
      key: K,
      value: CropParamsData[K]
    ) => {
      const next: CropParamsData = {
        ...cropRef.current,
        [key]: value,
      };
      setCropParams(next);
      dispatchPreview(
        paramsRef.current,
        textureRef.current,
        next,
        tabRef.current,
        previewCroppedRef.current,
        true
      );
    },
    [dispatchPreview]
  );

  const stepRotation90 = useCallback(
    (deltaDeg: -90 | 90) => {
      let nextAngle = cropRef.current.rotationDeg + deltaDeg;
      if (nextAngle > 180) nextAngle -= 360;
      if (nextAngle < -180) nextAngle += 360;
      updateCropTransform("rotationDeg", Number(nextAngle.toFixed(2)));
    },
    [updateCropTransform]
  );

  const resetCropOnly = useCallback(() => {
    const neutralCrop = { ...NEUTRAL_CROP_PARAMS };
    setCropParams(neutralCrop);
    setCropPreset("free");
    setCustomAspectRatio(null);
    setCustomAspectLabel("");
    setPreviewCroppedState(false);
    dispatchPreview(
      paramsRef.current,
      textureRef.current,
      neutralCrop,
      tabRef.current,
      false,
      true
    );
  }, [dispatchPreview]);

  const resetAllParams = useCallback(() => {
    const neutralEdit = { ...NEUTRAL_EDIT_PARAMS };
    const neutralTexture = { ...NEUTRAL_TEXTURE_PARAMS };
    const neutralCrop = { ...NEUTRAL_CROP_PARAMS };
    setParams(neutralEdit);
    setTextureParams(neutralTexture);
    setCropParams(neutralCrop);
    setCropPreset("free");
    setCustomAspectRatio(null);
    setCustomAspectLabel("");
    setPreviewCroppedState(false);
    dispatchPreview(neutralEdit, neutralTexture, neutralCrop, tabRef.current, false, true);
  }, [dispatchPreview]);

  const exportFullResolution = useCallback(
    async (options: ExportOptions) => {
      const client = clientRef.current;
      if (!client || !metadata) return;

      setIsExporting(true);
      setErrorMessage(null);
      try {
        // Export ALWAYS applies the true crop box + rotation + translation + texture at full sensor resolution
        const fullFrame = await client.renderFullResolution(
          params,
          textureParams,
          cropParams
        );
        await exportFullResFrame(fullFrame, options);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "Full-resolution export failed."
        );
        throw err;
      } finally {
        setIsExporting(false);
      }
    },
    [cropParams, metadata, params, textureParams]
  );

  const hasToneOrColorEdits =
    !isNeutralParams(params) || !isNeutralTextureParams(textureParams);
  const hasCropOrTransformEdits = !isNeutralCropParams(cropParams);
  const hasEdits = hasToneOrColorEdits || hasCropOrTransformEdits;

  const croppedFullDimensions = metadata
    ? resolvePixelCropDimensions(cropParams, metadata.fullWidth, metadata.fullHeight)
    : null;

  const activePresetRatio =
    cropPreset === "custom"
      ? customAspectRatio
      : (CROP_PRESETS.find((p) => p.id === cropPreset)?.ratio ?? null);

  const activePreview = isComparingOriginal ? originalPreview : editedPreview;
  const showInteractiveCropOverlay = Boolean(
    metadata &&
      activePreview &&
      activeTab === "crop" &&
      !previewCroppedInCropTab &&
      !isComparingOriginal &&
      activePreview.width === metadata.previewWidth &&
      activePreview.height === metadata.previewHeight
  );

  const defaultExportBaseName = metadata
    ? `${stripFileExtension(metadata.fileName)}-kapri`
    : "kapri-edited";

  return {
    activeTab,
    setActiveTab,
    params,
    textureParams,
    cropParams,
    cropPreset,
    customAspectLabel,
    activePresetRatio,
    previewCroppedInCropTab,
    setPreviewCroppedInCropTab,
    hasToneOrColorEdits,
    hasCropOrTransformEdits,
    hasEdits,
    metadata,
    croppedFullDimensions,
    activePreview,
    showInteractiveCropOverlay,
    lastRenderMs,
    isLoadingImage,
    isExporting,
    isComparingOriginal,
    errorMessage,
    defaultExportBaseName,
    setIsComparingOriginal,
    dismissError: () => setErrorMessage(null),
    uploadImage,
    loadSamplePhoto,
    updateParam,
    resetParam,
    updateTextureParam,
    resetTextureParam,
    resetToneAndColorParams,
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
