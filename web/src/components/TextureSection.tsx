import { useState } from "react";
import { ChevronDown, ChevronRight, Sparkles } from "lucide-react";
import { RangeSlider } from "./RangeSlider";
import {
  NEUTRAL_TEXTURE_PARAMS,
  type TextureParamsData,
} from "../types/texture";

interface TextureSectionProps {
  texture: TextureParamsData;
  disabled: boolean;
  onChange: <K extends keyof TextureParamsData>(
    key: K,
    value: TextureParamsData[K]
  ) => void;
  onReset: (key: keyof TextureParamsData) => void;
}

export function TextureSection({
  texture,
  disabled,
  onChange,
  onReset,
}: TextureSectionProps) {
  const [showSharpenOptions, setShowSharpenOptions] = useState(false);
  const [showVignetteOptions, setShowVignetteOptions] = useState(false);

  const hasSharpenSubEdits =
    Math.abs(texture.sharpenRadius - NEUTRAL_TEXTURE_PARAMS.sharpenRadius) > 1e-4 ||
    Math.abs(texture.sharpenDetail - NEUTRAL_TEXTURE_PARAMS.sharpenDetail) > 1e-4 ||
    Math.abs(texture.sharpenMasking - NEUTRAL_TEXTURE_PARAMS.sharpenMasking) > 1e-4;

  const hasVignetteSubEdits =
    Math.abs(texture.vignetteMidpoint - NEUTRAL_TEXTURE_PARAMS.vignetteMidpoint) > 1e-4 ||
    Math.abs(texture.vignetteFeather - NEUTRAL_TEXTURE_PARAMS.vignetteFeather) > 1e-4 ||
    Math.abs(texture.vignetteRoundness - NEUTRAL_TEXTURE_PARAMS.vignetteRoundness) > 1e-4;

  const sharpenExpanded = showSharpenOptions || texture.sharpness > 1e-4 || hasSharpenSubEdits;
  const vignetteExpanded =
    showVignetteOptions || Math.abs(texture.vignetteAmount) > 1e-4 || hasVignetteSubEdits;

  return (
    <section>
      <div className="flex items-center gap-1.5 mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
        <Sparkles className="w-3.5 h-3.5 text-zinc-400" />
        <span>Texture</span>
      </div>

      <div className="divide-y divide-zinc-900/70">
        {/* 1. Sharpness + Collapsible Radius / Detail / Masking */}
        <div className="pb-1">
          <RangeSlider
            label="Sharpness"
            value={texture.sharpness}
            min={0}
            max={1}
            step={0.01}
            neutral={NEUTRAL_TEXTURE_PARAMS.sharpness}
            formatValue={(v) => `${Math.round(v * 100)}`}
            hint="Boost edge acutance contrast along object boundaries"
            disabled={disabled}
            onChange={(val) => onChange("sharpness", val)}
            onReset={() => onReset("sharpness")}
          />

          <button
            type="button"
            onClick={() => setShowSharpenOptions((v) => !v)}
            className="mb-1 inline-flex items-center gap-1 text-[10px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            {sharpenExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            <span>Radius, Detail & Masking</span>
          </button>

          {sharpenExpanded && (
            <div className="ml-2 pl-3 mb-2 border-l border-zinc-800/80 space-y-0.5">
              <RangeSlider
                compact
                label="Radius"
                value={texture.sharpenRadius}
                min={0.5}
                max={3.0}
                step={0.1}
                neutral={NEUTRAL_TEXTURE_PARAMS.sharpenRadius}
                formatValue={(v) => `${v.toFixed(1)} px`}
                hint="Width of sharpened band around edges (0.5–1.0 for fine detail)"
                disabled={disabled}
                onChange={(val) => onChange("sharpenRadius", val)}
                onReset={() => onReset("sharpenRadius")}
              />
              <RangeSlider
                compact
                label="Detail"
                value={texture.sharpenDetail}
                min={0}
                max={1}
                step={0.01}
                neutral={NEUTRAL_TEXTURE_PARAMS.sharpenDetail}
                formatValue={(v) => `${Math.round(v * 100)}`}
                hint="Emphasizes micro-edges and fine surface texture"
                disabled={disabled}
                onChange={(val) => onChange("sharpenDetail", val)}
                onReset={() => onReset("sharpenDetail")}
              />
              <RangeSlider
                compact
                label="Masking"
                value={texture.sharpenMasking}
                min={0}
                max={1}
                step={0.01}
                neutral={NEUTRAL_TEXTURE_PARAMS.sharpenMasking}
                formatValue={(v) => `${Math.round(v * 100)}`}
                hint="Restricts sharpening to strong edges, keeping skin and skies smooth"
                disabled={disabled}
                onChange={(val) => onChange("sharpenMasking", val)}
                onReset={() => onReset("sharpenMasking")}
              />
            </div>
          )}
        </div>

        {/* 2. Clarity */}
        <RangeSlider
          label="Clarity"
          value={texture.clarity}
          min={-1}
          max={1}
          step={0.01}
          neutral={NEUTRAL_TEXTURE_PARAMS.clarity}
          formatValue={(v) => {
            const scaled = Math.round(v * 100);
            return `${scaled > 0 ? "+" : ""}${scaled}`;
          }}
          hint="Adjusts midtone local contrast (+ punchy texture, − dreamy mist diffusion)"
          disabled={disabled}
          onChange={(val) => onChange("clarity", val)}
          onReset={() => onReset("clarity")}
        />

        {/* 3. Vignette (-1 = White, +1 = Black) + Collapsible Midpoint / Feather / Roundness */}
        <div className="pt-1">
          <RangeSlider
            label="Vignette"
            value={texture.vignetteAmount}
            min={-1}
            max={1}
            step={0.01}
            neutral={NEUTRAL_TEXTURE_PARAMS.vignetteAmount}
            formatValue={(v) => {
              if (Math.abs(v) < 0.005) return "0.00";
              return `${v > 0 ? "+" : ""}${v.toFixed(2)}`;
            }}
            hint="Edge vignette: −1.00 fades edges to white, +1.00 darkens edges to black"
            caption="← White (−1) · Black (+1) →"
            disabled={disabled}
            onChange={(val) => onChange("vignetteAmount", val)}
            onReset={() => onReset("vignetteAmount")}
          />

          <button
            type="button"
            onClick={() => setShowVignetteOptions((v) => !v)}
            className="mb-1 inline-flex items-center gap-1 text-[10px] font-medium text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
          >
            {vignetteExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            <span>Midpoint, Feather & Roundness</span>
          </button>

          {vignetteExpanded && (
            <div className="ml-2 pl-3 mb-1 border-l border-zinc-800/80 space-y-0.5">
              <RangeSlider
                compact
                label="Midpoint"
                value={texture.vignetteMidpoint}
                min={0}
                max={1}
                step={0.01}
                neutral={NEUTRAL_TEXTURE_PARAMS.vignetteMidpoint}
                formatValue={(v) => `${Math.round(v * 100)}`}
                hint="How far inward toward the center the vignette reaches"
                disabled={disabled}
                onChange={(val) => onChange("vignetteMidpoint", val)}
                onReset={() => onReset("vignetteMidpoint")}
              />
              <RangeSlider
                compact
                label="Feather"
                value={texture.vignetteFeather}
                min={0}
                max={1}
                step={0.01}
                neutral={NEUTRAL_TEXTURE_PARAMS.vignetteFeather}
                formatValue={(v) => `${Math.round(v * 100)}`}
                hint="Smoothness of transition between center and edges"
                disabled={disabled}
                onChange={(val) => onChange("vignetteFeather", val)}
                onReset={() => onReset("vignetteFeather")}
              />
              <RangeSlider
                compact
                label="Roundness"
                value={texture.vignetteRoundness}
                min={-1}
                max={1}
                step={0.01}
                neutral={NEUTRAL_TEXTURE_PARAMS.vignetteRoundness}
                formatValue={(v) => {
                  const scaled = Math.round(v * 100);
                  return `${scaled > 0 ? "+" : ""}${scaled}`;
                }}
                hint="Shape geometry: −100 rectangular, 0 oval, +100 circular"
                disabled={disabled}
                onChange={(val) => onChange("vignetteRoundness", val)}
                onReset={() => onReset("vignetteRoundness")}
              />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
