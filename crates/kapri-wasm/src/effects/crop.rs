//! Geometric Crop, Central Rotation & 3D Translation (X/Y/Z) powered by `kornia_imgproc::crop`
//! and `kornia_imgproc::warp`.
//!
//! Coordinates are stored normalized to `[0.0, 1.0]` / `[-1.0, 1.0]` so the `1280px` live preview
//! and full-resolution export produce identical framing at any sensor resolution.

use kornia_image::{Image, ImageError, ImageSize};
use kornia_imgproc::{crop::crop_image, interpolation::InterpolationMode, warp::warp_affine};
use wasm_bindgen::prelude::*;

const EPSILON: f32 = 1e-5;
const MIN_CROP_FRACTION: f32 = 0.01;

/// Resolution-independent Crop, Central Rotation, and 3D Translation parameters.
/// `translate_z` controls zoom: positive values zoom in, negative values zoom out.
#[wasm_bindgen]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CropParams {
    /// Normalized left edge of crop rectangle in [0.0, 1.0) (0.0 = full left)
    pub crop_x: f32,
    /// Normalized top edge of crop rectangle in [0.0, 1.0) (0.0 = full top)
    pub crop_y: f32,
    /// Normalized width of crop rectangle in (0.0, 1.0] (1.0 = full width)
    pub crop_w: f32,
    /// Normalized height of crop rectangle in (0.0, 1.0] (1.0 = full height)
    pub crop_h: f32,
    /// Clockwise rotation angle in degrees around the source image center in [-180.0, 180.0]
    pub rotation_deg: f32,
    /// Horizontal planar translation as a fraction of image width in [-1.0, 1.0] (+ = right)
    pub translate_x: f32,
    /// Vertical planar translation as a fraction of image height in [-1.0, 1.0] (+ = down)
    pub translate_y: f32,
    /// Z-axis translation controlling zoom in/out in [-1.0, 1.0] (0 = unchanged, + = zoom in)
    pub translate_z: f32,
}

impl Default for CropParams {
    fn default() -> Self {
        Self {
            crop_x: 0.0,
            crop_y: 0.0,
            crop_w: 1.0,
            crop_h: 1.0,
            rotation_deg: 0.0,
            translate_x: 0.0,
            translate_y: 0.0,
            translate_z: 0.0,
        }
    }
}

#[wasm_bindgen]
impl CropParams {
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(constructor)]
    pub fn new(
        crop_x: f32,
        crop_y: f32,
        crop_w: f32,
        crop_h: f32,
        rotation_deg: f32,
        translate_x: f32,
        translate_y: f32,
        translate_z: f32,
    ) -> Self {
        Self {
            crop_x,
            crop_y,
            crop_w,
            crop_h,
            rotation_deg,
            translate_x,
            translate_y,
            translate_z,
        }
        .sanitized()
    }

    /// Returns identity (uncropped, unrotated, untranslated) geometric parameters.
    pub fn neutral() -> Self {
        Self::default()
    }

    /// True if no crop, rotation, or translation is active.
    pub fn is_neutral(&self) -> bool {
        let p = self.sanitized();
        !p.has_crop_box() && !p.has_affine_motion()
    }
}

/// Concrete pixel crop window resolved against a specific `(src_width, src_height)` buffer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PixelCropRect {
    pub x: usize,
    pub y: usize,
    pub width: usize,
    pub height: usize,
}

impl PixelCropRect {
    pub fn size(&self) -> ImageSize {
        ImageSize {
            width: self.width,
            height: self.height,
        }
    }
}

impl CropParams {
    /// Sanitize NaN/Infinity inputs and enforce `0 <= x < x + w <= 1` and `0 <= y < y + h <= 1`.
    pub fn sanitized(self) -> Self {
        let finite_or = |val: f32, fallback: f32| if val.is_finite() { val } else { fallback };

        let x = finite_or(self.crop_x, 0.0).clamp(0.0, 1.0 - MIN_CROP_FRACTION);
        let y = finite_or(self.crop_y, 0.0).clamp(0.0, 1.0 - MIN_CROP_FRACTION);
        let w = finite_or(self.crop_w, 1.0).clamp(MIN_CROP_FRACTION, 1.0 - x);
        let h = finite_or(self.crop_h, 1.0).clamp(MIN_CROP_FRACTION, 1.0 - y);

        Self {
            crop_x: x,
            crop_y: y,
            crop_w: w,
            crop_h: h,
            rotation_deg: finite_or(self.rotation_deg, 0.0).clamp(-180.0, 180.0),
            translate_x: finite_or(self.translate_x, 0.0).clamp(-1.0, 1.0),
            translate_y: finite_or(self.translate_y, 0.0).clamp(-1.0, 1.0),
            translate_z: finite_or(self.translate_z, 0.0).clamp(-1.0, 1.0),
        }
    }

    /// True when the crop rectangle is smaller than the full `[0, 0, 1, 1]` frame.
    pub fn has_crop_box(&self) -> bool {
        self.crop_x.abs() > EPSILON
            || self.crop_y.abs() > EPSILON
            || (self.crop_w - 1.0).abs() > EPSILON
            || (self.crop_h - 1.0).abs() > EPSILON
    }

    /// True when central rotation, planar translation, or Z-axis zoom is non-zero.
    pub fn has_affine_motion(&self) -> bool {
        self.rotation_deg.abs() > EPSILON
            || self.translate_x.abs() > EPSILON
            || self.translate_y.abs() > EPSILON
            || self.translate_z.abs() > EPSILON
    }

    /// Resolve normalized crop bounds into safe `[1..=src_w]` / `[1..=src_h]` pixel coordinates.
    pub fn resolve_pixel_rect(&self, src_size: ImageSize) -> PixelCropRect {
        let p = self.sanitized();
        let src_w = src_size.width.max(1);
        let src_h = src_size.height.max(1);

        if !p.has_crop_box() {
            return PixelCropRect {
                x: 0,
                y: 0,
                width: src_w,
                height: src_h,
            };
        }

        let x = ((p.crop_x * src_w as f32).round() as usize).min(src_w - 1);
        let y = ((p.crop_y * src_h as f32).round() as usize).min(src_h - 1);
        let max_w = src_w - x;
        let max_h = src_h - y;

        let width = ((p.crop_w * src_w as f32).round() as usize).clamp(1, max_w);
        let height = ((p.crop_h * src_h as f32).round() as usize).clamp(1, max_h);

        PixelCropRect {
            x,
            y,
            width,
            height,
        }
    }

    /// Build the combined forward 2x3 affine matrix mapping source `(sx, sy)` -> cropped `(dx, dy)`:
    ///
    /// 1. Scale around source center by `2^translate_z` (`0.0 -> 1x`, `+1.0 -> 2x`, `-1.0 -> 0.5x`)
    /// 2. Rotate clockwise by `rotation_deg` around source center `((W - 1) / 2, (H - 1) / 2)`
    /// 3. Translate in the 2D image plane by `(translate_x * W, translate_y * H)`
    /// 4. Shift origin to the crop top-left corner `(-rect.x, -rect.y)`
    pub fn build_forward_affine_matrix(
        &self,
        src_size: ImageSize,
        rect: PixelCropRect,
    ) -> [f32; 6] {
        let p = self.sanitized();
        let w_f = src_size.width as f32;
        let h_f = src_size.height as f32;

        let cx = (w_f as f64 - 1.0) * 0.5;
        let cy = (h_f as f64 - 1.0) * 0.5;

        let scale = 2.0_f64.powf(p.translate_z as f64);

        // Evaluate trig in f64 and snap near-zero cardinal values (±90°, ±180°) to exact 0.0
        // so inverse-mapped border coordinates never dip to -6e-17 (< 0.0) in Kornia's span check.
        let rad = (-p.rotation_deg as f64).to_radians();
        let (raw_sin, raw_cos) = rad.sin_cos();
        let sin_a = if raw_sin.abs() < 1e-12 { 0.0 } else { raw_sin };
        let cos_a = if raw_cos.abs() < 1e-12 { 0.0 } else { raw_cos };

        let alpha_f64 = scale * cos_a;
        let beta_f64 = scale * sin_a;

        let rot_tx = ((1.0 - alpha_f64) * cx - beta_f64 * cy) as f32;
        let rot_ty = (beta_f64 * cx + (1.0 - alpha_f64) * cy) as f32;

        let tx_px = p.translate_x * w_f;
        let ty_px = p.translate_y * h_f;

        let alpha = alpha_f64 as f32;
        let beta = beta_f64 as f32;

        [
            alpha,
            beta,
            rot_tx + tx_px - (rect.x as f32),
            -beta,
            alpha,
            rot_ty + ty_px - (rect.y as f32),
        ]
    }
}

/// Applies Crop + Central Rotation + Planar/Z Translation to any `C`-channel `f32` Kornia image.
///
/// - Uses fast SIMD/memcpy [`crop_image`] when only axis-aligned cropping is active.
/// - Uses single-pass bilinear [`warp_affine`] when rotation, planar translation, or Z-zoom is active.
pub fn apply_geometric_transform<const C: usize>(
    src: &Image<f32, C>,
    dst: &mut Image<f32, C>,
    raw_crop: CropParams,
) -> Result<(), ImageError> {
    let crop = raw_crop.sanitized();
    let rect = crop.resolve_pixel_rect(src.size());

    if dst.size() != rect.size() {
        return Err(ImageError::InvalidImageSize(
            rect.width,
            rect.height,
            dst.cols(),
            dst.rows(),
        ));
    }

    if !crop.has_affine_motion() {
        if !crop.has_crop_box() {
            dst.as_slice_mut().copy_from_slice(src.as_slice());
            return Ok(());
        }
        return crop_image(src, dst, rect.x, rect.y);
    }

    let m = crop.build_forward_affine_matrix(src.size(), rect);
    warp_affine(src, dst, &m, InterpolationMode::Bilinear)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn axis_aligned_crop_extracts_exact_subregion() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 4,
            height: 4,
        };
        let data: Vec<f32> = (0..16).map(|v| v as f32).collect();
        let src = Image::<f32, 1>::new(size, data)?;

        // Center 2x2 crop: x=0.25, y=0.25, w=0.5, h=0.5 -> pixels (1,1), (2,1), (1,2), (2,2)
        let crop = CropParams::new(0.25, 0.25, 0.5, 0.5, 0.0, 0.0, 0.0, 0.0);
        let rect = crop.resolve_pixel_rect(size);
        assert_eq!(
            rect,
            PixelCropRect {
                x: 1,
                y: 1,
                width: 2,
                height: 2
            }
        );

        let mut dst = Image::<f32, 1>::from_size_val(rect.size(), 0.0)?;
        apply_geometric_transform(&src, &mut dst, crop)?;
        assert_eq!(dst.as_slice(), &[5.0, 6.0, 9.0, 10.0]);
        Ok(())
    }

    #[test]
    fn clockwise_90_deg_rotation_around_center_rotates_corners_cw() -> Result<(), ImageError> {
        // 2x2 image:
        // [1.0, 2.0]
        // [3.0, 4.0]
        // +90 deg CW around center (0.5, 0.5) should produce:
        // [3.0, 1.0]
        // [4.0, 2.0]
        let size = ImageSize {
            width: 2,
            height: 2,
        };
        let src = Image::<f32, 1>::new(size, vec![1.0, 2.0, 3.0, 4.0])?;
        let mut dst = Image::<f32, 1>::from_size_val(size, 0.0)?;

        let crop = CropParams::new(0.0, 0.0, 1.0, 1.0, 90.0, 0.0, 0.0, 0.0);
        apply_geometric_transform(&src, &mut dst, crop)?;

        let out = dst.as_slice();
        assert!((out[0] - 3.0).abs() < 1e-4);
        assert!((out[1] - 1.0).abs() < 1e-4);
        assert!((out[2] - 4.0).abs() < 1e-4);
        assert!((out[3] - 2.0).abs() < 1e-4);
        Ok(())
    }

    #[test]
    fn planar_translation_shifts_pixels_right_and_down() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 4,
            height: 2,
        };
        // Row 0: [1, 2, 3, 4], Row 1: [5, 6, 7, 8]
        let src = Image::<f32, 1>::new(size, vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0])?;
        let mut dst = Image::<f32, 1>::from_size_val(size, 0.0)?;

        // Shift right by +0.25 (+1 px) and down by +0.50 (+1 px)
        let crop = CropParams::new(0.0, 0.0, 1.0, 1.0, 0.0, 0.25, 0.50, 0.0);
        apply_geometric_transform(&src, &mut dst, crop)?;

        // Row 0 should be zero-filled; Row 1 should start with 0 then [1, 2, 3]
        assert_eq!(dst.as_slice(), &[0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 2.0, 3.0]);
        Ok(())
    }

    #[test]
    fn translate_z_zooms_in_and_out_around_center() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 5,
            height: 5,
        };
        // 5x5 grid with value = 1.0 inside center 3x3 ([1..=3, 1..=3]), 0.0 on 1px outer border
        let mut data = vec![0.0; 25];
        for y in 1..=3 {
            for x in 1..=3 {
                data[y * 5 + x] = 1.0;
            }
        }
        // Bright peak at exact center (2, 2)
        data[2 * 5 + 2] = 4.0;
        let src = Image::<f32, 1>::new(size, data)?;

        // Zoom in 2x (translate_z = +1.0): outer border (0, 0) now samples inner ring (1, 1) -> 1.0
        let mut zoomed_in = Image::<f32, 1>::from_size_val(size, 0.0)?;
        let zoom_in_crop = CropParams::new(0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0, 1.0);
        apply_geometric_transform(&src, &mut zoomed_in, zoom_in_crop)?;
        assert!((zoomed_in.as_slice()[0] - 1.0).abs() < 1e-4);
        assert!((zoomed_in.as_slice()[2 * 5 + 2] - 4.0).abs() < 1e-4);

        // Zoom out 0.5x (translate_z = -1.0): outer corners fall outside source -> 0.0, center remains 4.0
        let mut zoomed_out = Image::<f32, 1>::from_size_val(size, 0.0)?;
        let zoom_out_crop = CropParams::new(0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0, -1.0);
        apply_geometric_transform(&src, &mut zoomed_out, zoom_out_crop)?;
        assert!((zoomed_out.as_slice()[0] - 0.0).abs() < 1e-4);
        assert!((zoomed_out.as_slice()[2 * 5 + 2] - 4.0).abs() < 1e-4);
        Ok(())
    }
}
