import { cloneCropParams, type CropParamsData } from "../types/crop";
import type { StylizeParamsData } from "../types/stylize";
import type { TextureParamsData } from "../types/texture";
import type {
  EditParamsData,
  FramePayload,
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
}

interface PendingRpc<T> {
  resolve: (value: T) => void;
  reject: (reason: Error) => void;
}

interface PreviewJob {
  params: EditParamsData;
  texture: TextureParamsData;
  stylize: StylizeParamsData;
  crop: CropParamsData;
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

  private onPreviewFrame: (layerId: string, frame: FramePayload) => void;
  private onAsyncError: (message: string) => void;

  constructor(callbacks: {
    onPreviewFrame: (layerId: string, frame: FramePayload) => void;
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
   * Coalesced per-layer preview request: while the Worker is computing frame N, rapid slider moves
   * overwrite that layer's entry in `pendingPreviewJobs` so frame N+1 renders only the latest state.
   */
  public requestPreview(
    layerId: string,
    params: EditParamsData,
    texture: TextureParamsData,
    stylize: StylizeParamsData,
    crop: CropParamsData
  ): void {
    if (this.isPreviewBusy) {
      this.pendingPreviewJobs.set(layerId, {
        params: { ...params },
        texture: { ...texture },
        stylize: { ...stylize },
        crop: cloneCropParams(crop),
      });
      return;
    }

    this.isPreviewBusy = true;
    const msg: WorkerRequest = {
      type: "RENDER_PREVIEW",
      layerId,
      params: { ...params },
      texture: { ...texture },
      stylize: { ...stylize },
      crop: cloneCropParams(crop),
    };
    this.worker.postMessage(msg);
  }

  /**
   * Run the geometric + Linear-RGB + Texture + Stylize kernel on a layer's full-resolution buffer for export.
   */
  public renderFullResolution(
    layerId: string,
    params: EditParamsData,
    texture: TextureParamsData,
    stylize: StylizeParamsData,
    crop: CropParamsData
  ): Promise<FramePayload> {
    const requestId = this.nextRequestId++;
    return new Promise<FramePayload>((resolve, reject) => {
      this.pendingExports.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "RENDER_FULL",
        requestId,
        layerId,
        params: { ...params },
        texture: { ...texture },
        stylize: { ...stylize },
        crop: cloneCropParams(crop),
      };
      this.worker.postMessage(msg);
    });
  }

  public dispose(): void {
    for (const rpc of this.pendingLoads.values()) {
      rpc.reject(new Error("Editor client disposed."));
    }
    for (const rpc of this.pendingExports.values()) {
      rpc.reject(new Error("Editor client disposed."));
    }
    this.pendingLoads.clear();
    this.pendingExports.clear();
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
          });
        }
        return;
      }

      case "PREVIEW_FRAME": {
        this.isPreviewBusy = false;
        this.onPreviewFrame(msg.layerId, msg.frame);

        const nextEntry = this.pendingPreviewJobs.entries().next();
        if (!nextEntry.done) {
          const [nextLayerId, nextJob] = nextEntry.value;
          this.pendingPreviewJobs.delete(nextLayerId);
          this.requestPreview(
            nextLayerId,
            nextJob.params,
            nextJob.texture,
            nextJob.stylize,
            nextJob.crop
          );
        }
        return;
      }

      case "FULL_FRAME": {
        const rpc = this.pendingExports.get(msg.requestId);
        if (rpc) {
          this.pendingExports.delete(msg.requestId);
          rpc.resolve(msg.frame);
        }
        return;
      }

      case "WORKER_ERROR": {
        this.isPreviewBusy = false;
        if (msg.requestId !== undefined) {
          const loadRpc = this.pendingLoads.get(msg.requestId);
          if (loadRpc) {
            this.pendingLoads.delete(msg.requestId);
            loadRpc.reject(new Error(msg.message));
            return;
          }
          const exportRpc = this.pendingExports.get(msg.requestId);
          if (exportRpc) {
            this.pendingExports.delete(msg.requestId);
            exportRpc.reject(new Error(msg.message));
            return;
          }
        }
        this.onAsyncError(msg.message);
        return;
      }
    }
  }
}
