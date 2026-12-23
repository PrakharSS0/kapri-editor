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

/// Resolution-independent Crop, Freeform Polygon Mask/Crop, Central Rotation, and 3D Translation parameters.
/// `translate_z` controls zoom: positive values zoom in, negative values zoom out.
#[wasm_bindgen]
#[derive(Clone, Debug, PartialEq)]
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
    /// Closed polygon vertices `[x, y]` normalized in `[0.0, 1.0]` of the uncropped frame
    free_crop_points: Vec<[f32; 2]>,
    /// `false` = keep pixels inside polygon (Original); `true` = keep pixels outside polygon (Inverted)
    free_crop_invert: bool,
    /// When `true` and `!free_crop_invert`, trims output dimensions tightly to the polygon's bounding box
    free_crop_trim_bounds: bool,
    /// Optional normalized `[x, y, w, h]` post-affine trim bounds from an active Cutout ("Trim Bounds to Subject")
    subject_trim_bounds: Option<[f32; 4]>,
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
            free_crop_points: Vec::new(),
            free_crop_invert: false,
            free_crop_trim_bounds: false,
            subject_trim_bounds: None,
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
            free_crop_points: Vec::new(),
            free_crop_invert: false,
            free_crop_trim_bounds: false,
            subject_trim_bounds: None,
        }
        .sanitized()
    }

    /// Attach normalized `[x, y, w, h]` post-affine subject trim bounds when Cutout "Trim to Subject" is active.
    pub fn set_subject_trim_bounds(&mut self, bx: f32, by: f32, bw: f32, bh: f32) {
        if bx.is_finite()
            && by.is_finite()
            && bw.is_finite()
            && bh.is_finite()
            && bw > 0.0
            && bh > 0.0
        {
            let x = bx.clamp(0.0, 1.0 - MIN_CROP_FRACTION);
            let y = by.clamp(0.0, 1.0 - MIN_CROP_FRACTION);
            let w = bw.clamp(MIN_CROP_FRACTION, 1.0 - x);
            let h = bh.clamp(MIN_CROP_FRACTION, 1.0 - y);
            self.subject_trim_bounds = Some([x, y, w, h]);
        } else {
            self.subject_trim_bounds = None;
        }
    }

    /// Attach a closed freeform pen polygon (`xy_pairs` = `[x0, y0, x1, y1, ...]` in `[0.0, 1.0]`).
    /// Requires at least 3 finite `(x, y)` vertices to activate.
    pub fn set_free_crop_polygon(
        &mut self,
        xy_pairs: &[f32],
        invert_mask: bool,
        trim_to_bounds: bool,
    ) {
        let mut pts = Vec::with_capacity(xy_pairs.len() / 2);
        for &[px, py] in xy_pairs.as_chunks::<2>().0 {
            if px.is_finite() && py.is_finite() {
                pts.push([px.clamp(0.0, 1.0), py.clamp(0.0, 1.0)]);
            }
        }
        if pts.len() >= 3 {
            self.free_crop_points = pts;
            self.free_crop_invert = invert_mask;
            self.free_crop_trim_bounds = trim_to_bounds;
        } else {
            self.free_crop_points.clear();
            self.free_crop_invert = false;
            self.free_crop_trim_bounds = false;
        }
    }

    /// Returns identity (uncropped, unmasked, unrotated, untranslated) geometric parameters.
    pub fn neutral() -> Self {
        Self::default()
    }

    /// True if no crop, polygon mask, rotation, or translation is active.
    pub fn is_neutral(&self) -> bool {
        let p = self.clone().sanitized();
        !p.has_crop_box() && !p.has_affine_motion() && !p.has_polygon_mask()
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

        let sanitized_pts: Vec<[f32; 2]> = self
            .free_crop_points
            .into_iter()
            .filter(|pt| pt[0].is_finite() && pt[1].is_finite())
            .map(|pt| [pt[0].clamp(0.0, 1.0), pt[1].clamp(0.0, 1.0)])
            .collect();
        let valid_poly = sanitized_pts.len() >= 3;

        Self {
            crop_x: x,
            crop_y: y,
            crop_w: w,
            crop_h: h,
            rotation_deg: finite_or(self.rotation_deg, 0.0).clamp(-180.0, 180.0),
            translate_x: finite_or(self.translate_x, 0.0).clamp(-1.0, 1.0),
            translate_y: finite_or(self.translate_y, 0.0).clamp(-1.0, 1.0),
            translate_z: finite_or(self.translate_z, 0.0).clamp(-1.0, 1.0),
            free_crop_points: if valid_poly {
                sanitized_pts
            } else {
                Vec::new()
            },
            free_crop_invert: if valid_poly {
                self.free_crop_invert
            } else {
                false
            },
            free_crop_trim_bounds: if valid_poly {
                self.free_crop_trim_bounds
            } else {
                false
            },
            subject_trim_bounds: self.subject_trim_bounds.map(|[bx, by, bw, bh]| {
                let sx = finite_or(bx, 0.0).clamp(0.0, 1.0 - MIN_CROP_FRACTION);
                let sy = finite_or(by, 0.0).clamp(0.0, 1.0 - MIN_CROP_FRACTION);
                let sw = finite_or(bw, 1.0).clamp(MIN_CROP_FRACTION, 1.0 - sx);
                let sh = finite_or(bh, 1.0).clamp(MIN_CROP_FRACTION, 1.0 - sy);
                [sx, sy, sw, sh]
            }),
        }
    }

    /// True when a closed freeform polygon with at least 3 vertices is active.
    pub fn has_polygon_mask(&self) -> bool {
        self.free_crop_points.len() >= 3
    }

    /// True when inverted ("outside") free-crop masking is selected.
    pub fn is_polygon_inverted(&self) -> bool {
        self.free_crop_invert
    }

    /// Normalized `[x, y]` vertices of the freeform polygon in `[0.0, 1.0]`.
    pub fn polygon_points(&self) -> &[[f32; 2]] {
        &self.free_crop_points
    }

    /// Computes the effective normalized `[x, y, w, h]` output window, intersecting with the
    /// freeform polygon's axis-aligned bounding box (when `free_crop_trim_bounds && !free_crop_invert`)
    /// and any active Cutout `subject_trim_bounds`.
    pub fn effective_crop_box(&self) -> (f32, f32, f32, f32) {
        let finite_or = |val: f32, fallback: f32| if val.is_finite() { val } else { fallback };

        let mut left = finite_or(self.crop_x, 0.0).clamp(0.0, 1.0 - MIN_CROP_FRACTION);
        let mut top = finite_or(self.crop_y, 0.0).clamp(0.0, 1.0 - MIN_CROP_FRACTION);
        let base_w = finite_or(self.crop_w, 1.0).clamp(MIN_CROP_FRACTION, 1.0 - left);
        let base_h = finite_or(self.crop_h, 1.0).clamp(MIN_CROP_FRACTION, 1.0 - top);
        let mut right = left + base_w;
        let mut bottom = top + base_h;

        if self.has_polygon_mask() && !self.free_crop_invert && self.free_crop_trim_bounds {
            let mut min_x = 1.0_f32;
            let mut max_x = 0.0_f32;
            let mut min_y = 1.0_f32;
            let mut max_y = 0.0_f32;
            for &[px, py] in &self.free_crop_points {
                let cx = finite_or(px, 0.0).clamp(0.0, 1.0);
                let cy = finite_or(py, 0.0).clamp(0.0, 1.0);
                min_x = min_x.min(cx);
                max_x = max_x.max(cx);
                min_y = min_y.min(cy);
                max_y = max_y.max(cy);
            }
            left = left.max(min_x);
            top = top.max(min_y);
            right = right.min(max_x);
            bottom = bottom.min(max_y);
        }

        if let Some([sx, sy, sw, sh]) = self.subject_trim_bounds {
            let cx = finite_or(sx, 0.0).clamp(0.0, 1.0);
            let cy = finite_or(sy, 0.0).clamp(0.0, 1.0);
            let cw = finite_or(sw, 1.0).clamp(0.0, 1.0 - cx);
            let ch = finite_or(sh, 1.0).clamp(0.0, 1.0 - cy);
            left = left.max(cx);
            top = top.max(cy);
            right = right.min(cx + cw);
            bottom = bottom.min(cy + ch);
        }

        let eff_left = left.clamp(0.0, 1.0 - MIN_CROP_FRACTION);
        let eff_top = top.clamp(0.0, 1.0 - MIN_CROP_FRACTION);
        let eff_w = (right - eff_left).clamp(MIN_CROP_FRACTION, 1.0 - eff_left);
        let eff_h = (bottom - eff_top).clamp(MIN_CROP_FRACTION, 1.0 - eff_top);

        (eff_left, eff_top, eff_w, eff_h)
    }

    /// True when the effective crop rectangle is smaller than the full `[0, 0, 1, 1]` frame.
    pub fn has_crop_box(&self) -> bool {
        let (ex, ey, ew, eh) = self.effective_crop_box();
        ex.abs() > EPSILON
            || ey.abs() > EPSILON
            || (ew - 1.0).abs() > EPSILON
            || (eh - 1.0).abs() > EPSILON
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
        let src_w = src_size.width.max(1);
        let src_h = src_size.height.max(1);

        if !self.has_crop_box() {
            return PixelCropRect {
                x: 0,
                y: 0,
                width: src_w,
                height: src_h,
            };
        }

        let (ex, ey, ew, eh) = self.effective_crop_box();
        let x = ((ex * src_w as f32).round() as usize).min(src_w - 1);
        let y = ((ey * src_h as f32).round() as usize).min(src_h - 1);
        let max_w = src_w - x;
        let max_h = src_h - y;

        let width = ((ew * src_w as f32).round() as usize).clamp(1, max_w);
        let height = ((eh * src_h as f32).round() as usize).clamp(1, max_h);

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
        let w_f = src_size.width as f32;
        let h_f = src_size.height as f32;

        let cx = (w_f as f64 - 1.0) * 0.5;
        let cy = (h_f as f64 - 1.0) * 0.5;

        let scale = 2.0_f64.powf(self.translate_z.clamp(-1.0, 1.0) as f64);

        // Evaluate trig in f64 and snap near-zero cardinal values (±90°, ±180°) to exact 0.0
        // so inverse-mapped border coordinates never dip to -6e-17 (< 0.0) in Kornia's span check.
        let rad = (-self.rotation_deg.clamp(-180.0, 180.0) as f64).to_radians();
        let (raw_sin, raw_cos) = rad.sin_cos();
        let sin_a = if raw_sin.abs() < 1e-12 { 0.0 } else { raw_sin };
        let cos_a = if raw_cos.abs() < 1e-12 { 0.0 } else { raw_cos };

        let alpha_f64 = scale * cos_a;
        let beta_f64 = scale * sin_a;

        let rot_tx = ((1.0 - alpha_f64) * cx - beta_f64 * cy) as f32;
        let rot_ty = (beta_f64 * cx + (1.0 - alpha_f64) * cy) as f32;

        let tx_px = self.translate_x.clamp(-1.0, 1.0) * w_f;
        let ty_px = self.translate_y.clamp(-1.0, 1.0) * h_f;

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

/// Reusable per-row scratch memory for zero-allocation 60 FPS anti-aliased polygon masking.
#[derive(Default)]
pub struct PolygonMaskScratch {
    row_cov: Vec<f32>,
    intersections: Vec<f32>,
    scaled_pts: Vec<[f32; 2]>,
}

impl PolygonMaskScratch {
    pub fn new() -> Self {
        Self::default()
    }
}

/// Rasterizes an analytical horizontal × 4x vertical supersampled even-odd polygon mask
/// onto `alpha` (`[0.0, 1.0]`), multiplying existing pixel opacity by either the inside
/// coverage (`!crop.is_polygon_inverted()`) or inverted outside coverage (`crop.is_polygon_inverted()`).
pub fn apply_polygon_mask(
    alpha: &mut Image<f32, 1>,
    crop: &CropParams,
    src_size: ImageSize,
    rect: PixelCropRect,
    scratch: &mut PolygonMaskScratch,
) {
    let pts = crop.polygon_points();
    if pts.len() < 3 {
        return;
    }

    let out_w = alpha.cols();
    let out_h = alpha.rows();
    if out_w == 0 || out_h == 0 {
        return;
    }

    let src_w_f = src_size.width.max(1) as f32;
    let src_h_f = src_size.height.max(1) as f32;
    let offset_x = rect.x as f32;
    let offset_y = rect.y as f32;

    scratch.scaled_pts.clear();
    scratch.scaled_pts.reserve(pts.len());
    for &[nx, ny] in pts {
        scratch.scaled_pts.push([
            nx.clamp(0.0, 1.0) * src_w_f - offset_x,
            ny.clamp(0.0, 1.0) * src_h_f - offset_y,
        ]);
    }

    if scratch.row_cov.len() < out_w {
        scratch.row_cov.resize(out_w, 0.0);
    }

    let out_w_f = out_w as f32;
    let invert = crop.is_polygon_inverted();
    let n = scratch.scaled_pts.len();
    let alpha_slice = alpha.as_slice_mut();

    for y in 0..out_h {
        let row_cov = &mut scratch.row_cov[..out_w];
        row_cov.fill(0.0);

        for sub in 0..4 {
            let scan_y = (y as f32) + ((sub as f32) + 0.5) * 0.25;
            scratch.intersections.clear();

            for i in 0..n {
                let p0 = scratch.scaled_pts[i];
                let p1 = scratch.scaled_pts[(i + 1) % n];
                if (p0[1] <= scan_y && p1[1] > scan_y) || (p1[1] <= scan_y && p0[1] > scan_y) {
                    let t = (scan_y - p0[1]) / (p1[1] - p0[1]);
                    scratch.intersections.push(p0[0] + t * (p1[0] - p0[0]));
                }
            }

            scratch.intersections.sort_by(|a, b| a.total_cmp(b));

            for &[p_start, p_end] in scratch.intersections.as_chunks::<2>().0 {
                let x_start = p_start.clamp(0.0, out_w_f);
                let x_end = p_end.clamp(0.0, out_w_f);
                if x_end <= x_start {
                    continue;
                }

                let ix0 = x_start.floor() as usize;
                let ix1 = x_end.floor() as usize;
                if ix0 == ix1 {
                    row_cov[ix0] += (x_end - x_start) * 0.25;
                } else {
                    row_cov[ix0] += ((ix0 + 1) as f32 - x_start) * 0.25;
                    let span_end = ix1.min(out_w);
                    for cov in &mut row_cov[(ix0 + 1)..span_end] {
                        *cov += 0.25;
                    }
                    if ix1 < out_w {
                        row_cov[ix1] += (x_end - (ix1 as f32)) * 0.25;
                    }
                }
            }
        }

        let alpha_row = &mut alpha_slice[(y * out_w)..((y + 1) * out_w)];
        if invert {
            for (a, &cov) in alpha_row.iter_mut().zip(row_cov.iter()) {
                *a *= (1.0 - cov).clamp(0.0, 1.0);
            }
        } else {
            for (a, &cov) in alpha_row.iter_mut().zip(row_cov.iter()) {
                *a *= cov.clamp(0.0, 1.0);
            }
        }
    }
}

/// Applies Crop + Central Rotation + Planar/Z Translation to any `C`-channel `f32` Kornia image.
///
/// - Uses fast SIMD/memcpy [`crop_image`] when only axis-aligned cropping is active.
/// - Uses single-pass bilinear [`warp_affine`] when rotation, planar translation, or Z-zoom is active.
pub fn apply_geometric_transform<const C: usize>(
    src: &Image<f32, C>,
    dst: &mut Image<f32, C>,
    crop: &CropParams,
) -> Result<(), ImageError> {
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
        apply_geometric_transform(&src, &mut dst, &crop)?;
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
        apply_geometric_transform(&src, &mut dst, &crop)?;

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
        apply_geometric_transform(&src, &mut dst, &crop)?;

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
        apply_geometric_transform(&src, &mut zoomed_in, &zoom_in_crop)?;
        assert!((zoomed_in.as_slice()[0] - 1.0).abs() < 1e-4);
        assert!((zoomed_in.as_slice()[2 * 5 + 2] - 4.0).abs() < 1e-4);

        // Zoom out 0.5x (translate_z = -1.0): outer corners fall outside source -> 0.0, center remains 4.0
        let mut zoomed_out = Image::<f32, 1>::from_size_val(size, 0.0)?;
        let zoom_out_crop = CropParams::new(0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 0.0, -1.0);
        apply_geometric_transform(&src, &mut zoomed_out, &zoom_out_crop)?;
        assert!((zoomed_out.as_slice()[0] - 0.0).abs() < 1e-4);
        assert!((zoomed_out.as_slice()[2 * 5 + 2] - 4.0).abs() < 1e-4);
        Ok(())
    }

    #[test]
    fn polygon_mask_inside_and_inverted_outside_with_trim_bounds() -> Result<(), ImageError> {
        let src_size = ImageSize {
            width: 4,
            height: 4,
        };
        let square_poly = [0.25, 0.25, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75];

        // 1. Inside mask without trimming bounds: full 4x4, center 2x2 = 1.0, outer 12 px = 0.0
        let mut crop_inside_mask = CropParams::neutral();
        crop_inside_mask.set_free_crop_polygon(&square_poly, false, false);
        assert!(!crop_inside_mask.is_neutral());
        let rect_full = crop_inside_mask.resolve_pixel_rect(src_size);
        assert_eq!(
            rect_full,
            PixelCropRect {
                x: 0,
                y: 0,
                width: 4,
                height: 4
            }
        );

        let mut alpha = Image::<f32, 1>::from_size_val(src_size, 1.0)?;
        let mut scratch = PolygonMaskScratch::new();
        apply_polygon_mask(
            &mut alpha,
            &crop_inside_mask,
            src_size,
            rect_full,
            &mut scratch,
        );
        assert_eq!(
            alpha.as_slice(),
            &[
                0.0, 0.0, 0.0, 0.0, //
                0.0, 1.0, 1.0, 0.0, //
                0.0, 1.0, 1.0, 0.0, //
                0.0, 0.0, 0.0, 0.0,
            ]
        );

        // 2. Inverted (outside) mask: center 2x2 punched out to 0.0, outer 12 px = 1.0
        let mut crop_outside = CropParams::neutral();
        crop_outside.set_free_crop_polygon(&square_poly, true, true);
        let rect_outside = crop_outside.resolve_pixel_rect(src_size);
        assert_eq!(
            rect_outside,
            PixelCropRect {
                x: 0,
                y: 0,
                width: 4,
                height: 4
            }
        );

        let mut alpha_inv = Image::<f32, 1>::from_size_val(src_size, 1.0)?;
        apply_polygon_mask(
            &mut alpha_inv,
            &crop_outside,
            src_size,
            rect_outside,
            &mut scratch,
        );
        assert_eq!(
            alpha_inv.as_slice(),
            &[
                1.0, 1.0, 1.0, 1.0, //
                1.0, 0.0, 0.0, 1.0, //
                1.0, 0.0, 0.0, 1.0, //
                1.0, 1.0, 1.0, 1.0,
            ]
        );

        // 3. Inside crop with trim_to_bounds = true: trims output rect to 2x2 at (1, 1)
        let mut crop_trimmed = CropParams::neutral();
        crop_trimmed.set_free_crop_polygon(&square_poly, false, true);
        let rect_trimmed = crop_trimmed.resolve_pixel_rect(src_size);
        assert_eq!(
            rect_trimmed,
            PixelCropRect {
                x: 1,
                y: 1,
                width: 2,
                height: 2
            }
        );

        let mut alpha_trimmed = Image::<f32, 1>::from_size_val(rect_trimmed.size(), 1.0)?;
        apply_polygon_mask(
            &mut alpha_trimmed,
            &crop_trimmed,
            src_size,
            rect_trimmed,
            &mut scratch,
        );
        assert_eq!(alpha_trimmed.as_slice(), &[1.0, 1.0, 1.0, 1.0]);
        Ok(())
    }
}
