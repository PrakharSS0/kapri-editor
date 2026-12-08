//! Fused Linear-RGB Tonal & Color Kernel (`Exposure`, `Brightness`, `Highlights`, `Shadows`,
//! `Whites`, `Blacks`, composed in a single zero-allocation pass with [`super::color`] Vibrance & Saturation).

use super::color::apply_chroma_adjustments;
use kornia_image::{Image, ImageError};
use wasm_bindgen::prelude::*;

/// Rec. 709 linear luminance coefficients
pub const LUMA_R: f32 = 0.2126;
pub const LUMA_G: f32 = 0.7152;
pub const LUMA_B: f32 = 0.0722;
const EPSILON: f32 = 1e-6;

/// Restrained effective intensity constants for smooth photographic response in Linear RGB
const MAX_BRIGHTNESS: f32 = 0.15;
const SHADOW_MAX_STOPS: f32 = 0.85;
const SHADOW_TOE_LIFT: f32 = 0.010;
const HIGHLIGHT_STRENGTH: f32 = 0.14;
const HIGHLIGHT_HEADROOM_FLOOR: f32 = 0.15;

/// Core photographic tone & color adjustments evaluated in physically linear RGB
/// (with film-negative inversion applied in 8-bit gamma-encoded sRGB).
#[wasm_bindgen]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EditParams {
    /// Midtone-weighted brightness offset in [-0.15, 0.15] (0.0 = neutral)
    pub brightness: f32,
    /// Photographic exposure stops (EV) in [-3.0, 3.0] (0.0 = neutral)
    pub exposure_ev: f32,
    /// Uniform saturation multiplier in [0.0, 2.0] (1.0 = neutral, 0.0 = monochrome)
    pub saturation: f32,
    /// Selective vibrance control in [-1.0, 1.0] (0.0 = neutral)
    pub vibrance: f32,
    /// Normalized shadow lift/deepen control in [-1.0, 1.0] (0.0 = neutral)
    pub shadows: f32,
    /// Normalized highlight recovery/boost control in [-1.0, 1.0] (0.0 = neutral)
    pub highlights: f32,
    /// Upper tonal white-point endpoint control in [-1.0, 1.0] (0.0 = neutral)
    pub whites: f32,
    /// Lower tonal black-point endpoint control in [-1.0, 1.0] (0.0 = neutral)
    pub blacks: f32,
    /// Film-negative sRGB channel inversion (`New = 255 - Old`)
    pub invert: bool,
}

impl Default for EditParams {
    fn default() -> Self {
        Self {
            brightness: 0.0,
            exposure_ev: 0.0,
            saturation: 1.0,
            vibrance: 0.0,
            shadows: 0.0,
            highlights: 0.0,
            whites: 0.0,
            blacks: 0.0,
            invert: false,
        }
    }
}

#[wasm_bindgen]
impl EditParams {
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(constructor)]
    pub fn new(
        brightness: f32,
        exposure_ev: f32,
        saturation: f32,
        vibrance: f32,
        shadows: f32,
        highlights: f32,
        whites: f32,
        blacks: f32,
        invert: bool,
    ) -> Self {
        Self {
            brightness,
            exposure_ev,
            saturation,
            vibrance,
            shadows,
            highlights,
            whites,
            blacks,
            invert,
        }
        .sanitized()
    }

    /// Returns neutral identity parameters.
    pub fn neutral() -> Self {
        Self::default()
    }

    /// True if all adjustments (including `invert`) are at their neutral defaults.
    pub fn is_neutral(&self) -> bool {
        self.is_linear_pass_neutral() && !self.invert
    }
}

impl EditParams {
    /// Clamp float fields to valid domain ranges and guard against NaN/Infinity inputs from JS.
    pub fn sanitized(self) -> Self {
        let finite_or = |val: f32, fallback: f32| if val.is_finite() { val } else { fallback };
        Self {
            brightness: finite_or(self.brightness, 0.0).clamp(-MAX_BRIGHTNESS, MAX_BRIGHTNESS),
            exposure_ev: finite_or(self.exposure_ev, 0.0).clamp(-3.0, 3.0),
            saturation: finite_or(self.saturation, 1.0).clamp(0.0, 2.0),
            vibrance: finite_or(self.vibrance, 0.0).clamp(-1.0, 1.0),
            shadows: finite_or(self.shadows, 0.0).clamp(-1.0, 1.0),
            highlights: finite_or(self.highlights, 0.0).clamp(-1.0, 1.0),
            whites: finite_or(self.whites, 0.0).clamp(-1.0, 1.0),
            blacks: finite_or(self.blacks, 0.0).clamp(-1.0, 1.0),
            invert: self.invert,
        }
    }

    /// True when all linear-RGB tonal & chroma sliders are at neutral (allowing fast buffer copy).
    pub fn is_linear_pass_neutral(&self) -> bool {
        let p = self.sanitized();
        p.brightness.abs() < EPSILON
            && p.exposure_ev.abs() < EPSILON
            && (p.saturation - 1.0).abs() < EPSILON
            && p.vibrance.abs() < EPSILON
            && p.shadows.abs() < EPSILON
            && p.highlights.abs() < EPSILON
            && p.whites.abs() < EPSILON
            && p.blacks.abs() < EPSILON
    }
}

/// Single-pass fused tone & color adjustment over pre-allocated Linear RGB (`Image<f32, 3>`) buffers.
///
/// Performs zero heap allocations per frame.
pub fn apply_basic_adjustments(
    src_linear: &Image<f32, 3>,
    dst_linear: &mut Image<f32, 3>,
    raw_params: EditParams,
) -> Result<(), ImageError> {
    if src_linear.size() != dst_linear.size() {
        return Err(ImageError::InvalidImageSize(
            src_linear.cols(),
            src_linear.rows(),
            dst_linear.cols(),
            dst_linear.rows(),
        ));
    }

    let params = raw_params.sanitized();
    if params.is_linear_pass_neutral() {
        dst_linear
            .as_slice_mut()
            .copy_from_slice(src_linear.as_slice());
        return Ok(());
    }

    let exposure_gain = 2.0_f32.powf(params.exposure_ev);
    let has_shadow_or_highlight =
        params.shadows.abs() >= EPSILON || params.highlights.abs() >= EPSILON;
    let has_whites_or_blacks = params.whites.abs() >= EPSILON || params.blacks.abs() >= EPSILON;
    let has_brightness = params.brightness.abs() >= EPSILON;
    let has_vibrance = params.vibrance.abs() >= EPSILON;

    let (src_pixels, _) = src_linear.as_slice().as_chunks::<3>();
    let (dst_pixels, _) = dst_linear.as_slice_mut().as_chunks_mut::<3>();

    for (&[sr, sg, sb], dst_px) in src_pixels.iter().zip(dst_pixels.iter_mut()) {
        // 1. Exposure gain in physically linear light
        let mut r = sr * exposure_gain;
        let mut g = sg * exposure_gain;
        let mut b = sb * exposure_gain;

        // 2. Perceptually masked Shadows & Highlights with restrained intensity
        if has_shadow_or_highlight {
            let raw_luma = (LUMA_R * r + LUMA_G * g + LUMA_B * b).max(0.0);
            let norm_luma = raw_luma.min(1.0);

            let perc_luma = norm_luma.sqrt();
            let inv_perc = 1.0 - perc_luma;
            let shadow_weight = inv_perc * inv_perc * inv_perc;
            let highlight_weight = perc_luma * perc_luma * perc_luma;

            let shadow_gain = 2.0_f32.powf(params.shadows * SHADOW_MAX_STOPS * shadow_weight);
            let shadow_toe = params.shadows.max(0.0) * SHADOW_TOE_LIFT * shadow_weight;
            let after_shadow_luma = raw_luma * shadow_gain + shadow_toe;

            let highlight_delta = params.highlights * HIGHLIGHT_STRENGTH * highlight_weight;
            let base_luma = after_shadow_luma.min(1.0);
            let headroom = (after_shadow_luma - 1.0).max(0.0);
            let recovered_headroom = if params.highlights < 0.0 {
                let keep = 1.0 + params.highlights * (1.0 - HIGHLIGHT_HEADROOM_FLOOR);
                headroom * keep
            } else {
                headroom
            };

            let target_luma = (base_luma + recovered_headroom + highlight_delta).max(0.0);

            if raw_luma > EPSILON {
                let prop_luma = (target_luma - shadow_toe).max(0.0);
                let tone_ratio = prop_luma / raw_luma;
                r = r * tone_ratio + shadow_toe;
                g = g * tone_ratio + shadow_toe;
                b = b * tone_ratio + shadow_toe;
            } else if shadow_toe > 0.0 {
                r += shadow_toe;
                g += shadow_toe;
                b += shadow_toe;
            }
        }

        // 2b. Whites & Blacks: shift tonal range endpoints monotonically while preserving hue
        if has_whites_or_blacks {
            let raw_luma = (LUMA_R * r + LUMA_G * g + LUMA_B * b).max(0.0);
            let luma = raw_luma.min(1.0);
            let inv_l = 1.0 - luma;

            let black_delta = if params.blacks >= 0.0 {
                params.blacks * 0.042 * inv_l * inv_l
            } else {
                params.blacks * 0.022 * inv_l * inv_l
            };
            let black_lift = black_delta.max(0.0);

            let w_white = luma;
            let white_delta = if params.whites >= 0.0 {
                params.whites * 0.36 * w_white * luma.sqrt()
            } else {
                params.whites * 0.22 * w_white * luma.sqrt()
            };

            let headroom = (raw_luma - 1.0).max(0.0);
            let recovered_headroom = if params.whites < 0.0 {
                headroom * (1.0 + 0.75 * params.whites)
            } else {
                headroom
            };

            let target_luma = (luma + recovered_headroom + black_delta + white_delta).max(0.0);

            if raw_luma > EPSILON {
                let prop_luma = (target_luma - black_lift).max(0.0);
                let tone_ratio = prop_luma / raw_luma;
                r = r * tone_ratio + black_lift;
                g = g * tone_ratio + black_lift;
                b = b * tone_ratio + black_lift;
            } else if black_lift > 0.0 {
                r += black_lift;
                g += black_lift;
                b += black_lift;
            }
        }

        // 3. Brightness: restrained midtone-weighted lift/darken protecting black & white endpoints
        if has_brightness {
            let luma_b = (LUMA_R * r + LUMA_G * g + LUMA_B * b).clamp(0.0, 1.0);
            let midtone_weight = (0.04 + 0.96 * luma_b.sqrt()) * (1.0 - 0.35 * luma_b);
            let b_delta = params.brightness * midtone_weight;
            r = (r + b_delta).max(0.0);
            g = (g + b_delta).max(0.0);
            b = (b + b_delta).max(0.0);
        }

        // 4. Vibrance & Saturation (delegated inline to `effects::color`)
        let luma_after = LUMA_R * r + LUMA_G * g + LUMA_B * b;
        *dst_px = apply_chroma_adjustments(
            r,
            g,
            b,
            luma_after,
            params.saturation,
            params.vibrance,
            has_vibrance,
        );
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use kornia_image::ImageSize;

    #[test]
    fn neutral_params_preserve_pixels_exactly() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 2,
            height: 2,
        };
        let data = vec![
            0.1, 0.2, 0.3, // px 0
            0.5, 0.5, 0.5, // px 1
            0.0, 0.0, 0.0, // px 2
            1.0, 0.8, 0.2, // px 3
        ];
        let src = Image::<f32, 3>::new(size, data.clone())?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        apply_basic_adjustments(&src, &mut dst, EditParams::neutral())?;
        assert_eq!(dst.as_slice(), data.as_slice());
        Ok(())
    }

    #[test]
    fn zero_saturation_produces_monochrome_luma() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 1,
            height: 1,
        };
        let src = Image::<f32, 3>::new(size, vec![0.8, 0.2, 0.1])?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        let params = EditParams {
            saturation: 0.0,
            ..EditParams::neutral()
        };
        apply_basic_adjustments(&src, &mut dst, params)?;
        let out = dst.as_slice();
        assert!((out[0] - out[1]).abs() < 1e-6);
        assert!((out[1] - out[2]).abs() < 1e-6);
        let expected_luma = 0.8 * LUMA_R + 0.2 * LUMA_G + 0.1 * LUMA_B;
        assert!((out[0] - expected_luma).abs() < 1e-5);
        Ok(())
    }

    #[test]
    fn vibrance_boosts_muted_colors_more_than_vivid_and_protects_skin() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 3,
            height: 1,
        };
        let src = Image::<f32, 3>::new(
            size,
            vec![
                0.20, 0.28, 0.36, // muted sky
                0.00, 0.00, 1.00, // vivid pure blue
                0.36, 0.26, 0.20, // warm skin tone (same 0.16 linear chroma)
            ],
        )?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        apply_basic_adjustments(
            &src,
            &mut dst,
            EditParams {
                vibrance: 1.0,
                ..EditParams::neutral()
            },
        )?;
        let out = dst.as_slice();

        let sky_gain = (out[2] - out[0]) / (0.36 - 0.20);
        let vivid_gain = (out[5] - out[3]) / 1.00;
        let skin_gain = (out[6] - out[8]) / (0.36 - 0.20);

        assert!(sky_gain > 1.45);
        assert!((vivid_gain - 1.0).abs() < 1e-5);
        assert!(skin_gain > 1.05 && skin_gain < sky_gain * 0.82);
        Ok(())
    }

    #[test]
    fn exposure_one_stop_doubles_linear_intensity() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 1,
            height: 1,
        };
        let src = Image::<f32, 3>::new(size, vec![0.2, 0.3, 0.1])?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        let params = EditParams {
            exposure_ev: 1.0,
            ..EditParams::neutral()
        };
        apply_basic_adjustments(&src, &mut dst, params)?;
        let out = dst.as_slice();
        assert!((out[0] - 0.4).abs() < 1e-5);
        assert!((out[1] - 0.6).abs() < 1e-5);
        assert!((out[2] - 0.2).abs() < 1e-5);
        Ok(())
    }

    #[test]
    fn highlight_recovery_pulls_back_overexposed_headroom_gently() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 1,
            height: 1,
        };
        let src = Image::<f32, 3>::new(size, vec![0.75, 0.75, 0.75])?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        let params = EditParams {
            exposure_ev: 1.0,
            highlights: -1.0,
            ..EditParams::neutral()
        };
        apply_basic_adjustments(&src, &mut dst, params)?;
        let out = dst.as_slice();
        assert!(out[0] < 0.98 && out[0] > 0.80);
        Ok(())
    }

    #[test]
    fn restrained_brightness_and_shadows_avoid_washout_or_crush() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 3,
            height: 1,
        };
        let src = Image::<f32, 3>::new(
            size,
            vec![0.0, 0.0, 0.0, 0.05, 0.05, 0.05, 0.216, 0.216, 0.216],
        )?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        apply_basic_adjustments(
            &src,
            &mut dst,
            EditParams {
                brightness: MAX_BRIGHTNESS,
                ..EditParams::neutral()
            },
        )?;
        let bright_out = dst.as_slice();
        assert!(bright_out[0] < 0.01);
        assert!(bright_out[6] > 0.25 && bright_out[6] < 0.35);

        apply_basic_adjustments(
            &src,
            &mut dst,
            EditParams {
                shadows: -1.0,
                ..EditParams::neutral()
            },
        )?;
        let dark_out = dst.as_slice();
        assert!(dark_out[3] > 0.02 && dark_out[3] < 0.05);
        Ok(())
    }

    #[test]
    fn whites_and_blacks_shift_endpoints_monotonically() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 4,
            height: 1,
        };
        // Black (0.0), near-black (0.015), upper highlight (0.75), pure white (1.0)
        let src = Image::<f32, 3>::new(
            size,
            vec![
                0.0, 0.0, 0.0, // pure black
                0.015, 0.015, 0.015, // near-black
                0.75, 0.75, 0.75, // upper highlight
                1.0, 1.0, 1.0, // pure white
            ],
        )?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        // +1.0 Blacks lifts pure black above 0.03 without altering pure white
        apply_basic_adjustments(
            &src,
            &mut dst,
            EditParams {
                blacks: 1.0,
                ..EditParams::neutral()
            },
        )?;
        let out_b_pos = dst.as_slice();
        assert!(out_b_pos[0] > 0.03);
        assert!((out_b_pos[9] - 1.0).abs() < 1e-5);

        // -1.0 Blacks clips near-black (0.015) to 0.0 while keeping upper highlight (0.75) intact
        apply_basic_adjustments(
            &src,
            &mut dst,
            EditParams {
                blacks: -1.0,
                ..EditParams::neutral()
            },
        )?;
        let out_b_neg = dst.as_slice();
        assert!(out_b_neg[3] <= 1e-6);
        assert!(out_b_neg[6] > 0.74);

        // +1.0 Whites pushes upper highlight (0.75) strongly while keeping pure black at 0.0
        apply_basic_adjustments(
            &src,
            &mut dst,
            EditParams {
                whites: 1.0,
                ..EditParams::neutral()
            },
        )?;
        let out_w_pos = dst.as_slice();
        assert!((out_w_pos[0]).abs() < 1e-6);
        assert!(out_w_pos[6] > 0.90);

        // -1.0 Whites pulls pure white (1.0) down smoothly to ~0.78
        apply_basic_adjustments(
            &src,
            &mut dst,
            EditParams {
                whites: -1.0,
                ..EditParams::neutral()
            },
        )?;
        let out_w_neg = dst.as_slice();
        assert!(out_w_neg[9] > 0.74 && out_w_neg[9] < 0.82);
        Ok(())
    }

    #[test]
    fn nan_params_are_sanitized_safely() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 1,
            height: 1,
        };
        let src = Image::<f32, 3>::new(size, vec![0.4, 0.4, 0.4])?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        let bad = EditParams::new(
            f32::NAN,
            f32::INFINITY,
            f32::NAN,
            f32::NAN,
            f32::NEG_INFINITY,
            0.0,
            f32::NAN,
            f32::NEG_INFINITY,
            false,
        );
        apply_basic_adjustments(&src, &mut dst, bad)?;
        for &ch in dst.as_slice() {
            assert!(ch.is_finite());
        }
        Ok(())
    }
}
