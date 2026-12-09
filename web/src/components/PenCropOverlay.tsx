import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw, X } from "lucide-react";
import {
  resolveEffectiveCropBox,
  resolvePixelCropDimensions,
  type CropParamsData,
  type NormalizedPoint,
} from "../types/crop";

const CLOSE_TARGET_RADIUS_PX = 14;
const EDGE_INSERT_RADIUS_PX = 9;
const DRAG_THRESHOLD_PX = 3;

type PenDragSession =
  | {
      kind: "vertex";
      pointerId: number;
      vertexIndex: number;
      isFirstUnclosedVertex: boolean;
      startClientX: number;
      startClientY: number;
      containerLeft: number;
      containerTop: number;
      containerWidth: number;
      containerHeight: number;
      hasMoved: boolean;
    }
  | {
      kind: "translate-polygon";
      pointerId: number;
      startClientX: number;
      startClientY: number;
      containerWidth: number;
      containerHeight: number;
      startPoints: NormalizedPoint[];
      minDx: number;
      maxDx: number;
      minDy: number;
      maxDy: number;
    };

interface PenCropOverlayProps {
  crop: CropParamsData;
  fullWidth: number;
  fullHeight: number;
  onChangeFreeCrop: (
    patch: Partial<
      Pick<
        CropParamsData,
        | "freeCropPoints"
        | "freeCropClosed"
        | "freeCropMode"
        | "freeCropTrimBounds"
      >
    >
  ) => void;
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, val));
}

function isPointInPolygon(
  pt: NormalizedPoint,
  polygon: readonly NormalizedPoint[]
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function findClosestPolygonEdge(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  points: readonly NormalizedPoint[]
): { insertIndex: number; projected: NormalizedPoint; distPx: number } | null {
  if (points.length < 3 || rect.width <= 0 || rect.height <= 0) return null;

  const px = clientX - rect.left;
  const py = clientY - rect.top;

  let best: {
    insertIndex: number;
    projected: NormalizedPoint;
    distPx: number;
  } | null = null;

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const ax = a.x * rect.width;
    const ay = a.y * rect.height;
    const bx = b.x * rect.width;
    const by = b.y * rect.height;

    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    const t =
      lenSq > 1e-6
        ? clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0.05, 0.95)
        : 0.5;

    const projX = ax + t * abx;
    const projY = ay + t * aby;
    const distPx = Math.hypot(px - projX, py - projY);

    if (!best || distPx < best.distPx) {
      best = {
        insertIndex: i + 1,
        projected: {
          x: clamp(projX / rect.width, 0, 1),
          y: clamp(projY / rect.height, 0, 1),
        },
        distPx,
      };
    }
  }

  return best;
}

export function PenCropOverlay({
  crop,
  fullWidth,
  fullHeight,
  onChangeFreeCrop,
}: PenCropOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<PenDragSession | null>(null);
  const cropRef = useRef(crop);
  cropRef.current = crop;
  const onChangeRef = useRef(onChangeFreeCrop);
  onChangeRef.current = onChangeFreeCrop;

  const [hoverPoint, setHoverPoint] = useState<NormalizedPoint | null>(null);
  const [isHoveringClose, setIsHoveringClose] = useState(false);
  const [isDraggingShape, setIsDraggingShape] = useState(false);

  const points = crop.freeCropPoints;
  const isClosed = crop.freeCropClosed && points.length >= 3;

  // Keyboard shortcuts while Pen Tool overlay is active:
  // Enter = close shape (>= 3 pts), Backspace = undo last unclosed point, Escape = clear draft points
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }

      const liveCrop = cropRef.current;
      const pts = liveCrop.freeCropPoints;
      const closed = liveCrop.freeCropClosed && pts.length >= 3;

      if (!closed) {
        if (e.key === "Enter" && pts.length >= 3) {
          e.preventDefault();
          onChangeRef.current({ freeCropClosed: true });
        } else if (
          (e.key === "Backspace" || e.key === "Delete") &&
          pts.length > 0
        ) {
          e.preventDefault();
          onChangeRef.current({
            freeCropPoints: pts.slice(0, -1),
            freeCropClosed: false,
          });
        } else if (e.key === "Escape" && pts.length > 0) {
          e.preventDefault();
          onChangeRef.current({
            freeCropPoints: [],
            freeCropClosed: false,
          });
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const container = overlayRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.preventDefault();
    e.stopPropagation();

    const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);

    // 1. Drawing mode: add points or close polygon
    if (!isClosed) {
      if (e.detail >= 2 && points.length >= 3) {
        onChangeFreeCrop({ freeCropClosed: true });
        setIsHoveringClose(false);
        return;
      }

      if (points.length >= 3) {
        const first = points[0];
        const distToFirstPx = Math.hypot(
          e.clientX - (rect.left + first.x * rect.width),
          e.clientY - (rect.top + first.y * rect.height)
        );
        if (distToFirstPx <= CLOSE_TARGET_RADIUS_PX) {
          onChangeFreeCrop({ freeCropClosed: true });
          setIsHoveringClose(false);
          return;
        }
      }

      const nextPoints = [...points, { x: nx, y: ny }];
      onChangeFreeCrop({
        freeCropPoints: nextPoints,
        freeCropClosed: false,
      });
      return;
    }

    // 2. Closed polygon mode: check if clicking near an edge to insert & drag a new point
    const closestEdge = findClosestPolygonEdge(
      e.clientX,
      e.clientY,
      rect,
      points
    );
    if (closestEdge && closestEdge.distPx <= EDGE_INSERT_RADIUS_PX) {
      const nextPoints = [
        ...points.slice(0, closestEdge.insertIndex),
        closestEdge.projected,
        ...points.slice(closestEdge.insertIndex),
      ];
      onChangeFreeCrop({ freeCropPoints: nextPoints });

      container.setPointerCapture(e.pointerId);
      dragRef.current = {
        kind: "vertex",
        pointerId: e.pointerId,
        vertexIndex: closestEdge.insertIndex,
        isFirstUnclosedVertex: false,
        startClientX: e.clientX,
        startClientY: e.clientY,
        containerLeft: rect.left,
        containerTop: rect.top,
        containerWidth: rect.width,
        containerHeight: rect.height,
        hasMoved: true,
      };
      return;
    }

    // 3. Closed polygon mode: drag inside shape to translate the entire polygon
    if (isPointInPolygon({ x: nx, y: ny }, points)) {
      let minX = 1;
      let maxX = 0;
      let minY = 1;
      let maxY = 0;
      for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }

      container.setPointerCapture(e.pointerId);
      setIsDraggingShape(true);
      dragRef.current = {
        kind: "translate-polygon",
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        containerWidth: rect.width,
        containerHeight: rect.height,
        startPoints: points.map((p) => ({ x: p.x, y: p.y })),
        minDx: -minX,
        maxDx: 1 - maxX,
        minDy: -minY,
        maxDy: 1 - maxY,
      };
    }
  };

  const handleVertexPointerDown = (
    index: number,
    e: React.PointerEvent<HTMLButtonElement>
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    // Alt + Click deletes vertex if closed shape has > 3 vertices
    if (e.altKey && isClosed && points.length > 3) {
      const next = points.filter((_, idx) => idx !== index);
      onChangeFreeCrop({ freeCropPoints: next });
      return;
    }

    const container = overlayRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    container.setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: "vertex",
      pointerId: e.pointerId,
      vertexIndex: index,
      isFirstUnclosedVertex: !isClosed && index === 0 && points.length >= 3,
      startClientX: e.clientX,
      startClientY: e.clientY,
      containerLeft: rect.left,
      containerTop: rect.top,
      containerWidth: rect.width,
      containerHeight: rect.height,
      hasMoved: false,
    };
  };

  const handleVertexContextMenu = (
    index: number,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (isClosed && points.length > 3) {
      const next = points.filter((_, idx) => idx !== index);
      onChangeFreeCrop({ freeCropPoints: next });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (session && session.pointerId === e.pointerId) {
      if (session.kind === "vertex") {
        if (!session.hasMoved) {
          const dist = Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY
          );
          if (dist < DRAG_THRESHOLD_PX) return;
          session.hasMoved = true;
        }

        const nx = clamp(
          (e.clientX - session.containerLeft) / session.containerWidth,
          0,
          1
        );
        const ny = clamp(
          (e.clientY - session.containerTop) / session.containerHeight,
          0,
          1
        );

        const next = points.map((pt, idx) =>
          idx === session.vertexIndex ? { x: nx, y: ny } : pt
        );
        onChangeFreeCrop({ freeCropPoints: next });
        return;
      }

      const rawDx = (e.clientX - session.startClientX) / session.containerWidth;
      const rawDy = (e.clientY - session.startClientY) / session.containerHeight;
      const clampedDx = clamp(rawDx, session.minDx, session.maxDx);
      const clampedDy = clamp(rawDy, session.minDy, session.maxDy);

      const movedPoints = session.startPoints.map((pt) => ({
        x: clamp(pt.x + clampedDx, 0, 1),
        y: clamp(pt.y + clampedDy, 0, 1),
      }));
      onChangeFreeCrop({ freeCropPoints: movedPoints });
      return;
    }

    // Update live rubber-band cursor preview while drawing an open path
    if (!isClosed) {
      const container = overlayRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      const ny = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      setHoverPoint({ x: nx, y: ny });

      if (points.length >= 3) {
        const first = points[0];
        const distPx = Math.hypot(
          e.clientX - (rect.left + first.x * rect.width),
          e.clientY - (rect.top + first.y * rect.height)
        );
        setIsHoveringClose(distPx <= CLOSE_TARGET_RADIUS_PX);
      } else if (isHoveringClose) {
        setIsHoveringClose(false);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    dragRef.current = null;
    setIsDraggingShape(false);
    if (overlayRef.current?.hasPointerCapture(e.pointerId)) {
      overlayRef.current.releasePointerCapture(e.pointerId);
    }

    // Clicking the first anchor without dragging closes the polygon
    if (
      session.kind === "vertex" &&
      session.isFirstUnclosedVertex &&
      !session.hasMoved
    ) {
      onChangeFreeCrop({ freeCropClosed: true });
      setIsHoveringClose(false);
    }
  };

  const handlePointerLeave = () => {
    if (!dragRef.current) {
      setHoverPoint(null);
      setIsHoveringClose(false);
    }
  };

  const svgPathD =
    points.length > 0
      ? points
          .map(
            (pt, idx) =>
              `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(5)} ${pt.y.toFixed(5)}`
          )
          .join(" ") + (isClosed ? " Z" : "")
      : "";

  const lastPoint = points.length > 0 ? points[points.length - 1] : null;
  const previewTarget =
    !isClosed && lastPoint && hoverPoint
      ? isHoveringClose && points.length >= 3
        ? points[0]
        : hoverPoint
      : null;

  const showTrimBoundsFrame =
    isClosed && crop.freeCropTrimBounds && crop.freeCropMode === "inside";
  const effectiveBox = resolveEffectiveCropBox(crop);
  const pixelDims = resolvePixelCropDimensions(crop, fullWidth, fullHeight);

  return (
    <div
      ref={overlayRef}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      className={`absolute inset-0 z-10 select-none touch-none ${
        !isClosed
          ? isHoveringClose
            ? "cursor-pointer"
            : "cursor-crosshair"
          : isDraggingShape
            ? "cursor-grabbing"
            : "cursor-default"
      }`}
    >
      {/* Trimmed Bounding Box Indicator when Crop-to-Shape (Inside) is active */}
      {showTrimBoundsFrame && (
        <div
          style={{
            left: `${effectiveBox.cropX * 100}%`,
            top: `${effectiveBox.cropY * 100}%`,
            width: `${effectiveBox.cropW * 100}%`,
            height: `${effectiveBox.cropH * 100}%`,
          }}
          className="pointer-events-none absolute border border-dashed border-white/45"
        />
      )}

      {/* Vector Polygon Path & Live Rubber-Band Segment */}
      <svg
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
      >
        {svgPathD && (
          <>
            <path
              d={svgPathD}
              fill="none"
              stroke="rgba(0, 0, 0, 0.75)"
              strokeWidth={3.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={svgPathD}
              fill={
                !isClosed && points.length >= 3
                  ? "rgba(227, 3, 252, 0.08)"
                  : "none"
              }
              stroke="#e303fc"
              strokeWidth={1.75}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}

        {lastPoint && previewTarget && (
          <>
            <line
              x1={lastPoint.x}
              y1={lastPoint.y}
              x2={previewTarget.x}
              y2={previewTarget.y}
              stroke="rgba(0, 0, 0, 0.65)"
              strokeWidth={2.5}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={lastPoint.x}
              y1={lastPoint.y}
              x2={previewTarget.x}
              y2={previewTarget.y}
              stroke="#f0abfc"
              strokeWidth={1.5}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
      </svg>

      {/* Interactive Vertex Anchor Handles */}
      {points.map((pt, idx) => {
        const isFirst = idx === 0;
        const canCloseOnFirst = !isClosed && isFirst && points.length >= 3;
        const highlightClose = canCloseOnFirst && isHoveringClose;

        return (
          <button
            key={`pen-pt-${idx}`}
            type="button"
            aria-label={
              canCloseOnFirst
                ? "Close free crop shape"
                : `Free crop point ${idx + 1}`
            }
            title={
              canCloseOnFirst
                ? "Click first point to complete shape"
                : isClosed && points.length > 3
                  ? "Drag to move · Right-click or Alt-click to remove point"
                  : "Drag to adjust point"
            }
            onPointerDown={(e) => handleVertexPointerDown(idx, e)}
            onContextMenu={(e) => handleVertexContextMenu(idx, e)}
            style={{
              left: `${pt.x * 100}%`,
              top: `${pt.y * 100}%`,
            }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full transition-transform ${
              canCloseOnFirst
                ? "w-5 h-5 cursor-pointer"
                : "w-4 h-4 cursor-grab active:cursor-grabbing"
            } ${highlightClose ? "scale-125" : "hover:scale-115"}`}
          >
            <span
              className={`block rounded-full border-2 shadow-[0_0_0_1px_rgba(0,0,0,0.85)] ${
                highlightClose
                  ? "w-3.5 h-3.5 bg-accent-400 border-white ring-4 ring-accent-400/35"
                  : canCloseOnFirst
                    ? "w-3 h-3 bg-ink-950 border-accent-300 ring-2 ring-accent-400/30"
                    : isFirst
                      ? "w-2.5 h-2.5 bg-accent-400 border-white"
                      : "w-2.5 h-2.5 bg-white border-accent-500"
              }`}
            />
          </button>
        );
      })}

      {/* Floating Status / Quick Actions Pill */}
      {!isClosed ? (
        points.length === 0 ? (
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-2.5 py-1 rounded-lg bg-ink-950/88 border border-accent-500/40 text-[11px] font-medium text-ink-100 whitespace-nowrap shadow-lg">
            Pen Tool: Click points on the image to draw a shape
          </div>
        ) : (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-xl bg-ink-950/92 border border-ink-700/85 text-[11px] text-ink-200 whitespace-nowrap shadow-xl"
          >
            <span className="px-1 font-mono text-[10px] text-ink-400">
              {points.length} {points.length === 1 ? "pt" : "pts"}
            </span>

            {points.length >= 3 && (
              <button
                type="button"
                onClick={() => {
                  onChangeFreeCrop({ freeCropClosed: true });
                  setIsHoveringClose(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-accent-500 hover:bg-accent-400 text-ink-950 font-semibold text-[10px] transition-colors cursor-pointer"
              >
                <Check className="w-3 h-3" />
                <span>Complete Shape</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                onChangeFreeCrop({
                  freeCropPoints: points.slice(0, -1),
                  freeCropClosed: false,
                })
              }
              title="Undo last point (Backspace)"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg bg-ink-800 hover:bg-ink-700 text-ink-200 text-[10px] font-medium transition-colors cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Undo</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onChangeFreeCrop({
                  freeCropPoints: [],
                  freeCropClosed: false,
                })
              }
              title="Clear points (Esc)"
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-lg bg-ink-800 hover:bg-red-950/80 hover:text-red-200 text-ink-300 text-[10px] font-medium transition-colors cursor-pointer"
            >
              <X className="w-2.5 h-2.5" />
              <span>Clear</span>
            </button>
          </div>
        )
      ) : (
        <div className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded bg-ink-950/88 border border-ink-700/80 text-[10px] font-mono text-accent-300 whitespace-nowrap shadow">
          {crop.freeCropMode === "inside" ? "Original (Inside)" : "Inverted (Outside)"} ·{" "}
          {pixelDims.width} × {pixelDims.height} px
        </div>
      )}
    </div>
  );
}
