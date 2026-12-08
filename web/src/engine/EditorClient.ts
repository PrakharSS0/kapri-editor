import type { CropParamsData } from "../types/crop";
import type { TextureParamsData } from "../types/texture";
import type {
  EditParamsData,
  FramePayload,
  WorkerRequest,
  WorkerResponse,
} from "../types/editor";

export interface LoadedEngineInfo {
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
  private pendingPreviewJob: PreviewJob | null = null;

  private pendingLoads = new Map<number, PendingRpc<LoadedEngineInfo>>();
  private pendingExports = new Map<number, PendingRpc<FramePayload>>();

  private onPreviewFrame: (frame: FramePayload) => void;
  private onAsyncError: (message: string) => void;

  constructor(callbacks: {
    onPreviewFrame: (frame: FramePayload) => void;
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
   * Transfer decoded RGBA8 image bytes once into WASM dual-resolution Linear-RGB buffers.
   */
  public loadImage(
    rgbaBuffer: ArrayBuffer,
    width: number,
    height: number,
    maxPreviewDim = 1280
  ): Promise<LoadedEngineInfo> {
    const requestId = this.nextRequestId++;
    this.pendingPreviewJob = null;
    this.isPreviewBusy = false;

    return new Promise<LoadedEngineInfo>((resolve, reject) => {
      this.pendingLoads.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "INIT_IMAGE",
        requestId,
        rgbaBuffer,
        width,
        height,
        maxPreviewDim,
      };
      this.worker.postMessage(msg, [rgbaBuffer]);
    });
  }

  /**
   * Coalesced preview request: while the Worker is computing frame N, rapid slider moves
   * overwrite `pendingPreviewJob` so frame N+1 renders only the latest state.
   */
  public requestPreview(
    params: EditParamsData,
    texture: TextureParamsData,
    crop: CropParamsData
  ): void {
    if (this.isPreviewBusy) {
      this.pendingPreviewJob = {
        params: { ...params },
        texture: { ...texture },
        crop: { ...crop },
      };
      return;
    }

    this.isPreviewBusy = true;
    const msg: WorkerRequest = {
      type: "RENDER_PREVIEW",
      params: { ...params },
      texture: { ...texture },
      crop: { ...crop },
    };
    this.worker.postMessage(msg);
  }

  /**
   * Run the geometric + Linear-RGB + Texture kernel on the full-resolution buffer for export.
   */
  public renderFullResolution(
    params: EditParamsData,
    texture: TextureParamsData,
    crop: CropParamsData
  ): Promise<FramePayload> {
    const requestId = this.nextRequestId++;
    return new Promise<FramePayload>((resolve, reject) => {
      this.pendingExports.set(requestId, { resolve, reject });
      const msg: WorkerRequest = {
        type: "RENDER_FULL",
        requestId,
        params: { ...params },
        texture: { ...texture },
        crop: { ...crop },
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
        this.onPreviewFrame(msg.frame);

        if (this.pendingPreviewJob !== null) {
          const next = this.pendingPreviewJob;
          this.pendingPreviewJob = null;
          this.requestPreview(next.params, next.texture, next.crop);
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
