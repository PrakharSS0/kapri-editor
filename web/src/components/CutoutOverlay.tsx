import { useEffect, useRef, useState } from "react";
import type { CropParamsData, NormalizedPoint } from "../types/crop";
import {
  hasActiveCutout,
  mapPostAffineToSourcePoint,
  mapSourceBoundsToPostAffine,
  type CutoutBrushStroke,
  type CutoutCanvasTool,
  type CutoutParamsData,
  type CutoutSourceBounds,
} from "../types/cutout";
import type { RenderedPreviewImage } from "../types/layers";

interface CutoutOverlayProps {
  cutoutTool: CutoutCanvasTool;
  brushRadius: number;
  brushHardness: number;
  crop: CropParamsData;
  cutout: CutoutParamsData;
  cutoutBounds: CutoutSourceBounds | null;
  originalPreview: RenderedPreviewImage;
  onChangeBrushRadius: (nextRadius: number) => void;
  onExitTool: () => void;
  onPickSeedColor: (sourcePoint: NormalizedPoint, hexColor: string) => void;
  onBeginBrushStroke: (stroke: CutoutBrushStroke) => void;
  onUpdateBrushStroke: (stroke: CutoutBrushStroke) => void;
}

interface ActiveStrokeState {
  pointerId: number;
  mode: "restore" | "erase";
  radiusNorm: number;
  hardness: number;
  points: NormalizedPoint[];
}

interface HoverCursorState {
  localX: number;
  localY: number;
  hostWidth: number;
  hostHeight: number;
  sampledHex: string | null;
  sampledRgbLabel: string | null;
  insideSource: boolean;
}

function toHexByte(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .padStart(2, "0");
}

function sampleSourceHex(
  preview: RenderedPreviewImage,
  pt: NormalizedPoint
): { hex: string; rgbLabel: string } | null {
  if (preview.width <= 0 || preview.height <= 0) return null;
  const px = Math.min(
    preview.width - 1,
    Math.max(0, Math.round(pt.x * (preview.width - 1)))
  );
  const py = Math.min(
    preview.height - 1,
    Math.max(0, Math.round(pt.y * (preview.height - 1)))
  );
  const idx = (py * preview.width + px) * 4;
  const data = preview.imageData.data;
  const r = data[idx] ?? 0;
  const g = data[idx + 1] ?? 0;
  const b = data[idx + 2] ?? 0;
  return {
    hex: `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`,
    rgbLabel: `RGB(${r}, ${g}, ${b})`,
  };
}

export function CutoutOverlay({
  cutoutTool,
  brushRadius,
  brushHardness,
  crop,
  cutout,
  cutoutBounds,
  originalPreview,
  onChangeBrushRadius,
  onExitTool,
  onPickSeedColor,
  onBeginBrushStroke,
  onUpdateBrushStroke,
}: CutoutOverlayProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const activeStrokeRef = useRef<ActiveStrokeState | null>(null);
  const eyedropperDraggingRef = useRef<number | null>(null);
  const [hoverCursor, setHoverCursor] = useState<HoverCursorState | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if (e.key === "[" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onChangeBrushRadius(
          Math.max(0.003, Number((brushRadius * 0.84).toFixed(4)))
        );
      } else if (e.key === "]" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        onChangeBrushRadius(
          Math.min(0.2, Number((brushRadius * 1.18).toFixed(4)))
        );
      } else if (e.key === "Escape" && cutoutTool !== "none") {
        e.preventDefault();
        onExitTool();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [brushRadius, cutoutTool, onChangeBrushRadius, onExitTool]);

  const resolvePointerSource = (clientX: number, clientY: number) => {
    const el = hostRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const u = (clientX - rect.left) / rect.width;
    const v = (clientY - rect.top) / rect.height;
    const sourcePoint = mapPostAffineToSourcePoint(
      u,
      v,
      crop,
      originalPreview.width,
      originalPreview.height
    );

    return {
      localX: clientX - rect.left,
      localY: clientY - rect.top,
      hostWidth: rect.width,
      hostHeight: rect.height,
      sourcePoint,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || cutoutTool === "none") return;
    const resolved = resolvePointerSource(e.clientX, e.clientY);
    if (!resolved || !resolved.sourcePoint) return;

    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    if (cutoutTool === "eyedropper") {
      eyedropperDraggingRef.current = e.pointerId;
      const sampled = sampleSourceHex(originalPreview, resolved.sourcePoint);
      onPickSeedColor(resolved.sourcePoint, sampled?.hex ?? "#808080");
      return;
    }

    const mode = cutoutTool === "restore" ? "restore" : "erase";
    const initialPoints = [resolved.sourcePoint];
    activeStrokeRef.current = {
      pointerId: e.pointerId,
      mode,
      radiusNorm: brushRadius,
      hardness: brushHardness,
      points: initialPoints,
    };

    onBeginBrushStroke({
      mode,
      radiusNorm: brushRadius,
      hardness: brushHardness,
      points: initialPoints,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const resolved = resolvePointerSource(e.clientX, e.clientY);
    if (resolved) {
      const sampled =
        cutoutTool === "eyedropper" && resolved.sourcePoint
          ? sampleSourceHex(originalPreview, resolved.sourcePoint)
          : null;
      setHoverCursor({
        localX: resolved.localX,
        localY: resolved.localY,
        hostWidth: resolved.hostWidth,
        hostHeight: resolved.hostHeight,
        sampledHex: sampled?.hex ?? null,
        sampledRgbLabel: sampled?.rgbLabel ?? null,
        insideSource: resolved.sourcePoint !== null,
      });
    }

    if (
      eyedropperDraggingRef.current === e.pointerId &&
      cutoutTool === "eyedropper" &&
      resolved?.sourcePoint
    ) {
      const sampled = sampleSourceHex(originalPreview, resolved.sourcePoint);
      onPickSeedColor(resolved.sourcePoint, sampled?.hex ?? "#808080");
      return;
    }

    const stroke = activeStrokeRef.current;
    if (!stroke || stroke.pointerId !== e.pointerId || !resolved?.sourcePoint) {
      return;
    }

    const prevPt = stroke.points[stroke.points.length - 1];
    const minStep = Math.max(0.0012, stroke.radiusNorm * 0.16);
    const dist = Math.hypot(
      resolved.sourcePoint.x - prevPt.x,
      resolved.sourcePoint.y - prevPt.y
    );
    if (dist < minStep) return;

    const nextPoints = [...stroke.points, resolved.sourcePoint];
    stroke.points = nextPoints;
    onUpdateBrushStroke({
      mode: stroke.mode,
      radiusNorm: stroke.radiusNorm,
      hardness: stroke.hardness,
      points: nextPoints,
    });
  };

  const endInteraction = (e: React.PointerEvent<HTMLDivElement>) => {
    if (eyedropperDraggingRef.current === e.pointerId) {
      eyedropperDraggingRef.current = null;
    }
    if (activeStrokeRef.current?.pointerId === e.pointerId) {
      activeStrokeRef.current = null;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const mappedTrimBounds =
    cutout.trimToSubject && hasActiveCutout(cutout) && cutoutBounds
      ? mapSourceBoundsToPostAffine(
          cutoutBounds,
          crop,
          originalPreview.width,
          originalPreview.height
        )
      : null;

  const isBrushTool = cutoutTool === "restore" || cutoutTool === "erase";
  const isInteractive = cutoutTool !== "none";

  const affineZoom = Math.pow(
    2,
    Math.min(1, Math.max(-1, crop.translateZ || 0))
  );
  const brushScreenRadiusPx = hoverCursor
    ? Math.max(
        2.5,
        brushRadius *
          Math.max(hoverCursor.hostWidth, hoverCursor.hostHeight) *
          affineZoom
      )
    : 0;
  const innerHardRadiusPx =
    brushScreenRadiusPx * Math.max(0.15, Math.min(1, brushHardness));

  return (
    <div
      ref={hostRef}
      onPointerDown={isInteractive ? handlePointerDown : undefined}
      onPointerMove={isInteractive ? handlePointerMove : undefined}
      onPointerUp={isInteractive ? endInteraction : undefined}
      onPointerCancel={isInteractive ? endInteraction : undefined}
      onPointerLeave={() => {
        if (!activeStrokeRef.current && eyedropperDraggingRef.current === null) {
          setHoverCursor(null);
        }
      }}
      className={`absolute inset-0 select-none touch-none ${
        !isInteractive
          ? "pointer-events-none"
          : isBrushTool
            ? "cursor-none"
            : "cursor-crosshair"
      }`}
    >
      {mappedTrimBounds && (
        <div
          style={{
            left: `${mappedTrimBounds.x * 100}%`,
            top: `${mappedTrimBounds.y * 100}%`,
            width: `${mappedTrimBounds.w * 100}%`,
            height: `${mappedTrimBounds.h * 100}%`,
          }}
          className="pointer-events-none absolute border border-dashed border-white/85 shadow-[0_0_0_1px_rgba(0,0,0,0.85)]"
        >
          <span className="absolute -top-5 left-0 px-1.5 py-0.5 bg-black/90 border border-ink-600 text-[10px] font-mono text-ink-100 whitespace-nowrap">
            Subject Trim
          </span>
        </div>
      )}

      {isBrushTool && hoverCursor && hoverCursor.insideSource && (
        <div
          style={{
            left: `${hoverCursor.localX}px`,
            top: `${hoverCursor.localY}px`,
            width: `${brushScreenRadiusPx * 2}px`,
            height: `${brushScreenRadiusPx * 2}px`,
          }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.9)] flex items-center justify-center"
        >
          {brushHardness < 0.92 && brushScreenRadiusPx >= 8 && (
            <div
              style={{
                width: `${innerHardRadiusPx * 2}px`,
                height: `${innerHardRadiusPx * 2}px`,
              }}
              className="rounded-full border border-dashed border-white/50"
            />
          )}
          <span className="text-[10px] font-mono font-bold leading-none text-white drop-shadow-[0_1px_1px_rgba(0,0,0,1)]">
            {cutoutTool === "restore" ? "+" : "−"}
          </span>
        </div>
      )}

      {cutoutTool === "eyedropper" &&
        hoverCursor &&
        hoverCursor.insideSource &&
        hoverCursor.sampledHex && (
          <div
            style={{
              left: `${Math.min(
                Math.max(8, hoverCursor.localX + 14),
                Math.max(8, hoverCursor.hostWidth - 150)
              )}px`,
              top: `${Math.max(8, hoverCursor.localY - 34)}px`,
            }}
            className="pointer-events-none absolute z-30 flex items-center gap-1.5 px-2 py-1 retro-window text-[10px] font-mono text-ink-100 whitespace-nowrap"
          >
            <span
              className="w-3 h-3 border border-white/80 shrink-0"
              style={{ backgroundColor: hoverCursor.sampledHex }}
            />
            <span className="uppercase">{hoverCursor.sampledHex}</span>
          </div>
        )}
    </div>
  );
}
