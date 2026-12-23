import type { LayerState } from "../types/layers";

/**
 * Undo / redo model for Kapri Editor.
 *
 * Every edit in Kapri is non-destructive: pixel buffers live inside the WASM worker and are
 * never modified by edits, only re-rendered from small parameter objects. Undo therefore never
 * stores pixels. A history entry is a `DocSnapshot`: an array of per-layer parameter records
 * that *share object references* with the live React state (all state updates are immutable),
 * so recording an entry costs O(layers) pointers and zero deep copies.
 *
 * The history is strictly linear: one `past` stack and one `future` stack, both bounded.
 * Applying an undo/redo never records a new entry.
 */

/** Everything about a layer that an undo step can change (no preview pixels, no derived stats). */
export type LayerEditSnapshot = Omit<
  LayerState,
  | "originalPreview"
  | "editedPreview"
  | "curvesHistogram"
  | "preCurveProbe"
  | "cutoutBounds"
>;

export interface DocSnapshot {
  readonly layers: readonly LayerEditSnapshot[];
  readonly selectedLayerId: string | null;
}

/**
 * Explicit field list: if `LayerState` gains a field, this literal stops compiling until the
 * new field is either snapshotted here or deliberately excluded from `LayerEditSnapshot`.
 */
export function snapshotLayer(l: LayerState): LayerEditSnapshot {
  return {
    id: l.id,
    name: l.name,
    isBackground: l.isBackground,
    visible: l.visible,
    opacity: l.opacity,
    blendMode: l.blendMode,
    metadata: l.metadata,
    placement: l.placement,
    params: l.params,
    curvesParams: l.curvesParams,
    textureParams: l.textureParams,
    stylizeParams: l.stylizeParams,
    cropParams: l.cropParams,
    cutoutParams: l.cutoutParams,
    cropPreset: l.cropPreset,
    customAspectRatio: l.customAspectRatio,
    customAspectLabel: l.customAspectLabel,
  };
}

export function snapshotDoc(
  layers: readonly LayerState[],
  selectedLayerId: string | null
): DocSnapshot {
  return { layers: layers.map(snapshotLayer), selectedLayerId };
}

/** Structural equality for plain JSON-like data, iterative (explicit stack, no recursion). */
function deepEqualPlain(a: unknown, b: unknown): boolean {
  const stack: Array<[unknown, unknown]> = [[a, b]];
  while (stack.length > 0) {
    const pair = stack.pop() as [unknown, unknown];
    const x = pair[0];
    const y = pair[1];
    if (Object.is(x, y)) continue;
    if (
      typeof x !== "object" ||
      typeof y !== "object" ||
      x === null ||
      y === null
    ) {
      return false;
    }
    const xIsArray = Array.isArray(x);
    if (xIsArray !== Array.isArray(y)) return false;
    if (xIsArray) {
      const xa = x as unknown[];
      const ya = y as unknown[];
      if (xa.length !== ya.length) return false;
      for (let i = 0; i < xa.length; i++) stack.push([xa[i], ya[i]]);
    } else {
      const xo = x as Record<string, unknown>;
      const yo = y as Record<string, unknown>;
      const keys = Object.keys(xo);
      if (keys.length !== Object.keys(yo).length) return false;
      for (const k of keys) {
        if (!(k in yo)) return false;
        stack.push([xo[k], yo[k]]);
      }
    }
  }
  return true;
}

const EDIT_KEYS: readonly (keyof LayerEditSnapshot)[] = [
  "id",
  "name",
  "isBackground",
  "visible",
  "opacity",
  "blendMode",
  "metadata",
  "placement",
  "params",
  "curvesParams",
  "textureParams",
  "stylizeParams",
  "cropParams",
  "cutoutParams",
  "cropPreset",
  "customAspectRatio",
  "customAspectLabel",
];

/** Inputs that change what the WASM engine renders for a layer. */
const RENDER_KEYS: readonly (keyof LayerEditSnapshot)[] = [
  "params",
  "curvesParams",
  "textureParams",
  "stylizeParams",
  "cropParams",
  "cutoutParams",
];

function sameKeys(
  a: LayerEditSnapshot,
  b: LayerEditSnapshot,
  keys: readonly (keyof LayerEditSnapshot)[]
): boolean {
  for (const k of keys) {
    // Reference equality is the fast path: preview-frame updates only touch pixel fields.
    if (a[k] !== b[k] && !deepEqualPlain(a[k], b[k])) return false;
  }
  return true;
}

export function sameLayerEdit(a: LayerEditSnapshot, b: LayerEditSnapshot): boolean {
  return sameKeys(a, b, EDIT_KEYS);
}

export function sameRenderInputs(
  a: LayerEditSnapshot,
  b: LayerEditSnapshot
): boolean {
  return sameKeys(a, b, RENDER_KEYS);
}

/** True when both states have the exact same layer IDs in the exact same z-order. */
export function sameLayerOrder(
  snapshot: DocSnapshot,
  layers: readonly LayerState[]
): boolean {
  if (snapshot.layers.length !== layers.length) return false;
  for (let i = 0; i < layers.length; i++) {
    if (snapshot.layers[i].id !== layers[i].id) return false;
  }
  return true;
}

/** True when the live layers carry the same editable state as `snapshot` (order included). */
export function sameLayersAsSnapshot(
  snapshot: DocSnapshot,
  layers: readonly LayerState[]
): boolean {
  if (snapshot.layers.length !== layers.length) return false;
  for (let i = 0; i < layers.length; i++) {
    if (!sameLayerEdit(snapshot.layers[i], layers[i])) return false;
  }
  return true;
}

function cutThroughLayer(stack: DocSnapshot[], layerId: string): void {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].layers.some((l) => l.id === layerId)) {
      stack.splice(0, i + 1);
      return;
    }
  }
}

/** Bounded linear undo/redo stacks. */
export class LinearHistory {
  private past: DocSnapshot[] = [];
  private future: DocSnapshot[] = [];
  private readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Record the state *before* a new edit. Any redo branch is discarded (history stays linear). */
  push(before: DocSnapshot): void {
    this.past.push(before);
    this.future.length = 0;
    if (this.past.length > this.capacity) {
      this.past.splice(0, this.past.length - this.capacity);
    }
  }

  undo(current: DocSnapshot): DocSnapshot | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    return prev;
  }

  redo(current: DocSnapshot): DocSnapshot | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    return next;
  }

  clear(): void {
    this.past.length = 0;
    this.future.length = 0;
  }

  /** Layer ids that some stored step could still bring back. */
  referencedLayerIds(): Set<string> {
    const ids = new Set<string>();
    for (const snap of this.past) for (const l of snap.layers) ids.add(l.id);
    for (const snap of this.future) for (const l of snap.layers) ids.add(l.id);
    return ids;
  }

  /**
   * A layer's engine was released, so every step that still contains it (and everything
   * older / further in the future behind it) can no longer be reached. Drop them.
   */
  pruneThroughLayer(layerId: string): void {
    cutThroughLayer(this.past, layerId);
    cutThroughLayer(this.future, layerId);
  }
}
