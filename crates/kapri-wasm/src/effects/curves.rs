//! Perceptual sRGB Tone & Channel Curves (`Master RGB`, `Red`, `Green`, `Blue`)
//! with Fritsch–Carlson monotone cubic Hermite spline interpolation, pre-composed
//! stack LUT evaluation, pre-curve tonal probe sampling, and 256-bin RGB + Luma
//! histogram extraction powered by `kornia_imgproc::histogram::compute_histogram`.
//!
//! Reference:
//! F. N. Fritsch and R. E. Carlson, "Monotone Piecewise Cubic Interpolation",
//! SIAM Journal on Numerical Analysis, Vol. 17, No. 2 (1980), pp. 238–246.

use kornia_image::{Image, ImageError, ImageSize};
use kornia_imgproc::histogram::compute_histogram;
use wasm_bindgen::prelude::*;

/// Maximum number of control points permitted per curve channel.
pub const MAX_CURVE_POINTS: usize = 16;

/// Resolution of the pre-composed 1D `f32` lookup table per RGB channel.
pub const CURVES_LUT_SIZE: usize = 1024;

/// Number of intensity bins per histogram channel (`[0..=255]`).
pub const HISTOGRAM_BINS: usize = 256;

/// Total `u32` elements in a packed 4-channel histogram (`R`, `G`, `B`, `Luma`).
pub const PACKED_HISTOGRAM_LEN: usize = HISTOGRAM_BINS * 4;

/// Maximum edge dimension of the downsampled pre-curve sRGB probe buffer used for
/// zero-latency main-thread eyedropper tone sampling.
pub const MAX_PROBE_DIM: usize = 256;

/// Minimum horizontal separation between adjacent control points (`1 / 512`).
const MIN_POINT_DX: f32 = 1.0 / 512.0;
const NEUTRAL_EPSILON: f32 = 1e-5;
const SECANT_EPSILON: f32 = 1e-12;

/// Rec. 709 / sRGB perceptual luma weights on gamma-encoded sRGB `[0..255]` for UI histogram display.
const SRGB_LUMA_R: u32 = 54; // ~0.2126 * 256
const SRGB_LUMA_G: u32 = 183; // ~0.7152 * 256
const SRGB_LUMA_B: u32 = 19; // ~0.0722 * 256

/// Sanitize and sort raw flat `[x0, y0, x1, y1, ...]` control point coordinates into
/// a valid strictly-increasing-`x` list of `[x, y]` points in `[0.0, 1.0]`.
pub fn sanitize_curve_points(raw_flat: &[f32]) -> Vec<[f32; 2]> {
    let mut pts: Vec<[f32; 2]> = Vec::with_capacity(MAX_CURVE_POINTS);
    for &[px, py] in raw_flat.as_chunks::<2>().0 {
        if pts.len() >= MAX_CURVE_POINTS {
            break;
        }
        if px.is_finite() && py.is_finite() {
            pts.push([px.clamp(0.0, 1.0), py.clamp(0.0, 1.0)]);
        }
    }

    if pts.is_empty() {
        return vec![[0.0, 0.0], [1.0, 1.0]];
    }

    // Sort ascending by input X coordinate
    pts.sort_by(|a, b| a[0].total_cmp(&b[0]));

    // Enforce minimum horizontal separation so secant intervals never divide by zero
    let mut dedup: Vec<[f32; 2]> = Vec::with_capacity(pts.len());
    for pt in pts {
        if let Some(last) = dedup.last_mut() {
            if (pt[0] - last[0]).abs() < MIN_POINT_DX {
                // Keep the later point's Y value at the anchored X position
                last[1] = pt[1];
                continue;
            }
        }
        dedup.push(pt);
    }

    if dedup.len() == 1 {
        let y = dedup[0][1];
        return vec![[0.0, y], [1.0, y]];
    }

    dedup
}

/// True when a sanitized control-point list represents the identity diagonal `(0,0) -> (1,1)`.
#[inline]
pub fn is_channel_points_neutral(pts: &[[f32; 2]]) -> bool {
    pts.len() == 2
        && pts[0][0].abs() <= NEUTRAL_EPSILON
        && pts[0][1].abs() <= NEUTRAL_EPSILON
        && (pts[1][0] - 1.0).abs() <= NEUTRAL_EPSILON
        && (pts[1][1] - 1.0).abs() <= NEUTRAL_EPSILON
}

fn flatten_points(pts: &[[f32; 2]]) -> Vec<f32> {
    let mut flat = Vec::with_capacity(pts.len() * 2);
    for &[x, y] in pts {
        flat.push(x);
        flat.push(y);
    }
    flat
}

/// Non-destructive control-point curves for Master (`RGB`), `Red`, `Green`, and `Blue` channels.
#[wasm_bindgen]
#[derive(Clone, Debug, PartialEq)]
pub struct CurvesParams {
    master: Vec<[f32; 2]>,
    red: Vec<[f32; 2]>,
    green: Vec<[f32; 2]>,
    blue: Vec<[f32; 2]>,
}

impl Default for CurvesParams {
    fn default() -> Self {
        let diag = vec![[0.0, 0.0], [1.0, 1.0]];
        Self {
            master: diag.clone(),
            red: diag.clone(),
            green: diag.clone(),
            blue: diag,
        }
    }
}

#[wasm_bindgen]
impl CurvesParams {
    /// Construct sanitized 4-channel tone curves from flat `[x0, y0, x1, y1, ...]` slices.
    #[wasm_bindgen(constructor)]
    pub fn new(master_xy: &[f32], red_xy: &[f32], green_xy: &[f32], blue_xy: &[f32]) -> Self {
        Self {
            master: sanitize_curve_points(master_xy),
            red: sanitize_curve_points(red_xy),
            green: sanitize_curve_points(green_xy),
            blue: sanitize_curve_points(blue_xy),
        }
    }

    /// Neutral 45-degree diagonal curves across all four channels.
    pub fn neutral() -> Self {
        Self::default()
    }

    /// True if Master, Red, Green, and Blue curves are all at their 2-point identity diagonal.
    pub fn is_neutral(&self) -> bool {
        is_channel_points_neutral(&self.master)
            && is_channel_points_neutral(&self.red)
            && is_channel_points_neutral(&self.green)
            && is_channel_points_neutral(&self.blue)
    }

    pub fn master_points_flat(&self) -> Vec<f32> {
        flatten_points(&self.master)
    }

    pub fn red_points_flat(&self) -> Vec<f32> {
        flatten_points(&self.red)
    }

    pub fn green_points_flat(&self) -> Vec<f32> {
        flatten_points(&self.green)
    }

    pub fn blue_points_flat(&self) -> Vec<f32> {
        flatten_points(&self.blue)
    }
}

impl CurvesParams {
    pub fn master_points(&self) -> &[[f32; 2]] {
        &self.master
    }

    pub fn red_points(&self) -> &[[f32; 2]] {
        &self.red
    }

    pub fn green_points(&self) -> &[[f32; 2]] {
        &self.green
    }

    pub fn blue_points(&self) -> &[[f32; 2]] {
        &self.blue
    }
}

/// Compute Fritsch–Carlson monotone cubic Hermite tangents for sorted control points (`n >= 2`).
fn compute_monotone_tangents(pts: &[[f32; 2]]) -> ([f32; MAX_CURVE_POINTS], usize) {
    let n = pts.len().min(MAX_CURVE_POINTS);
    let mut m = [0.0_f32; MAX_CURVE_POINTS];
    if n < 2 {
        return (m, n);
    }

    let mut h = [0.0_f32; MAX_CURVE_POINTS];
    let mut delta = [0.0_f32; MAX_CURVE_POINTS];
    for k in 0..(n - 1) {
        let dx = (pts[k + 1][0] - pts[k][0]).max(MIN_POINT_DX);
        h[k] = dx;
        delta[k] = (pts[k + 1][1] - pts[k][1]) / dx;
    }

    if n == 2 {
        m[0] = delta[0];
        m[1] = delta[0];
        return (m, n);
    }

    // Interior tangents via Brodlie / Fritsch–Carlson weighted harmonic mean
    for k in 1..(n - 1) {
        let d0 = delta[k - 1];
        let d1 = delta[k];
        if d0 * d1 <= 0.0 || d0.abs() <= SECANT_EPSILON || d1.abs() <= SECANT_EPSILON {
            m[k] = 0.0;
        } else {
            let w1 = 2.0 * h[k] + h[k - 1];
            let w2 = h[k] + 2.0 * h[k - 1];
            m[k] = (w1 + w2) / (w1 / d0 + w2 / d1);
        }
    }

    // One-sided 3-point endpoint tangents with monotonicity clamp
    let mut m0 = ((2.0 * h[0] + h[1]) * delta[0] - h[0] * delta[1]) / (h[0] + h[1]);
    if m0 * delta[0] <= 0.0 {
        m0 = 0.0;
    } else if delta[0] * delta[1] < 0.0 && m0.abs() > 3.0 * delta[0].abs() {
        m0 = 3.0 * delta[0];
    }
    m[0] = m0;

    let last = n - 1;
    let h_last = h[last - 1];
    let h_prev = h[last - 2];
    let d_last = delta[last - 1];
    let d_prev = delta[last - 2];
    let mut mn = ((2.0 * h_last + h_prev) * d_last - h_last * d_prev) / (h_last + h_prev);
    if mn * d_last <= 0.0 {
        mn = 0.0;
    } else if d_last * d_prev < 0.0 && mn.abs() > 3.0 * d_last.abs() {
        mn = 3.0 * d_last;
    }
    m[last] = mn;

    // Fritsch–Carlson radius-3 monotonicity circle constraint per interval
    for k in 0..(n - 1) {
        let dk = delta[k];
        if dk.abs() <= SECANT_EPSILON {
            m[k] = 0.0;
            m[k + 1] = 0.0;
        } else {
            let alpha = m[k] / dk;
            let beta = m[k + 1] / dk;
            let norm_sq = alpha * alpha + beta * beta;
            if norm_sq > 9.0 {
                let tau = 3.0 / norm_sq.sqrt();
                m[k] = tau * alpha * dk;
                m[k + 1] = tau * beta * dk;
            }
        }
    }

    (m, n)
}

/// Evaluate a sanitized control-point curve at a single input `x` in `[0.0, 1.0]`.
pub fn evaluate_curve_at(
    pts: &[[f32; 2]],
    tangents: &[f32; MAX_CURVE_POINTS],
    n: usize,
    x: f32,
) -> f32 {
    if n == 0 {
        return x.clamp(0.0, 1.0);
    }
    if n == 1 || x <= pts[0][0] {
        return pts[0][1].clamp(0.0, 1.0);
    }
    if x >= pts[n - 1][0] {
        return pts[n - 1][1].clamp(0.0, 1.0);
    }

    // Locate interval [pts[k][0], pts[k + 1][0]] (n <= 16 so linear/binary scan is tiny)
    let mut k = 0usize;
    while k + 1 < n - 1 && x > pts[k + 1][0] {
        k += 1;
    }

    let x0 = pts[k][0];
    let x1 = pts[k + 1][0];
    let h = (x1 - x0).max(MIN_POINT_DX);
    let t = ((x - x0) / h).clamp(0.0, 1.0);
    let t2 = t * t;
    let t3 = t2 * t;

    let h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
    let h10 = t3 - 2.0 * t2 + t;
    let h01 = -2.0 * t3 + 3.0 * t2;
    let h11 = t3 - t2;

    let y =
        h00 * pts[k][1] + h10 * h * tangents[k] + h01 * pts[k + 1][1] + h11 * h * tangents[k + 1];
    y.clamp(0.0, 1.0)
}

/// Sample a single channel curve across `CURVES_LUT_SIZE` uniform `[0.0, 1.0]` grid positions.
pub fn build_single_channel_lut(pts: &[[f32; 2]]) -> [f32; CURVES_LUT_SIZE] {
    let mut lut = [0.0_f32; CURVES_LUT_SIZE];
    let inv_max = 1.0 / ((CURVES_LUT_SIZE - 1) as f32);

    if is_channel_points_neutral(pts) {
        for (i, slot) in lut.iter_mut().enumerate() {
            *slot = (i as f32) * inv_max;
        }
        return lut;
    }

    let (tangents, n) = compute_monotone_tangents(pts);
    let mut k = 0usize;

    for (i, slot) in lut.iter_mut().enumerate() {
        let x = (i as f32) * inv_max;
        if x <= pts[0][0] {
            *slot = pts[0][1].clamp(0.0, 1.0);
        } else if x >= pts[n - 1][0] {
            *slot = pts[n - 1][1].clamp(0.0, 1.0);
        } else {
            while k + 1 < n - 1 && x > pts[k + 1][0] {
                k += 1;
            }
            let x0 = pts[k][0];
            let h = (pts[k + 1][0] - x0).max(MIN_POINT_DX);
            let t = ((x - x0) / h).clamp(0.0, 1.0);
            let t2 = t * t;
            let t3 = t2 * t;

            let h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
            let h10 = t3 - 2.0 * t2 + t;
            let h01 = -2.0 * t3 + 3.0 * t2;
            let h11 = t3 - t2;

            let y = h00 * pts[k][1]
                + h10 * h * tangents[k]
                + h01 * pts[k + 1][1]
                + h11 * h * tangents[k + 1];
            *slot = y.clamp(0.0, 1.0);
        }
    }

    lut
}

#[inline]
fn sample_lut_linear(lut: &[f32; CURVES_LUT_SIZE], val: f32) -> f32 {
    let scaled = val.clamp(0.0, 1.0) * ((CURVES_LUT_SIZE - 1) as f32);
    let idx = scaled as usize;
    if idx >= CURVES_LUT_SIZE - 1 {
        lut[CURVES_LUT_SIZE - 1]
    } else {
        let frac = scaled - (idx as f32);
        let a = lut[idx];
        a + frac * (lut[idx + 1] - a)
    }
}

/// Pre-composed 3-channel `f32` lookup table (`LUT_c(x) = f_master(f_c(x))`).
pub struct ComposedCurvesLut {
    pub r: [f32; CURVES_LUT_SIZE],
    pub g: [f32; CURVES_LUT_SIZE],
    pub b: [f32; CURVES_LUT_SIZE],
}

impl ComposedCurvesLut {
    pub fn from_params(params: &CurvesParams) -> Self {
        let master_neutral = is_channel_points_neutral(&params.master);
        let master_lut = if master_neutral {
            None
        } else {
            Some(build_single_channel_lut(&params.master))
        };

        let compose = |ch_pts: &[[f32; 2]]| -> [f32; CURVES_LUT_SIZE] {
            let mut ch_lut = build_single_channel_lut(ch_pts);
            if let Some(ref m_lut) = master_lut {
                for val in &mut ch_lut {
                    *val = sample_lut_linear(m_lut, *val);
                }
            }
            ch_lut
        };

        Self {
            r: compose(&params.red),
            g: compose(&params.green),
            b: compose(&params.blue),
        }
    }
}

/// Apply 4-channel (`Master RGB` + `R`, `G`, `B`) tone curves in-place on a gamma-encoded
/// `f32` sRGB buffer (`Image<f32, 3>`). Short-circuits immediately when `curves.is_neutral()`.
pub fn apply_curves_srgb(srgb_img: &mut Image<f32, 3>, curves: &CurvesParams) {
    if curves.is_neutral() {
        return;
    }

    let lut = ComposedCurvesLut::from_params(curves);
    let (pixels, _) = srgb_img.as_slice_mut().as_chunks_mut::<3>();
    for px in pixels {
        px[0] = sample_lut_linear(&lut.r, px[0]);
        px[1] = sample_lut_linear(&lut.g, px[1]);
        px[2] = sample_lut_linear(&lut.b, px[2]);
    }
}

/// Pre-allocated scratch buffers for preview-tier pre-curve histogram & eyedropper probe extraction.
///
/// Never allocated on the full-resolution export buffer so exports pay zero overhead.
pub struct CurvesPreviewStats {
    probe_rgb8: Vec<u8>,
    probe_width: usize,
    probe_height: usize,
    ch_r: Option<Image<u8, 1>>,
    ch_g: Option<Image<u8, 1>>,
    ch_b: Option<Image<u8, 1>>,
    ch_luma: Option<Image<u8, 1>>,
    hist_usize_scratch: [usize; HISTOGRAM_BINS],
    /// Packed `[R(0..256), G(0..256), B(0..256), Luma(0..256)]` counts.
    packed_histogram: [u32; PACKED_HISTOGRAM_LEN],
}

impl Default for CurvesPreviewStats {
    fn default() -> Self {
        Self::new()
    }
}

impl CurvesPreviewStats {
    pub fn new() -> Self {
        Self {
            probe_rgb8: Vec::new(),
            probe_width: 0,
            probe_height: 0,
            ch_r: None,
            ch_g: None,
            ch_b: None,
            ch_luma: None,
            hist_usize_scratch: [0usize; HISTOGRAM_BINS],
            packed_histogram: [0u32; PACKED_HISTOGRAM_LEN],
        }
    }

    fn ensure_probe_size(&mut self, probe_size: ImageSize) -> Result<(), ImageError> {
        let w = probe_size.width;
        let h = probe_size.height;
        if self.probe_width != w || self.probe_height != h || self.ch_r.is_none() {
            self.probe_width = w;
            self.probe_height = h;
            self.probe_rgb8.resize(w * h * 3, 0);
            self.ch_r = Some(Image::<u8, 1>::from_size_val(probe_size, 0)?);
            self.ch_g = Some(Image::<u8, 1>::from_size_val(probe_size, 0)?);
            self.ch_b = Some(Image::<u8, 1>::from_size_val(probe_size, 0)?);
            self.ch_luma = Some(Image::<u8, 1>::from_size_val(probe_size, 0)?);
        }
        Ok(())
    }

    /// Capture a downsampled (`<= 256px` max edge) pre-curve `RGB8` probe grid from `pre_curve_srgb`
    /// and compute 256-bin `R`, `G`, `B`, and `Luma` histograms via `kornia_imgproc::histogram::compute_histogram`.
    pub fn update_from_pre_curve_srgb(
        &mut self,
        pre_curve_srgb: &Image<f32, 3>,
    ) -> Result<(), ImageError> {
        let src_w = pre_curve_srgb.width();
        let src_h = pre_curve_srgb.height();
        if src_w == 0 || src_h == 0 {
            return Ok(());
        }

        let max_edge = src_w.max(src_h);
        let (probe_w, probe_h) = if max_edge <= MAX_PROBE_DIM {
            (src_w, src_h)
        } else {
            let scale = (MAX_PROBE_DIM as f32) / (max_edge as f32);
            (
                ((src_w as f32 * scale).round() as usize).max(1),
                ((src_h as f32 * scale).round() as usize).max(1),
            )
        };

        let probe_size = ImageSize {
            width: probe_w,
            height: probe_h,
        };
        self.ensure_probe_size(probe_size)?;

        let src_slice = pre_curve_srgb.as_slice();
        if let (
            Some(ref mut img_r),
            Some(ref mut img_g),
            Some(ref mut img_b),
            Some(ref mut img_y),
        ) = (
            &mut self.ch_r,
            &mut self.ch_g,
            &mut self.ch_b,
            &mut self.ch_luma,
        ) {
            let r_plane = img_r.as_slice_mut();
            let g_plane = img_g.as_slice_mut();
            let b_plane = img_b.as_slice_mut();
            let y_plane = img_y.as_slice_mut();

            // Nearest-center sampling across the preview sRGB image
            for py in 0..probe_h {
                let sy = (((py * 2 + 1) * src_h) / (probe_h * 2)).min(src_h - 1);
                let row_src_base = sy * src_w;
                let row_dst_base = py * probe_w;

                for px in 0..probe_w {
                    let sx = (((px * 2 + 1) * src_w) / (probe_w * 2)).min(src_w - 1);
                    let s_idx = (row_src_base + sx) * 3;
                    let d_idx = row_dst_base + px;
                    let p_idx = d_idx * 3;

                    let r8 = (src_slice[s_idx].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                    let g8 = (src_slice[s_idx + 1].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                    let b8 = (src_slice[s_idx + 2].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                    let luma8 = (((u32::from(r8) * SRGB_LUMA_R
                        + u32::from(g8) * SRGB_LUMA_G
                        + u32::from(b8) * SRGB_LUMA_B
                        + 128)
                        >> 8)
                        .min(255)) as u8;

                    self.probe_rgb8[p_idx] = r8;
                    self.probe_rgb8[p_idx + 1] = g8;
                    self.probe_rgb8[p_idx + 2] = b8;

                    r_plane[d_idx] = r8;
                    g_plane[d_idx] = g8;
                    b_plane[d_idx] = b8;
                    y_plane[d_idx] = luma8;
                }
            }

            // Compute each 256-bin histogram via kornia-imgproc (zeroing scratch first because
            // `kornia_imgproc::histogram::compute_histogram` accumulates into `hist`).
            for (ch_idx, plane_img) in [&*img_r, &*img_g, &*img_b, &*img_y].into_iter().enumerate()
            {
                self.hist_usize_scratch.fill(0);
                compute_histogram(plane_img, &mut self.hist_usize_scratch, HISTOGRAM_BINS)?;
                let dst_offset = ch_idx * HISTOGRAM_BINS;
                for (bin, &count) in self.hist_usize_scratch.iter().enumerate() {
                    self.packed_histogram[dst_offset + bin] = count as u32;
                }
            }
        }

        Ok(())
    }

    pub fn probe_rgb8_slice(&self) -> &[u8] {
        &self.probe_rgb8
    }

    pub fn probe_width(&self) -> usize {
        self.probe_width
    }

    pub fn probe_height(&self) -> usize {
        self.probe_height
    }

    pub fn packed_histogram_slice(&self) -> &[u32; PACKED_HISTOGRAM_LEN] {
        &self.packed_histogram
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neutral_curves_preserve_srgb_pixels_bit_exactly() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 3,
            height: 1,
        };
        let orig = vec![0.0, 0.25, 0.5, 0.75, 1.0, 0.12345, 0.9, 0.1, 0.33];
        let mut img = Image::<f32, 3>::new(size, orig.clone())?;
        let neutral = CurvesParams::neutral();
        assert!(neutral.is_neutral());

        apply_curves_srgb(&mut img, &neutral);
        assert_eq!(img.as_slice(), orig.as_slice());
        Ok(())
    }

    #[test]
    fn s_curve_darkens_shadows_brightens_highlights_and_stays_monotonic() {
        let s_curve_pts = sanitize_curve_points(&[0.0, 0.0, 0.25, 0.15, 0.75, 0.85, 1.0, 1.0]);
        let lut = build_single_channel_lut(&s_curve_pts);

        // Endpoints stay anchored at 0.0 and 1.0
        assert!(lut[0].abs() < 1e-6);
        assert!((lut[CURVES_LUT_SIZE - 1] - 1.0).abs() < 1e-6);

        // Quarter-tone shadow darkened below 0.25; three-quarter highlight lifted above 0.75
        let idx_25 = (CURVES_LUT_SIZE - 1) / 4;
        let idx_75 = ((CURVES_LUT_SIZE - 1) * 3) / 4;
        assert!(lut[idx_25] < 0.17 && lut[idx_25] > 0.13);
        assert!(lut[idx_75] > 0.83 && lut[idx_75] < 0.87);

        // Fritsch–Carlson guarantees zero overshoot / strict monotonicity for monotonic inputs
        for pair in lut.windows(2) {
            assert!(
                pair[1] + 1e-6 >= pair[0],
                "monotonicity violated: {} -> {}",
                pair[0],
                pair[1]
            );
        }
    }

    #[test]
    fn matte_fade_and_endpoint_clamping_hold_flat_outside_outer_points() {
        // Black point shifted inward to x=0.10 and lifted to y=0.08; white point pulled down to y=0.90 at x=0.92
        let matte = sanitize_curve_points(&[0.10, 0.08, 0.92, 0.90]);
        let lut = build_single_channel_lut(&matte);

        assert!((lut[0] - 0.08).abs() < 1e-5);
        assert!((lut[50] - 0.08).abs() < 1e-5); // x ~= 0.049 <= 0.10 stays flat at 0.08
        assert!((lut[CURVES_LUT_SIZE - 1] - 0.90).abs() < 1e-5);
    }

    #[test]
    fn per_channel_curves_shift_rgb_independently_and_compose_with_master() -> Result<(), ImageError>
    {
        let size = ImageSize {
            width: 1,
            height: 1,
        };
        let mut img = Image::<f32, 3>::new(size, vec![0.5, 0.5, 0.5])?;

        // Boost Red midtones (+red), drop Blue midtones (+yellow), lift Master black point
        let curves = CurvesParams::new(
            &[0.0, 0.05, 1.0, 1.0],
            &[0.0, 0.0, 0.5, 0.65, 1.0, 1.0],
            &[0.0, 0.0, 1.0, 1.0],
            &[0.0, 0.0, 0.5, 0.35, 1.0, 1.0],
        );
        assert!(!curves.is_neutral());

        apply_curves_srgb(&mut img, &curves);
        let px = img.as_slice();
        assert!(px[0] > px[1], "Red should exceed Green: {:?}", px);
        assert!(px[1] > px[2], "Green should exceed Blue: {:?}", px);
        Ok(())
    }

    #[test]
    fn sanitize_handles_nan_unsorted_and_colliding_points_safely() {
        let noisy = [
            1.0,
            1.2,
            f32::NAN,
            0.5,
            0.4,
            0.3,
            0.4 + 1e-6,
            0.7,
            -0.2,
            -0.5,
        ];
        let clean = sanitize_curve_points(&noisy);
        assert_eq!(clean.len(), 3);
        assert_eq!(clean[0], [0.0, 0.0]);
        assert!((clean[1][0] - 0.4).abs() < 1e-5);
        assert!((clean[1][1] - 0.7).abs() < 1e-5);
        assert_eq!(clean[2], [1.0, 1.0]);
    }

    #[test]
    fn preview_stats_computes_exact_kornia_histograms_and_probe() -> Result<(), ImageError> {
        let size = ImageSize {
            width: 4,
            height: 2,
        };
        // 4 pixels pure red (1, 0, 0), 4 pixels pure white (1, 1, 1)
        let data = vec![
            1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, // row 0
            1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, // row 1
        ];
        let srgb = Image::<f32, 3>::new(size, data)?;
        let mut stats = CurvesPreviewStats::new();
        stats.update_from_pre_curve_srgb(&srgb)?;

        assert_eq!(stats.probe_width(), 4);
        assert_eq!(stats.probe_height(), 2);
        let hist = stats.packed_histogram_slice();
        // Red channel: all 8 pixels at bin 255
        assert_eq!(hist[255], 8);
        // Green channel: 4 pixels at bin 0, 4 pixels at bin 255
        assert_eq!(hist[HISTOGRAM_BINS], 4);
        assert_eq!(hist[HISTOGRAM_BINS + 255], 4);
        // Blue channel: 4 pixels at bin 0, 4 pixels at bin 255
        assert_eq!(hist[HISTOGRAM_BINS * 2], 4);
        assert_eq!(hist[HISTOGRAM_BINS * 2 + 255], 4);
        Ok(())
    }
}
