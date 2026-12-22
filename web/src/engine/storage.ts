import type { CropPresetId, CropToolMode } from "../types/crop";
import type { ImageMetadata, InspectorTab } from "../types/editor";
import type { DocumentInfo } from "../types/layers";

const DB_NAME = "kapri-editor-wasm-session-v1";
const DB_VERSION = 1;
const STORE_SESSION = "session";
const STORE_ASSETS = "layer_assets";
const ACTIVE_SESSION_KEY = "active";

export interface PersistedLayerManifestEntry {
  id: string;
  name: string;
  metadata: ImageMetadata;
  cropPreset: CropPresetId;
  customAspectRatio: number | null;
  customAspectLabel: string;
  /** CRC32-verified `"KPRI"` binary state buffer serialized by Rust WebAssembly */
  wasmStateBytes: Uint8Array;
}

export interface PersistedSessionManifest {
  schemaVersion: 1;
  savedAt: number;
  documentInfo: DocumentInfo;
  selectedLayerId: string;
  activeTab: InspectorTab;
  cropTool: CropToolMode;
  previewCroppedInCropTab: boolean;
  nextLayerCounter: number;
  layers: PersistedLayerManifestEntry[];
}

export interface LoadedPersistedSession {
  manifest: PersistedSessionManifest;
  /** Map from `layerId` to owned `"KPIM"` WASM binary image container `ArrayBuffer` */
  layerAssets: Map<string, ArrayBuffer>;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function toOwnedBuffer(value: unknown): ArrayBuffer | null {
  if (value instanceof Uint8Array) {
    return value.slice().buffer;
  }
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }
  return null;
}

function openSessionDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_SESSION)) {
          db.createObjectStore(STORE_SESSION);
        }
        if (!db.objectStoreNames.contains(STORE_ASSETS)) {
          db.createObjectStore(STORE_ASSETS);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function runTx(
  db: IDBDatabase,
  storeNames: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => void
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(storeNames, mode);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
      work(tx);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Atomically clear any previous project's session and assets, then persist the new background
 * layer's WASM-packed `"KPIM"` binary image container.
 */
export async function resetAndSaveBackgroundAsset(
  layerId: string,
  kpimContainerBuffer: ArrayBuffer
): Promise<boolean> {
  const db = await openSessionDb();
  if (!db) return false;
  const payload = new Uint8Array(kpimContainerBuffer);
  return runTx(db, [STORE_SESSION, STORE_ASSETS], "readwrite", (tx) => {
    tx.objectStore(STORE_SESSION).clear();
    const assets = tx.objectStore(STORE_ASSETS);
    assets.clear();
    assets.put(payload, layerId);
  });
}

/**
 * Persist an added overlay layer's WASM-packed `"KPIM"` binary image container.
 */
export async function saveLayerAsset(
  layerId: string,
  kpimContainerBuffer: ArrayBuffer
): Promise<boolean> {
  const db = await openSessionDb();
  if (!db) return false;
  const payload = new Uint8Array(kpimContainerBuffer);
  return runTx(db, [STORE_ASSETS], "readwrite", (tx) => {
    tx.objectStore(STORE_ASSETS).put(payload, layerId);
  });
}

/**
 * Read a single layer's persisted `"KPIM"` WASM binary image container from IndexedDB.
 */
export async function loadLayerAsset(
  layerId: string
): Promise<ArrayBuffer | null> {
  const db = await openSessionDb();
  if (!db) return null;
  return new Promise<ArrayBuffer | null>((resolve) => {
    try {
      const tx = db.transaction([STORE_ASSETS], "readonly");
      const req = tx.objectStore(STORE_ASSETS).get(layerId);
      let result: ArrayBuffer | null = null;
      req.onsuccess = () => {
        result = toOwnedBuffer(req.result);
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Remove a deleted overlay layer's `"KPIM"` binary image container from IndexedDB.
 */
export async function deleteLayerAsset(layerId: string): Promise<boolean> {
  const db = await openSessionDb();
  if (!db) return false;
  return runTx(db, [STORE_ASSETS], "readwrite", (tx) => {
    tx.objectStore(STORE_ASSETS).delete(layerId);
  });
}

/**
 * Persist the lightweight session manifest containing WASM-serialized `"KPRI"` binary state buffers.
 */
export async function saveSessionManifest(
  manifest: PersistedSessionManifest
): Promise<boolean> {
  const db = await openSessionDb();
  if (!db) return false;
  return runTx(db, [STORE_SESSION], "readwrite", (tx) => {
    tx.objectStore(STORE_SESSION).put(manifest, ACTIVE_SESSION_KEY);
  });
}

/**
 * Remove any `"KPIM"` binary image containers whose `layerId` is no longer in `keepLayerIds`
 * (e.g. soft-deleted layers kept in memory for Undo before a browser reload).
 */
export async function pruneLayerAssetsExcept(
  keepLayerIds: readonly string[]
): Promise<boolean> {
  const db = await openSessionDb();
  if (!db) return false;
  const keep = new Set(keepLayerIds);
  return runTx(db, [STORE_ASSETS], "readwrite", (tx) => {
    const store = tx.objectStore(STORE_ASSETS);
    const keysReq = store.getAllKeys();
    keysReq.onsuccess = () => {
      for (const key of keysReq.result) {
        if (typeof key !== "string" || !keep.has(key)) {
          store.delete(key);
        }
      }
    };
  });
}

/**
 * Wipe both the active session manifest and all persisted WASM layer image containers.
 */
export async function clearPersistedSession(): Promise<boolean> {
  const db = await openSessionDb();
  if (!db) return false;
  return runTx(db, [STORE_SESSION, STORE_ASSETS], "readwrite", (tx) => {
    tx.objectStore(STORE_SESSION).clear();
    tx.objectStore(STORE_ASSETS).clear();
  });
}

/**
 * Read the persisted session manifest and all referenced `"KPIM"` WASM image containers
 * inside a single consistent readonly transaction.
 */
export async function loadPersistedSession(): Promise<LoadedPersistedSession | null> {
  const db = await openSessionDb();
  if (!db) return null;

  return new Promise<LoadedPersistedSession | null>((resolve) => {
    try {
      const tx = db.transaction([STORE_SESSION, STORE_ASSETS], "readonly");
      const sessionStore = tx.objectStore(STORE_SESSION);
      const assetStore = tx.objectStore(STORE_ASSETS);

      let result: LoadedPersistedSession | null = null;

      tx.oncomplete = () => resolve(result);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);

      const manifestReq = sessionStore.get(ACTIVE_SESSION_KEY);
      manifestReq.onsuccess = () => {
        const raw = manifestReq.result as PersistedSessionManifest | undefined;
        if (
          !raw ||
          raw.schemaVersion !== 1 ||
          !raw.documentInfo ||
          !Array.isArray(raw.layers) ||
          raw.layers.length === 0
        ) {
          return;
        }

        const layerAssets = new Map<string, ArrayBuffer>();
        let remaining = raw.layers.length;
        let failed = false;

        for (const entry of raw.layers) {
          const stateBuf = toOwnedBuffer(entry.wasmStateBytes);
          if (!stateBuf) {
            failed = true;
            return;
          }
          entry.wasmStateBytes = new Uint8Array(stateBuf);

          const assetReq = assetStore.get(entry.id);
          assetReq.onsuccess = () => {
            if (failed) return;
            const ownedAsset = toOwnedBuffer(assetReq.result);
            if (!ownedAsset) {
              failed = true;
              return;
            }
            layerAssets.set(entry.id, ownedAsset);
            remaining -= 1;
            if (remaining === 0 && !failed) {
              result = {
                manifest: raw,
                layerAssets,
              };
            }
          };
          assetReq.onerror = () => {
            failed = true;
          };
        }
      };
    } catch {
      resolve(null);
    }
  });
}
