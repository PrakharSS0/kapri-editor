import { useRef } from "react";
import {
  resolvePixelCropDimensions,
  type CropParamsData,
} from "../types/crop";

type DragHandle =
  | "move"
  | "nw"
  | "ne"
  | "sw"
  | "se"
  | "n"
  | "s"
  | "e"
  | "w";

interface DragSession {
  handle: DragHandle;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  containerWidth: number;
  containerHeight: number;
  startBox: {
    x: number;
    y: number;
    w: number;
    h: number;
  };
}

interface CropOverlayProps {
  crop: CropParamsData;
  /** Target pixel aspect ratio (width / height), or null for Free crop */
  lockedPixelRatio: number | null;
  fullWidth: number;
  fullHeight: number;
  onChangeCropBox: (
    box: Pick<CropParamsData, "cropX" | "cropY" | "cropW" | "cropH">
  ) => void;
}

const MIN_FRAC = 0.05;

function clamp(val: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, val));
}

export function CropOverlay({
  crop,
  lockedPixelRatio,
  fullWidth,
  fullHeight,
  onChangeCropBox,
}: CropOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);

  // Normalized width/height ratio corresponding to `lockedPixelRatio` in true image pixels
  const normRatio =
    lockedPixelRatio !== null && fullWidth > 0 && fullHeight > 0
      ? lockedPixelRatio * (fullHeight / fullWidth)
      : null;

  const beginDrag = (handle: DragHandle, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();

    const container = overlayRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    container.setPointerCapture(e.pointerId);
    dragRef.current = {
      handle,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      containerWidth: rect.width,
      containerHeight: rect.height,
      startBox: {
        x: crop.cropX,
        y: crop.cropY,
        w: crop.cropW,
        h: crop.cropH,
      },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    const dx = (e.clientX - session.startClientX) / session.containerWidth;
    const dy = (e.clientY - session.startClientY) / session.containerHeight;
    const { x: sx, y: sy, w: sw, h: sh } = session.startBox;
    const right = sx + sw;
    const bottom = sy + sh;

    if (session.handle === "move") {
      const nextX = clamp(sx + dx, 0, 1 - sw);
      const nextY = clamp(sy + dy, 0, 1 - sh);
      onChangeCropBox({ cropX: nextX, cropY: nextY, cropW: sw, cropH: sh });
      return;
    }

    // Free Crop (unconstrained edges & corners)
    if (normRatio === null) {
      let left = sx;
      let top = sy;
      let rEdge = right;
      let bEdge = bottom;

      if (session.handle.includes("w")) {
        left = clamp(sx + dx, 0, rEdge - MIN_FRAC);
      }
      if (session.handle.includes("e")) {
        rEdge = clamp(right + dx, left + MIN_FRAC, 1);
      }
      if (session.handle.includes("n")) {
        top = clamp(sy + dy, 0, bEdge - MIN_FRAC);
      }
      if (session.handle.includes("s")) {
        bEdge = clamp(bottom + dy, top + MIN_FRAC, 1);
      }

      onChangeCropBox({
        cropX: left,
        cropY: top,
        cropW: rEdge - left,
        cropH: bEdge - top,
      });
      return;
    }

    // Aspect-Locked Crop (cropW = cropH * normRatio)
    const minW = Math.max(MIN_FRAC, MIN_FRAC * normRatio);
    const minH = minW / normRatio;

    if (
      session.handle === "se" ||
      session.handle === "sw" ||
      session.handle === "ne" ||
      session.handle === "nw"
    ) {
      const eastAligned = session.handle.includes("e");
      const southAligned = session.handle.includes("s");

      const anchorX = eastAligned ? sx : right;
      const anchorY = southAligned ? sy : bottom;

      const availW = eastAligned ? 1 - anchorX : anchorX;
      const availH = southAligned ? 1 - anchorY : anchorY;
      const maxW = Math.min(availW, availH * normRatio);

      const signedDx = eastAligned ? dx : -dx;
      const signedDy = southAligned ? dy : -dy;
      const proposedW = ((sw + signedDx) + (sh + signedDy) * normRatio) * 0.5;

      const nextW = clamp(proposedW, Math.min(minW, maxW), maxW);
      const nextH = nextW / normRatio;
      const nextX = eastAligned ? anchorX : anchorX - nextW;
      const nextY = southAligned ? anchorY : anchorY - nextH;

      onChangeCropBox({
        cropX: clamp(nextX, 0, 1 - nextW),
        cropY: clamp(nextY, 0, 1 - nextH),
        cropW: nextW,
        cropH: nextH,
      });
      return;
    }

    if (session.handle === "e" || session.handle === "w") {
      const eastAligned = session.handle === "e";
      const anchorX = eastAligned ? sx : right;
      const centerY = sy + sh * 0.5;

      const availW = eastAligned ? 1 - anchorX : anchorX;
      const availH = 2 * Math.min(centerY, 1 - centerY);
      const maxW = Math.min(availW, availH * normRatio);

      const proposedW = sw + (eastAligned ? dx : -dx);
      const nextW = clamp(proposedW, Math.min(minW, maxW), maxW);
      const nextH = nextW / normRatio;
      const nextX = eastAligned ? anchorX : anchorX - nextW;
      const nextY = centerY - nextH * 0.5;

      onChangeCropBox({
        cropX: clamp(nextX, 0, 1 - nextW),
        cropY: clamp(nextY, 0, 1 - nextH),
        cropW: nextW,
        cropH: nextH,
      });
      return;
    }

    // North or South edge handle (horizontally centered)
    const southAligned = session.handle === "s";
    const anchorY = southAligned ? sy : bottom;
    const centerX = sx + sw * 0.5;

    const availH = southAligned ? 1 - anchorY : anchorY;
    const availW = 2 * Math.min(centerX, 1 - centerX);
    const maxH = Math.min(availH, availW / normRatio);

    const proposedH = sh + (southAligned ? dy : -dy);
    const nextH = clamp(proposedH, Math.min(minH, maxH), maxH);
    const nextW = nextH * normRatio;
    const nextX = centerX - nextW * 0.5;
    const nextY = southAligned ? anchorY : anchorY - nextH;

    onChangeCropBox({
      cropX: clamp(nextX, 0, 1 - nextW),
      cropY: clamp(nextY, 0, 1 - nextH),
      cropW: nextW,
      cropH: nextH,
    });
  };

  const endDrag = (e: React.PointerEvent) => {
    const session = dragRef.current;
    if (session && session.pointerId === e.pointerId) {
      dragRef.current = null;
      if (overlayRef.current?.hasPointerCapture(e.pointerId)) {
        overlayRef.current.releasePointerCapture(e.pointerId);
      }
    }
  };

  const pixelDims = resolvePixelCropDimensions(crop, fullWidth, fullHeight);
  const leftPct = crop.cropX * 100;
  const topPct = crop.cropY * 100;
  const widthPct = crop.cropW * 100;
  const heightPct = crop.cropH * 100;
  const bottomStartPct = (crop.cropY + crop.cropH) * 100;
  const rightStartPct = (crop.cropX + crop.cropW) * 100;

  return (
    <div
      ref={overlayRef}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className="absolute inset-0 z-10 select-none touch-none"
    >
      {/* 4 Darkened Matte Masks Outside Active Crop Box */}
      <div
        className="absolute left-0 right-0 top-0 bg-ink-950/70 pointer-events-none"
        style={{ height: `${topPct}%` }}
      />
      <div
        className="absolute left-0 right-0 bottom-0 bg-ink-950/70 pointer-events-none"
        style={{ top: `${bottomStartPct}%` }}
      />
      <div
        className="absolute left-0 bg-ink-950/70 pointer-events-none"
        style={{
          top: `${topPct}%`,
          height: `${heightPct}%`,
          width: `${leftPct}%`,
        }}
      />
      <div
        className="absolute right-0 bg-ink-950/70 pointer-events-none"
        style={{
          top: `${topPct}%`,
          height: `${heightPct}%`,
          left: `${rightStartPct}%`,
        }}
      />

      {/* Central Rotation Pivot Crosshair on Source Plane */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-4 h-4 opacity-55"
        title="Central rotation pivot"
      >
        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-accent-400/80 -translate-x-1/2" />
        <div className="absolute top-1/2 left-0 right-0 h-px bg-accent-400/80 -translate-y-1/2" />
      </div>

      {/* Interactive Crop Window */}
      <div
        onPointerDown={(e) => beginDrag("move", e)}
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
        className="absolute ring-1 ring-accent-400/90 shadow-[0_0_0_1px_rgba(0,0,0,0.6)] cursor-move"
      >
        {/* Rule-of-Thirds Grid */}
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
          <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
          <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
          <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
        </div>

        {/* Live Cropped Pixel Dimensions Badge */}
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-ink-950/85 border border-ink-700/80 text-[10px] font-mono text-accent-300 whitespace-nowrap shadow">
          {pixelDims.width} × {pixelDims.height} px
        </div>

        {/* 4 Corner Handles */}
        <div
          onPointerDown={(e) => beginDrag("nw", e)}
          className="absolute -left-1.5 -top-1.5 w-3.5 h-3.5 border-t-2 border-l-2 border-accent-400 bg-ink-950/40 cursor-nwse-resize"
        />
        <div
          onPointerDown={(e) => beginDrag("ne", e)}
          className="absolute -right-1.5 -top-1.5 w-3.5 h-3.5 border-t-2 border-r-2 border-accent-400 bg-ink-950/40 cursor-nesw-resize"
        />
        <div
          onPointerDown={(e) => beginDrag("sw", e)}
          className="absolute -left-1.5 -bottom-1.5 w-3.5 h-3.5 border-b-2 border-l-2 border-accent-400 bg-ink-950/40 cursor-nesw-resize"
        />
        <div
          onPointerDown={(e) => beginDrag("se", e)}
          className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 border-b-2 border-r-2 border-accent-400 bg-ink-950/40 cursor-nwse-resize"
        />

        {/* 4 Edge Handles */}
        <div
          onPointerDown={(e) => beginDrag("n", e)}
          className="absolute left-1/2 -top-1.5 -translate-x-1/2 w-6 h-2.5 flex items-center justify-center cursor-ns-resize"
        >
          <span className="w-5 h-1 rounded-full bg-accent-400" />
        </div>
        <div
          onPointerDown={(e) => beginDrag("s", e)}
          className="absolute left-1/2 -bottom-1.5 -translate-x-1/2 w-6 h-2.5 flex items-center justify-center cursor-ns-resize"
        >
          <span className="w-5 h-1 rounded-full bg-accent-400" />
        </div>
        <div
          onPointerDown={(e) => beginDrag("w", e)}
          className="absolute -left-1.5 top-1/2 -translate-y-1/2 w-2.5 h-6 flex items-center justify-center cursor-ew-resize"
        >
          <span className="w-1 h-5 rounded-full bg-accent-400" />
        </div>
        <div
          onPointerDown={(e) => beginDrag("e", e)}
          className="absolute -right-1.5 top-1/2 -translate-y-1/2 w-2.5 h-6 flex items-center justify-center cursor-ew-resize"
        >
          <span className="w-1 h-5 rounded-full bg-accent-400" />
        </div>
      </div>
    </div>
  );
}
