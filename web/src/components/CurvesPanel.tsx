import { useMemo, useRef, useState } from "react";
import { Pipette, RotateCcw } from "lucide-react";
import {
  CURVE_PRESETS,
  MAX_CURVE_POINTS,
  MIN_POINT_DX,
  buildCurveSvgPath,
  cloneCurvePoints,
  detectMatchingMasterPreset,
  evaluateCurveAt,
  getToneForChannel,
  isNeutralChannelCurve,
  type CurveChannel,
  type CurvePoint,
  type CurvePresetId,
  type CurvesHistogramData,
  type CurvesParamsData,
  type SampledPreCurveTone,
} from "../types/curves";

interface CurvesPanelProps {
  curves: CurvesParamsData;
  histogram: CurvesHistogramData | null;
  activeChannel: CurveChannel;
  isEyedropperActive: boolean;
  eyedropperTone: SampledPreCurveTone | null;
  hasEdits: boolean;
  disabled: boolean;
  onSelectChannel: (channel: CurveChannel) => void;
  onToggleEyedropper: (active: boolean) => void;
  onChangeChannelPoints: (
    channel: CurveChannel,
    points: readonly CurvePoint[]
  ) => void;
  onResetChannel: (channel: CurveChannel) => void;
  onApplyPreset: (preset: CurvePresetId) => void;
  onResetAllCurves: () => void;
}

const BOX_SIZE = 256;
const POINT_HIT_RADIUS_NORM = 0.055;
const MIN_NEIGHBOR_GAP = MIN_POINT_DX * 2;

interface ChannelMeta {
  id: CurveChannel;
  label: string;
  stroke: string;
  ghostStroke: string;
  histFill: string;
  axisHint: string;
}

const CHANNELS: readonly ChannelMeta[] = [
  {
    id: "rgb",
    label: "RGB",
    stroke: "#ffffff",
    ghostStroke: "rgba(255, 255, 255, 0.30)",
    histFill: "rgba(255, 255, 255, 0.13)",
    axisHint: "Master luminance",
  },
  {
    id: "r",
    label: "R",
    stroke: "#f87171",
    ghostStroke: "rgba(248, 113, 113, 0.34)",
    histFill: "rgba(248, 113, 113, 0.14)",
    axisHint: "Red / Cyan",
  },
  {
    id: "g",
    label: "G",
    stroke: "#4ade80",
    ghostStroke: "rgba(74, 222, 128, 0.34)",
    histFill: "rgba(74, 222, 128, 0.14)",
    axisHint: "Green / Magenta",
  },
  {
    id: "b",
    label: "B",
    stroke: "#60a5fa",
    ghostStroke: "rgba(96, 165, 250, 0.38)",
    histFill: "rgba(96, 165, 250, 0.15)",
    axisHint: "Blue / Yellow",
  },
];

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function buildHistogramAreaPath(bins256: Uint32Array): string {
  const numBuckets = 64;
  const bucketSums = new Float64Array(numBuckets);
  for (let i = 0; i < 256; i++) {
    bucketSums[i >> 2] += bins256[i];
  }

  const sorted = Array.from(bucketSums).sort((a, b) => a - b);
  const p98 = sorted[Math.min(numBuckets - 1, Math.floor(numBuckets * 0.96))];
  const refMax = Math.max(1, p98 > 0 ? p98 : sorted[numBuckets - 1]);
  const maxHeight = BOX_SIZE * 0.78;

  const coords: string[] = [`M0,${BOX_SIZE}`];
  for (let b = 0; b < numBuckets; b++) {
    const x = ((b + 0.5) / numBuckets) * BOX_SIZE;
    const norm = Math.min(1, bucketSums[b] / refMax);
    const y = BOX_SIZE - norm * maxHeight;
    coords.push(`L${x.toFixed(1)},${y.toFixed(1)}`);
  }
  coords.push(`L${BOX_SIZE},${BOX_SIZE} Z`);
  return coords.join(" ");
}

interface DragState {
  pointerId: number;
  pointIndex: number;
}

export function CurvesPanel({
  curves,
  histogram,
  activeChannel,
  isEyedropperActive,
  eyedropperTone,
  hasEdits,
  disabled,
  onSelectChannel,
  onToggleEyedropper,
  onChangeChannelPoints,
  onResetChannel,
  onApplyPreset,
  onResetAllCurves,
}: CurvesPanelProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [hoverCoord, setHoverCoord] = useState<CurvePoint | null>(null);

  const channelMeta =
    CHANNELS.find((c) => c.id === activeChannel) ?? CHANNELS[0];
  const activePoints = curves[activeChannel];
  const isActiveChannelEdited = !isNeutralChannelCurve(activePoints);
  const activePreset = useMemo(
    () => detectMatchingMasterPreset(curves.rgb),
    [curves.rgb]
  );

  const activeCurvePath = useMemo(
    () => buildCurveSvgPath(activePoints, BOX_SIZE, 128),
    [activePoints]
  );

  const ghostCurves = useMemo(() => {
    return CHANNELS.filter(
      (ch) => ch.id !== activeChannel && !isNeutralChannelCurve(curves[ch.id])
    ).map((ch) => ({
      id: ch.id,
      stroke: ch.ghostStroke,
      d: buildCurveSvgPath(curves[ch.id], BOX_SIZE, 96),
    }));
  }, [activeChannel, curves]);

  const histogramPath = useMemo(() => {
    if (!histogram) return null;
    const srcBins =
      activeChannel === "r"
        ? histogram.r
        : activeChannel === "g"
          ? histogram.g
          : activeChannel === "b"
            ? histogram.b
            : histogram.luma;
    return buildHistogramAreaPath(srcBins);
  }, [activeChannel, histogram]);

  const getNormalizedPointer = (
    clientX: number,
    clientY: number
  ): CurvePoint | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: clamp01((clientX - rect.left) / rect.width),
      y: clamp01(1 - (clientY - rect.top) / rect.height),
    };
  };

  const findHitPointIndex = (pt: CurvePoint): number => {
    let bestIdx = -1;
    let bestDistSq = POINT_HIT_RADIUS_NORM * POINT_HIT_RADIUS_NORM;
    for (let i = 0; i < activePoints.length; i++) {
      const dx = activePoints[i].x - pt.x;
      const dy = activePoints[i].y - pt.y;
      const dSq = dx * dx + dy * dy;
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const clampPointAtIndex = (
    pts: readonly CurvePoint[],
    idx: number,
    raw: CurvePoint
  ): CurvePoint => {
    const minX = idx === 0 ? 0 : Math.min(1, pts[idx - 1].x + MIN_NEIGHBOR_GAP);
    const maxX =
      idx === pts.length - 1
        ? 1
        : Math.max(0, pts[idx + 1].x - MIN_NEIGHBOR_GAP);
    return {
      x: Math.min(maxX, Math.max(minX, raw.x)),
      y: clamp01(raw.y),
    };
  };

  const removeInteriorPoint = (idx: number) => {
    if (disabled || idx <= 0 || idx >= activePoints.length - 1) return;
    const next = activePoints.filter((_, i) => i !== idx);
    setSelectedIndex(null);
    onChangeChannelPoints(activeChannel, next);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled || e.button !== 0) return;
    const pt = getNormalizedPointer(e.clientX, e.clientY);
    if (!pt) return;

    e.preventDefault();
    const hitIdx = findHitPointIndex(pt);

    if (hitIdx !== -1) {
      setSelectedIndex(hitIdx);
      dragRef.current = { pointerId: e.pointerId, pointIndex: hitIdx };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    if (activePoints.length >= MAX_CURVE_POINTS) return;

    let insertIdx = activePoints.findIndex((p) => p.x > pt.x);
    if (insertIdx === -1) insertIdx = activePoints.length;

    const minX =
      insertIdx === 0
        ? 0
        : Math.min(1, activePoints[insertIdx - 1].x + MIN_NEIGHBOR_GAP);
    const maxX =
      insertIdx === activePoints.length
        ? 1
        : Math.max(0, activePoints[insertIdx].x - MIN_NEIGHBOR_GAP);
    if (maxX < minX) return;

    const next = cloneCurvePoints(activePoints);
    next.splice(insertIdx, 0, {
      x: Math.min(maxX, Math.max(minX, pt.x)),
      y: clamp01(pt.y),
    });

    setSelectedIndex(insertIdx);
    dragRef.current = { pointerId: e.pointerId, pointIndex: insertIdx };
    e.currentTarget.setPointerCapture(e.pointerId);
    onChangeChannelPoints(activeChannel, next);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = getNormalizedPointer(e.clientX, e.clientY);
    if (!pt) return;

    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      if (drag.pointIndex < 0 || drag.pointIndex >= activePoints.length) return;
      const clamped = clampPointAtIndex(activePoints, drag.pointIndex, pt);
      setHoverCoord(clamped);
      const next = cloneCurvePoints(activePoints);
      next[drag.pointIndex] = clamped;
      onChangeChannelPoints(activeChannel, next);
      return;
    }

    setHoverCoord(pt);
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (disabled) return;
    const pt = getNormalizedPointer(e.clientX, e.clientY);
    if (!pt) return;
    const hitIdx = findHitPointIndex(pt);
    if (hitIdx > 0 && hitIdx < activePoints.length - 1) {
      e.preventDefault();
      removeInteriorPoint(hitIdx);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    if (disabled) return;
    const pt = getNormalizedPointer(e.clientX, e.clientY);
    if (!pt) return;
    const hitIdx = findHitPointIndex(pt);
    if (hitIdx > 0 && hitIdx < activePoints.length - 1) {
      e.preventDefault();
      removeInteriorPoint(hitIdx);
    }
  };

  const sampledMarker = useMemo(() => {
    if (!eyedropperTone) return null;
    const x = getToneForChannel(eyedropperTone, activeChannel);
    const y = evaluateCurveAt(activePoints, x);
    return { x, y };
  }, [activeChannel, activePoints, eyedropperTone]);

  const activeReadout = sampledMarker ?? hoverCoord;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="h-9 px-3.5 border-b border-ink-800 flex items-center justify-between shrink-0">
        <span className="text-xs font-medium text-ink-300">Tone Curves</span>
        <button
          type="button"
          disabled={disabled || !hasEdits}
          onClick={onResetAllCurves}
          className="retro-btn px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-35"
        >
          Reset
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Curve color channels"
            className="inline-flex items-center gap-1"
          >
            {CHANNELS.map((ch) => {
              const isActive = activeChannel === ch.id;
              const isEdited = !isNeutralChannelCurve(curves[ch.id]);
              return (
                <button
                  key={ch.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  disabled={disabled}
                  onClick={() => {
                    setSelectedIndex(null);
                    onSelectChannel(ch.id);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium cursor-pointer disabled:opacity-40 ${
                    isActive ? "retro-btn-active font-semibold" : "retro-btn"
                  }`}
                >
                  <span>{ch.label}</span>
                  {isEdited && (
                    <span
                      className={`w-1.5 h-1.5 ${
                        isActive ? "bg-black" : "bg-white"
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled}
              aria-pressed={isEyedropperActive}
              title={
                isEyedropperActive
                  ? "Exit canvas tone sampler (Esc)"
                  : "Sample and drag tones directly on canvas"
              }
              onClick={() => onToggleEyedropper(!isEyedropperActive)}
              className={`p-1.5 cursor-pointer disabled:opacity-40 ${
                isEyedropperActive ? "retro-btn-active" : "retro-btn"
              }`}
            >
              <Pipette className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              disabled={disabled || !isActiveChannelEdited}
              title={`Reset ${channelMeta.label} channel`}
              onClick={() => {
                setSelectedIndex(null);
                onResetChannel(activeChannel);
              }}
              className="retro-btn p-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="relative retro-well overflow-hidden">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${BOX_SIZE} ${BOX_SIZE}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onPointerLeave={() => {
              if (!dragRef.current) setHoverCoord(null);
            }}
            onDoubleClick={handleDoubleClick}
            onContextMenu={handleContextMenu}
            className={`block w-full aspect-square select-none touch-none ${
              disabled ? "opacity-50 cursor-not-allowed" : "cursor-crosshair"
            }`}
          >
            {histogramPath && (
              <path
                d={histogramPath}
                fill={channelMeta.histFill}
                className="pointer-events-none"
              />
            )}

            {[64, 128, 192].map((pos) => (
              <g key={pos} className="pointer-events-none">
                <line
                  x1={pos}
                  y1={0}
                  x2={pos}
                  y2={BOX_SIZE}
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1"
                />
                <line
                  x1={0}
                  y1={pos}
                  x2={BOX_SIZE}
                  y2={pos}
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1"
                />
              </g>
            ))}

            <line
              x1={0}
              y1={BOX_SIZE}
              x2={BOX_SIZE}
              y2={0}
              stroke="rgba(255,255,255,0.20)"
              strokeWidth="1"
              strokeDasharray="3 3"
              className="pointer-events-none"
            />

            {ghostCurves.map((ghost) => (
              <path
                key={ghost.id}
                d={ghost.d}
                fill="none"
                stroke={ghost.stroke}
                strokeWidth="1.25"
                className="pointer-events-none"
              />
            ))}

            <path
              d={activeCurvePath}
              fill="none"
              stroke={channelMeta.stroke}
              strokeWidth="2"
              className="pointer-events-none"
            />

            {sampledMarker && (
              <g className="pointer-events-none">
                <line
                  x1={sampledMarker.x * BOX_SIZE}
                  y1={0}
                  x2={sampledMarker.x * BOX_SIZE}
                  y2={BOX_SIZE}
                  stroke="rgba(255, 255, 255, 0.35)"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                <rect
                  x={sampledMarker.x * BOX_SIZE - 5}
                  y={(1 - sampledMarker.y) * BOX_SIZE - 5}
                  width="10"
                  height="10"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="1.75"
                />
              </g>
            )}

            {activePoints.map((pt, idx) => {
              const cx = pt.x * BOX_SIZE;
              const cy = (1 - pt.y) * BOX_SIZE;
              const isSelected = selectedIndex === idx;
              const sz = isSelected ? 8.5 : 7;
              return (
                <rect
                  key={idx}
                  x={cx - sz / 2}
                  y={cy - sz / 2}
                  width={sz}
                  height={sz}
                  fill={isSelected ? channelMeta.stroke : "#080808"}
                  stroke={channelMeta.stroke}
                  strokeWidth="1.75"
                  className="pointer-events-none"
                />
              );
            })}
          </svg>
        </div>

        <div className="flex items-center justify-between text-[11px] text-ink-400">
          <span className="truncate">{channelMeta.axisHint}</span>
          {activeReadout ? (
            <span className="font-mono tabular-nums text-ink-100 shrink-0">
              In {Math.round(activeReadout.x * 255)} / Out{" "}
              {Math.round(activeReadout.y * 255)}
            </span>
          ) : (
            <span className="font-mono tabular-nums text-ink-400 shrink-0">
              {activePoints.length} pts
            </span>
          )}
        </div>

        {isEyedropperActive && (
          <div className="retro-card px-2.5 py-2 text-[11px] text-ink-200 flex items-center justify-between gap-2">
            <span>Click or drag vertically on the image</span>
            <kbd className="retro-well px-1.5 py-0.5 font-mono text-[10px] shrink-0">
              Esc
            </kbd>
          </div>
        )}

        <div className="pt-3 border-t border-ink-800">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Presets
          </h3>
          <div className="grid grid-cols-4 gap-1.5">
            {CURVE_PRESETS.map((preset) => {
              const isSelected = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={disabled}
                  title={preset.hint}
                  onClick={() => {
                    setSelectedIndex(null);
                    onApplyPreset(preset.id);
                  }}
                  className={`py-1.5 px-1.5 text-[11px] font-medium cursor-pointer truncate disabled:opacity-40 ${
                    isSelected ? "retro-btn-active font-semibold" : "retro-btn"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
