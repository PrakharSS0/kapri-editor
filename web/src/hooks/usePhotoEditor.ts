import { useCallback, useEffect, useRef, useState } from "react";
import { EditorClient } from "../engine/EditorClient";
import { createSamplePhotoFile, decodeImageFile } from "../engine/decode";
import { exportFullResFrame, stripFileExtension } from "../engine/export";
import {
  NEUTRAL_EDIT_PARAMS,
  isNeutralParams,
  type EditParamsData,
  type ExportOptions,
  type ImageMetadata,
} from "../types/editor";

export interface RenderedPreviewImage {
  imageData: ImageData;
  width: number;
  height: number;
}

export function usePhotoEditor() {
  const clientRef = useRef<EditorClient | null>(null);

  const [params, setParams] = useState<EditParamsData>({ ...NEUTRAL_EDIT_PARAMS });
  const [metadata, setMetadata] = useState<ImageMetadata | null>(null);
  const [originalPreview, setOriginalPreview] = useState<RenderedPreviewImage | null>(null);
  const [editedPreview, setEditedPreview] = useState<RenderedPreviewImage | null>(null);
  const [lastRenderMs, setLastRenderMs] = useState<number | null>(null);

  const [isLoadingImage, setIsLoadingImage] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isComparingOriginal, setIsComparingOriginal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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

      // Retain an immutable copy of the unedited preview for 0 ms Before/After comparison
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
      setParams({ ...NEUTRAL_EDIT_PARAMS });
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

  const updateParam = useCallback(
    <K extends keyof EditParamsData>(key: K, value: EditParamsData[K]) => {
      setParams((prev) => {
        const next = { ...prev, [key]: value };
        clientRef.current?.requestPreview(next);
        return next;
      });
    },
    []
  );

  const resetParam = useCallback((key: keyof EditParamsData) => {
    setParams((prev) => {
      const next = { ...prev, [key]: NEUTRAL_EDIT_PARAMS[key] };
      clientRef.current?.requestPreview(next);
      return next;
    });
  }, []);

  const resetAllParams = useCallback(() => {
    const neutral = { ...NEUTRAL_EDIT_PARAMS };
    setParams(neutral);
    clientRef.current?.requestPreview(neutral);
  }, []);

  const exportFullResolution = useCallback(
    async (options: ExportOptions) => {
      const client = clientRef.current;
      if (!client || !metadata) return;

      setIsExporting(true);
      setErrorMessage(null);
      try {
        const fullFrame = await client.renderFullResolution(params);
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
    [metadata, params]
  );

  const defaultExportBaseName = metadata
    ? `${stripFileExtension(metadata.fileName)}-kapri`
    : "kapri-edited";

  return {
    params,
    hasEdits: !isNeutralParams(params),
    metadata,
    activePreview: isComparingOriginal ? originalPreview : editedPreview,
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
    resetAllParams,
    exportFullResolution,
  };
}
