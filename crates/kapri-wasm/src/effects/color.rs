//! Color & Chroma effects:
//! - Selective Vibrance (muted-pixel boost with trig-free warm skin-tone protection)
//! - Uniform Rec. 709 Saturation
//! - Film-Negative 8-bit sRGB Inversion (`New = 255 - Old`)

const EPSILON: f32 = 1e-6;

/// Vibrance tuning constants
const VIBRANCE_POS_STRENGTH: f32 = 0.95;
const VIBRANCE_NEG_STRENGTH: f32 = 0.85;
const SKIN_HUE_CENTER: f32 = 0.38; // ~23 deg warm skin hue in (G - B) / (R - min)
const SKIN_HUE_RADIUS: f32 = 0.58; // Spans [-12 deg, +58 deg] inside R-dominant sector

/// Computes a C1-smooth `[0.0, 1.0]` skin-tone hue weight without trigonometric functions.
///
/// Human skin tones across all complexions cluster in the red-dominant warm hue sector
/// (`~ -12 deg` rosy pink to `+58 deg` golden amber, centered near `+23 deg`).
/// Because the bell reaches `0.0` strictly inside the `r > g` and `r > b` boundaries,
/// it transitions with zero discontinuity across the entire 360-degree color wheel.
#[inline]
pub fn compute_skin_tone_weight(r: f32, g: f32, b: f32, chroma: f32) -> f32 {
    if chroma <= EPSILON || r <= g || r <= b {
        return 0.0;
    }
    let t_hue = (g - b) / chroma;
    let dist = ((t_hue - SKIN_HUE_CENTER).abs() / SKIN_HUE_RADIUS).min(1.0);
    let u = 1.0 - dist;
    u * u * (3.0 - 2.0 * u)
}

/// Computes selective per-pixel Vibrance chroma multiplier.
///
/// - Boosts muted/pastel tones while protecting already-vivid colors from neon clipping.
/// - Dampens boost on warm skin-tone hues so portraits stay natural.
#[inline]
pub fn compute_vibrance_scale(r: f32, g: f32, b: f32, vibrance: f32) -> f32 {
    let max_ch = r.max(g).max(b).clamp(0.0, 1.0);
    let min_ch = r.min(g).min(b).clamp(0.0, 1.0);
    let linear_chroma = max_ch - min_ch;
    if linear_chroma <= EPSILON {
        return 1.0;
    }

    // Measure existing saturation in perceptual sqrt-light space
    let max_p = max_ch.sqrt();
    let min_p = min_ch.sqrt();
    let chroma_p = max_p - min_p;
    let sat_p = (0.5 * chroma_p + 0.5 * (chroma_p / max_p)).clamp(0.0, 1.0);

    let skin_weight = compute_skin_tone_weight(r, g, b, linear_chroma);

    if vibrance >= 0.0 {
        let muted_weight = (1.0 - sat_p) * (1.0 - 0.5 * sat_p);
        let skin_damp = 1.0 - 0.60 * skin_weight;
        1.0 + vibrance * VIBRANCE_POS_STRENGTH * muted_weight * skin_damp
    } else {
        let muted_weight = 0.35 + 0.65 * (1.0 - sat_p);
        let skin_damp = 1.0 - 0.35 * skin_weight;
        (1.0 + vibrance * VIBRANCE_NEG_STRENGTH * muted_weight * skin_damp).max(0.0)
    }
}

/// Applies combined Vibrance + uniform Saturation interpolation around linear luminance `luma`.
#[inline]
pub fn apply_chroma_adjustments(
    r: f32,
    g: f32,
    b: f32,
    luma: f32,
    saturation: f32,
    vibrance: f32,
    has_vibrance: bool,
) -> [f32; 3] {
    let vib_scale = if has_vibrance {
        compute_vibrance_scale(r, g, b, vibrance)
    } else {
        1.0
    };
    let chroma_scale = vib_scale * saturation;
    [
        (luma + chroma_scale * (r - luma)).clamp(0.0, 1.0),
        (luma + chroma_scale * (g - luma)).clamp(0.0, 1.0),
        (luma + chroma_scale * (b - luma)).clamp(0.0, 1.0),
    ]
}

/// Flips an 8-bit gamma-encoded sRGB channel (`New = 255 - Old`) when `invert` is enabled.
#[inline]
pub fn apply_invert_u8(quantized_srgb: u8, invert: bool) -> u8 {
    if invert {
        255 - quantized_srgb
    } else {
        quantized_srgb
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invert_u8_flips_extremes_and_midtones() {
        assert_eq!(apply_invert_u8(255, true), 0);
        assert_eq!(apply_invert_u8(0, true), 255);
        assert_eq!(apply_invert_u8(128, true), 127);
        assert_eq!(apply_invert_u8(200, false), 200);
    }

    #[test]
    fn skin_tone_detector_peaks_on_warm_skin_and_zeros_on_sky_blue() {
        // Warm skin (R > G > B)
        let skin_w = compute_skin_tone_weight(0.40, 0.28, 0.20, 0.20);
        // Cool sky blue (B > G > R)
        let sky_w = compute_skin_tone_weight(0.20, 0.28, 0.40, 0.20);
        assert!(skin_w > 0.85);
        assert_eq!(sky_w, 0.0);
    }
}
