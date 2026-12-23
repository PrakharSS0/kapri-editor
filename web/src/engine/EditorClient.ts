import { cloneCropParams, type CropParamsData } from "../types/crop";
import { cloneCurvesParams, type CurvesParamsData } from "../types/curves";
import {
  cloneCutoutParams,
  type CutoutParamsData,
  type CutoutSourceBounds,
} from "../types/cutout";
import type { StylizeParamsData } from "../types/stylize";
import type { TextureParamsData } from "../types/texture";
import type {
  CompositeExportLayerSpec,
  EditParamsData,
  EncodeLayerStateInput,
  EncodedLayerStateItem,
  FramePayload,
  PreviewCurvesStatsPayload,
  RestoredLayerStatePayload,
  WorkerRequest,
  WorkerResponse,
} from "../types/editor";

export interface LoadedEngineInfo {
  layerId: string;
  fullWidth: number;
  fullHeight: number;
  previewWidth: number;
  previewHeight: number;
  initialFrame: FramePayload;
  curvesStats: PreviewCurvesStatsPayload;
}

export interface UnpackedLayerAssetInfo {
  fileName: string;
  mimeType: string;
  fullWidth: number;
  fullHeight: number;
  encodedBuffer: ArrayBuffer;
}

export interface RestoredEngineLayerInfo {
  layerId: string;
  fullWidth: number;
  fullHeight: number;
  previewWidth: number;
  previewHeight: number;
  originalFrame: FramePayload;
  editedFrame: FramePayload;
  curvesStats: PreviewCurvesStatsPayload;
  decodedState: RestoredLayerStatePayload;
}

interface PendingRpc<T> {
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
}

interface PreviewJob {
  params: EditParamsData;
  curves: CurvesParamsData;
  texture: TextureParamsData;
  stylize: StylizeParamsData;
  crop: CropParamsData;
  cutout: CutoutParamsData;
  suppressSubjectTrim: boolean;
}

/**
 * Main-thread client wrapping the dedicated `kapri-wasm` Web Worker.
 *
 * Implements frame-coalesced preview dispatching (`isPreviewBusy` + `pendingJob`)
 * so 60-120 Hz slider & transform drag events never build up a message queue backlog.
 */
export class EditorClient {
  private worker: Worker;
  private nextRequestId = 1;
  private isPreviewBusy = false;
  private pendingPreviewJobs = new Map<string, PreviewJob>();

  private pendingLoads = new Map<number, PendingRpc<LoadedEngineInfo>>();
  private pendingExports = new Map<number, PendingRpc<FramePayload>>();
  private pendingEncodes = new Map<number, PendingRpc<EncodedLayerStateItem[]>>();
  private pendingPacks = new Map<number, PendingRpc<ArrayBuffer>>();
  private pendingUnpacks = new Map<number, PendingRpc<UnpackedLayerAssetInfo>>();
  private pendingRestores = new Map<number, PendingRpc<RestoredEngineLayerInfo>>();

  private onPreviewFrame: (
    layerId: string,
    frame: FramePayload,
    curvesStats: PreviewCurvesStatsPayload,
    cutoutBounds: CutoutSourceBounds | null
  ) => void;
  private onAsyncError: (message: string) => void;

  constructor(callbacks: {
    onPreviewFrame: (
      layerId: string,
      frame: FramePayload,
      curvesStats: PreviewCurvesStatsPayload,
      cutoutBounds: CutoutSourceBounds | null
    ) => void;
    onError: (message: string) => void;
  }) {
    this.onPreviewFrame = callbacks.onPreviewFrame;
    this.onAsyncError = callbacks.onError;

    this.worker = new Worker(
      new URL("../worker/editor.worker.ts", import.meta.url),
      { type: "module" }
    );

    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      this.handleWorkerResponse(event.data);
    };

    this.worker.onerror = (event: ErrorEvent) => {
      this.isPreviewBusy = false;
      this.onAsyncError(event.message || "Unexpected Web Worker runtime failure.");
    };
  }

  /**
   * Transfer decoded RGBA8 image bytes once into a layer's WASM dual-resolution Linear-RGB buffers.
   */
  public loadLayer(
    layerId: string,
    rgbaBuffer: ArrayBuffer,
    width: number,
    height: number,
    options?: { clearExisting?: boolean; maxPreviewDim?: number }
  ): Promise<LoadedEngineInfo> {
    const requestId = this.nextRequestId++;
    const clearExisting = options?.clearExisting ?? false;
    const maxPreviewDim = options?.maxPreviewDim ?? 1280;

    if (clearExisting) {
      this.pendingPreviewJobs.clear();
      this.isPreviewBusy = false;
    }

    return new Promise<LoadedEngineInfo>((resolve, reject) => {
      this.pendingLoads.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "INIT_LAYER",
        requestId,
        layerId,
        clearExisting,
        rgbaBuffer,
        width,
        height,
        maxPreviewDim,
      };
      this.worker.postMessage(msg, [rgbaBuffer]);
    });
  }

  /**
   * Free WASM buffers associated with an overlay layer that was removed.
   */
  public removeLayer(layerId: string): void {
    this.pendingPreviewJobs.delete(layerId);
    const msg: WorkerRequest = {
      type: "REMOVE_LAYER",
      layerId,
    };
    this.worker.postMessage(msg);
  }

  /**
   * Free all active WASM layer engines when closing the current project.
   */
  public clearAllLayers(): void {
    this.pendingPreviewJobs.clear();
    this.isPreviewBusy = false;
    const msg: WorkerRequest = {
      type: "CLEAR_ALL_LAYERS",
    };
    this.worker.postMessage(msg);
  }

  /**
   * Pack each layer's current non-destructive edit state into a CRC32-verified `"KPRI"` WASM binary buffer.
   */
  public encodeSessionLayers(
    layers: EncodeLayerStateInput[]
  ): Promise<EncodedLayerStateItem[]> {
    const requestId = this.nextRequestId++;
    return new Promise<EncodedLayerStateItem[]>((resolve, reject) => {
      this.pendingEncodes.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "ENCODE_SESSION_LAYERS",
        requestId,
        layers: layers.map((l) => ({
          ...l,
          params: { ...l.params },
          curves: cloneCurvesParams(l.curves),
          texture: { ...l.texture },
          stylize: { ...l.stylize },
          crop: cloneCropParams(l.crop),
          cutout: cloneCutoutParams(l.cutout),
          cutoutBounds: l.cutoutBounds ? { ...l.cutoutBounds } : null,
        })),
      };
      this.worker.postMessage(msg);
    });
  }

  /**
   * Pack a layer's source image bytes and metadata into a CRC32-verified `"KPIM"` WASM binary container.
   */
  public packLayerAsset(
    fileName: string,
    mimeType: string,
    fullWidth: number,
    fullHeight: number,
    encodedBuffer: ArrayBuffer
  ): Promise<ArrayBuffer> {
    const requestId = this.nextRequestId++;
    return new Promise<ArrayBuffer>((resolve, reject) => {
      this.pendingPacks.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "PACK_LAYER_ASSET",
        requestId,
        fileName,
        mimeType,
        fullWidth,
        fullHeight,
        encodedBuffer,
      };
      this.worker.postMessage(msg, [encodedBuffer]);
    });
  }

  /**
   * Verify and unpack a persisted `"KPIM"` WASM binary image container.
   */
  public unpackLayerAsset(
    containerBuffer: ArrayBuffer
  ): Promise<UnpackedLayerAssetInfo> {
    const requestId = this.nextRequestId++;
    return new Promise<UnpackedLayerAssetInfo>((resolve, reject) => {
      this.pendingUnpacks.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "UNPACK_LAYER_ASSET",
        requestId,
        containerBuffer,
      };
      this.worker.postMessage(msg, [containerBuffer]);
    });
  }

  /**
   * Initialize a layer's `PhotoEditorEngine` and render its restored preview directly from
   * a persisted `"KPRI"` WASM binary buffer.
   */
  public restoreLayerFromWasm(
    layerId: string,
    rgbaBuffer: ArrayBuffer,
    width: number,
    height: number,
    stateBuffer: ArrayBuffer,
    options?: {
      clearExisting?: boolean;
      maxPreviewDim?: number;
      suppressCropFraming?: boolean;
    }
  ): Promise<RestoredEngineLayerInfo> {
    const requestId = this.nextRequestId++;
    const clearExisting = options?.clearExisting ?? false;
    const maxPreviewDim = options?.maxPreviewDim ?? 1280;
    const suppressCropFraming = options?.suppressCropFraming ?? false;

    if (clearExisting) {
      this.pendingPreviewJobs.clear();
      this.isPreviewBusy = false;
    }

    return new Promise<RestoredEngineLayerInfo>((resolve, reject) => {
      this.pendingRestores.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "RESTORE_LAYER_FROM_WASM",
        requestId,
        layerId,
        clearExisting,
        rgbaBuffer,
        width,
        height,
        maxPreviewDim,
        stateBuffer,
        suppressCropFraming,
      };
      this.worker.postMessage(msg, [rgbaBuffer, stateBuffer]);
    });
  }

  /**
   * Coalesced per-layer preview request: while the Worker is computing frame N, rapid slider moves
   * overwrite that layer's entry in `pendingPreviewJobs` so frame N+1 renders only the latest state.
   */
  public requestPreview(
    layerId: string,
    params: EditParamsData,
    curves: CurvesParamsData,
    texture: TextureParamsData,
    stylize: StylizeParamsData,
    crop: CropParamsData,
    cutout: CutoutParamsData,
    suppressSubjectTrim = false
  ): void {
    if (this.isPreviewBusy) {
      this.pendingPreviewJobs.set(layerId, {
        params: { ...params },
        curves: cloneCurvesParams(curves),
        texture: { ...texture },
        stylize: { ...stylize },
        crop: cloneCropParams(crop),
        cutout: cloneCutoutParams(cutout),
        suppressSubjectTrim,
      });
      return;
    }

    this.isPreviewBusy = true;
    const msg: WorkerRequest = {
      type: "RENDER_PREVIEW",
      layerId,
      params: { ...params },
      curves: cloneCurvesParams(curves),
      texture: { ...texture },
      stylize: { ...stylize },
      crop: cloneCropParams(crop),
      cutout: cloneCutoutParams(cutout),
      suppressSubjectTrim,
    };
    this.worker.postMessage(msg);
  }

  /**
   * Run the Cutout + Geometric + Linear-RGB + Texture + Curves + Stylize kernel on a layer's full-resolution buffer for export.
   */
  public renderFullResolution(
    layerId: string,
    params: EditParamsData,
    curves: CurvesParamsData,
    texture: TextureParamsData,
    stylize: StylizeParamsData,
    crop: CropParamsData,
    cutout: CutoutParamsData
  ): Promise<FramePayload> {
    const requestId = this.nextRequestId++;
    return new Promise<FramePayload>((resolve, reject) => {
      this.pendingExports.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "RENDER_FULL",
        requestId,
        layerId,
        params: { ...params },
        curves: cloneCurvesParams(curves),
        texture: { ...texture },
        stylize: { ...stylize },
        crop: cloneCropParams(crop),
        cutout: cloneCutoutParams(cutout),
      };
      this.worker.postMessage(msg);
    });
  }

  /**
   * Render and alpha-composite all visible layers at full document resolution inside Rust WebAssembly,
   * applying each layer's placement rectangle, opacity, and Clip Studio Paint blend mode.
   */
  public renderCompositeFullResolution(
    outputWidth: number,
    outputHeight: number,
    layers: CompositeExportLayerSpec[],
    flattenWhite = false
  ): Promise<FramePayload> {
    const requestId = this.nextRequestId++;
    return new Promise<FramePayload>((resolve, reject) => {
      this.pendingExports.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "RENDER_COMPOSITE_FULL",
        requestId,
        outputWidth,
        outputHeight,
        flattenWhite,
        layers: layers.map((l) => ({
          layerId: l.layerId,
          params: { ...l.params },
          curves: cloneCurvesParams(l.curves),
          texture: { ...l.texture },
          stylize: { ...l.stylize },
          crop: cloneCropParams(l.crop),
          cutout: cloneCutoutParams(l.cutout),
          rect: { ...l.rect },
          opacity: l.opacity,
          blendMode: l.blendMode,
        })),
      };
      this.worker.postMessage(msg);
    });
  }

  public dispose(): void {
    const err = new Error("Editor client disposed.");
    for (const rpc of this.pendingLoads.values()) rpc.reject(err);
    for (const rpc of this.pendingExports.values()) rpc.reject(err);
    for (const rpc of this.pendingEncodes.values()) rpc.reject(err);
    for (const rpc of this.pendingPacks.values()) rpc.reject(err);
    for (const rpc of this.pendingUnpacks.values()) rpc.reject(err);
    for (const rpc of this.pendingRestores.values()) rpc.reject(err);
    this.pendingLoads.clear();
    this.pendingExports.clear();
    this.pendingEncodes.clear();
    this.pendingPacks.clear();
    this.pendingUnpacks.clear();
    this.pendingRestores.clear();
    this.worker.terminate();
  }

  private handleWorkerResponse(msg: WorkerResponse): void {
    switch (msg.type) {
      case "IMAGE_READY": {
        const rpc = this.pendingLoads.get(msg.requestId);
        if (rpc) {
          this.pendingLoads.delete(msg.requestId);
          rpc.resolve({
            layerId: msg.layerId,
            fullWidth: msg.fullWidth,
            fullHeight: msg.fullHeight,
            previewWidth: msg.previewWidth,
            previewHeight: msg.previewHeight,
            initialFrame: msg.initialFrame,
            curvesStats: msg.curvesStats,
          });
        }
        return;
      }

      case "PREVIEW_FRAME": {
        this.isPreviewBusy = false;
        this.onPreviewFrame(
          msg.layerId,
          msg.frame,
          msg.curvesStats,
          msg.cutoutBounds
        );

        const nextEntry = this.pendingPreviewJobs.entries().next();
        if (!nextEntry.done) {
          const [nextLayerId, nextJob] = nextEntry.value;
          this.pendingPreviewJobs.delete(nextLayerId);
          this.requestPreview(
            nextLayerId,
            nextJob.params,
            nextJob.curves,
            nextJob.texture,
            nextJob.stylize,
            nextJob.crop,
            nextJob.cutout,
            nextJob.suppressSubjectTrim
          );
        }
        return;
      }

      case "FULL_FRAME":
      case "COMPOSITE_FULL_FRAME": {
        const rpc = this.pendingExports.get(msg.requestId);
        if (rpc) {
          this.pendingExports.delete(msg.requestId);
          rpc.resolve(msg.frame);
        }
        return;
      }

      case "SESSION_LAYERS_ENCODED": {
        const rpc = this.pendingEncodes.get(msg.requestId);
        if (rpc) {
          this.pendingEncodes.delete(msg.requestId);
          rpc.resolve(msg.layers);
        }
        return;
      }

      case "LAYER_ASSET_PACKED": {
        const rpc = this.pendingPacks.get(msg.requestId);
        if (rpc) {
          this.pendingPacks.delete(msg.requestId);
          rpc.resolve(msg.containerBuffer);
        }
        return;
      }

      case "LAYER_ASSET_UNPACKED": {
        const rpc = this.pendingUnpacks.get(msg.requestId);
        if (rpc) {
          this.pendingUnpacks.delete(msg.requestId);
          rpc.resolve({
            fileName: msg.fileName,
            mimeType: msg.mimeType,
            fullWidth: msg.fullWidth,
            fullHeight: msg.fullHeight,
            encodedBuffer: msg.encodedBuffer,
          });
        }
        return;
      }

      case "LAYER_RESTORED": {
        const rpc = this.pendingRestores.get(msg.requestId);
        if (rpc) {
          this.pendingRestores.delete(msg.requestId);
          rpc.resolve({
            layerId: msg.layerId,
            fullWidth: msg.fullWidth,
            fullHeight: msg.fullHeight,
            previewWidth: msg.previewWidth,
            previewHeight: msg.previewHeight,
            originalFrame: msg.originalFrame,
            editedFrame: msg.editedFrame,
            curvesStats: msg.curvesStats,
            decodedState: msg.decodedState,
          });
        }
        return;
      }

      case "WORKER_ERROR": {
        this.isPreviewBusy = false;
        if (msg.requestId !== undefined) {
          const error = new Error(msg.message);
          const maps: Array<Map<number, PendingRpc<never>>> = [
            this.pendingLoads as unknown as Map<number, PendingRpc<never>>,
            this.pendingExports as unknown as Map<number, PendingRpc<never>>,
            this.pendingEncodes as unknown as Map<number, PendingRpc<never>>,
            this.pendingPacks as unknown as Map<number, PendingRpc<never>>,
            this.pendingUnpacks as unknown as Map<number, PendingRpc<never>>,
            this.pendingRestores as unknown as Map<number, PendingRpc<never>>,
          ];
          for (const map of maps) {
            const rpc = map.get(msg.requestId);
            if (rpc) {
              map.delete(msg.requestId);
              rpc.reject(error);
              return;
            }
          }
        }
        this.onAsyncError(msg.message);
        return;
      }
    }
  }
}
