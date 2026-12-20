import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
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

  const sharpenExpanded =
    showSharpenOptions || texture.sharpness > 1e-4 || hasSharpenSubEdits;
  const vignetteExpanded =
    showVignetteOptions ||
    Math.abs(texture.vignetteAmount) > 1e-4 ||
    hasVignetteSubEdits;

  return (
    <section className="pt-3.5 border-t border-ink-800">
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
        Texture
      </h3>

      <div>
        <div className="pb-1">
          <RangeSlider
            label="Sharpness"
            value={texture.sharpness}
            min={0}
            max={1}
            step={0.01}
            neutral={NEUTRAL_TEXTURE_PARAMS.sharpness}
            formatValue={(v) => `${Math.round(v * 100)}`}
            hint="Edge contrast sharpening"
            disabled={disabled}
            onChange={(val) => onChange("sharpness", val)}
            onReset={() => onReset("sharpness")}
          />

          <button
            type="button"
            onClick={() => setShowSharpenOptions((v) => !v)}
            className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-ink-400 hover:text-ink-200 transition-colors cursor-pointer"
          >
            {sharpenExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            <span>Radius, Detail &amp; Masking</span>
          </button>

          {sharpenExpanded && (
            <div className="ml-1.5 pl-3 mb-2 border-l border-ink-800 space-y-0.5">
              <RangeSlider
                compact
                label="Radius"
                value={texture.sharpenRadius}
                min={0.5}
                max={3.0}
                step={0.1}
                neutral={NEUTRAL_TEXTURE_PARAMS.sharpenRadius}
                formatValue={(v) => `${v.toFixed(1)} px`}
                hint="Width of sharpened band around edges"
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
                hint="Fine surface texture emphasis"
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
                hint="Restricts sharpening to strong edges"
                disabled={disabled}
                onChange={(val) => onChange("sharpenMasking", val)}
                onReset={() => onReset("sharpenMasking")}
              />
            </div>
          )}
        </div>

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
          hint="Midtone local contrast"
          disabled={disabled}
          onChange={(val) => onChange("clarity", val)}
          onReset={() => onReset("clarity")}
        />

        <div>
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
            hint="Negative values fade edges toward white; positive values darken edges"
            disabled={disabled}
            onChange={(val) => onChange("vignetteAmount", val)}
            onReset={() => onReset("vignetteAmount")}
          />

          <button
            type="button"
            onClick={() => setShowVignetteOptions((v) => !v)}
            className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium text-ink-400 hover:text-ink-200 transition-colors cursor-pointer"
          >
            {vignetteExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronRight className="w-3 h-3" />
            )}
            <span>Midpoint, Feather &amp; Roundness</span>
          </button>

          {vignetteExpanded && (
            <div className="ml-1.5 pl-3 mb-1 border-l border-ink-800 space-y-0.5">
              <RangeSlider
                compact
                label="Midpoint"
                value={texture.vignetteMidpoint}
                min={0}
                max={1}
                step={0.01}
                neutral={NEUTRAL_TEXTURE_PARAMS.vignetteMidpoint}
                formatValue={(v) => `${Math.round(v * 100)}`}
                hint="Distance inward toward the center"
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
                hint="Transition softness between center and edges"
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
                hint="Vignette shape from rectangular to circular"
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
