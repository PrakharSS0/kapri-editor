use kornia_image::{Image, ImageError};
use wasm_bindgen::prelude::*;

/// Rec. 709 linear luminance coefficients
const LUMA_R: f32 = 0.2126;
const LUMA_G: f32 = 0.7152;
const LUMA_B: f32 = 0.0722;
const EPSILON: f32 = 1e-6;

/// Restrained effective intensity constants for smooth photographic response in Linear RGB
const MAX_BRIGHTNESS: f32 = 0.15;
const SHADOW_MAX_STOPS: f32 = 0.85;
const SHADOW_TOE_LIFT: f32 = 0.010;
const HIGHLIGHT_STRENGTH: f32 = 0.14;
const HIGHLIGHT_HEADROOM_FLOOR: f32 = 0.15;

/// Five core photographic tone & color adjustments evaluated in physically linear RGB.
#[wasm_bindgen]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EditParams {
    /// Midtone-weighted brightness offset in [-0.15, 0.15] (0.0 = neutral)
    pub brightness: f32,
    /// Photographic exposure stops (EV) in [-3.0, 3.0] (0.0 = neutral)
    pub exposure_ev: f32,
    /// Saturation multiplier in [0.0, 2.0] (1.0 = neutral, 0.0 = monochrome)
    pub saturation: f32,
    /// Normalized shadow lift/deepen control in [-1.0, 1.0] (0.0 = neutral)
    pub shadows: f32,
    /// Normalized highlight recovery/boost control in [-1.0, 1.0] (0.0 = neutral)
    pub highlights: f32,
}

impl Default for EditParams {
    fn default() -> Self {
        Self {
            brightness: 0.0,
            exposure_ev: 0.0,
            saturation: 1.0,
            shadows: 0.0,
            highlights: 0.0,
        }
    }
}

#[wasm_bindgen]
impl EditParams {
    #[wasm_bindgen(constructor)]
    pub fn new(
        brightness: f32,
        exposure_ev: f32,
        saturation: f32,
        shadows: f32,
        highlights: f32,
    ) -> Self {
        Self {
            brightness,
            exposure_ev,
            saturation,
            shadows,
            highlights,
        }
        .sanitized()
    }

    /// Returns neutral identity parameters.
    pub fn neutral() -> Self {
        Self::default()
    }

    /// True if all five adjustments are effectively at their neutral defaults.
    pub fn is_neutral(&self) -> bool {
        let p = self.sanitized();
        p.brightness.abs() < EPSILON
            && p.exposure_ev.abs() < EPSILON
            && (p.saturation - 1.0).abs() < EPSILON
            && p.shadows.abs() < EPSILON
            && p.highlights.abs() < EPSILON
    }
}

impl EditParams {
    /// Clamp to valid domain ranges and guard against NaN/Infinity inputs from JS.
    pub fn sanitized(self) -> Self {
        let finite_or = |val: f32, fallback: f32| if val.is_finite() { val } else { fallback };
        Self {
            brightness: finite_or(self.brightness, 0.0).clamp(-MAX_BRIGHTNESS, MAX_BRIGHTNESS),
            exposure_ev: finite_or(self.exposure_ev, 0.0).clamp(-3.0, 3.0),
            saturation: finite_or(self.saturation, 1.0).clamp(0.0, 2.0),
            shadows: finite_or(self.shadows, 0.0).clamp(-1.0, 1.0),
            highlights: finite_or(self.highlights, 0.0).clamp(-1.0, 1.0),
        }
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
    if params.is_neutral() {
        dst_linear
            .as_slice_mut()
            .copy_from_slice(src_linear.as_slice());
        return Ok(());
    }

    let exposure_gain = 2.0_f32.powf(params.exposure_ev);
    let has_shadow_or_highlight =
        params.shadows.abs() >= EPSILON || params.highlights.abs() >= EPSILON;
    let has_brightness = params.brightness.abs() >= EPSILON;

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

            // Use perceptual sqrt-luminance [0..1] so masks target true visual shadows/highlights
            let perc_luma = norm_luma.sqrt();
            let inv_perc = 1.0 - perc_luma;
            let shadow_weight = inv_perc * inv_perc * inv_perc;
            let highlight_weight = perc_luma * perc_luma * perc_luma;

            // Shadows: gentle stop-based gain + subtle black-toe lift (avoids black crush & haloing)
            let shadow_gain = 2.0_f32.powf(params.shadows * SHADOW_MAX_STOPS * shadow_weight);
            let shadow_toe = params.shadows.max(0.0) * SHADOW_TOE_LIFT * shadow_weight;
            let after_shadow_luma = raw_luma * shadow_gain + shadow_toe;

            // Highlights: restrained delta + monotonic recovery of over-unity linear headroom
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

        // 3. Brightness: restrained midtone-weighted lift/darken protecting black & white endpoints
        if has_brightness {
            let luma_b = (LUMA_R * r + LUMA_G * g + LUMA_B * b).clamp(0.0, 1.0);
            let midtone_weight = (0.04 + 0.96 * luma_b.sqrt()) * (1.0 - 0.35 * luma_b);
            let b_delta = params.brightness * midtone_weight;
            r = (r + b_delta).max(0.0);
            g = (g + b_delta).max(0.0);
            b = (b + b_delta).max(0.0);
        }

        // 4. Saturation (linear interpolation against updated Rec. 709 luminance)
        let luma_after = LUMA_R * r + LUMA_G * g + LUMA_B * b;
        r = (luma_after + params.saturation * (r - luma_after)).clamp(0.0, 1.0);
        g = (luma_after + params.saturation * (g - luma_after)).clamp(0.0, 1.0);
        b = (luma_after + params.saturation * (b - luma_after)).clamp(0.0, 1.0);

        dst_px[0] = r;
        dst_px[1] = g;
        dst_px[2] = b;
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

        // +1 EV pushes 0.75 -> 1.5; -1.0 highlights recovers it below 1.0 without dulling to mid-gray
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
        // Black (0.0), dark shadow (0.05), mid-gray (0.216)
        let src = Image::<f32, 3>::new(
            size,
            vec![0.0, 0.0, 0.0, 0.05, 0.05, 0.05, 0.216, 0.216, 0.216],
        )?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        // Max brightness (+0.15) keeps pure black nearly black (< 0.01 linear)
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

        // Min shadows (-1.0) deepens dark shadows without crushing them to 0.0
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
    fn nan_params_are_sanitized_safely() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 1,
            height: 1,
        };
        let src = Image::<f32, 3>::new(size, vec![0.4, 0.4, 0.4])?;
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0)?;

        let bad = EditParams::new(f32::NAN, f32::INFINITY, f32::NAN, f32::NEG_INFINITY, 0.0);
        apply_basic_adjustments(&src, &mut dst, bad)?;
        for &ch in dst.as_slice() {
            assert!(ch.is_finite());
        }
        Ok(())
    }
}
