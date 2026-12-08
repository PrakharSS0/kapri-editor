//! Modular Texture pipeline orchestration (`Sharpness`, `Clarity`, `Vignette`),
//! pre-allocated luminance scratch buffers, and clamp-to-edge 1D blur primitives.

use super::{
    clarity::apply_clarity,
    sharpen::apply_sharpen,
    tone::{LUMA_B, LUMA_G, LUMA_R},
    vignette::apply_vignette,
};
use kornia_image::Image;
use wasm_bindgen::prelude::*;

const EPSILON: f32 = 1e-5;

/// Texture, micro-contrast, and lens-style edge vignette parameters.
///
/// Vignette polarity: `-1.0` produces a white edge fade; `+1.0` produces a black edge fade.
#[wasm_bindgen]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TextureParams {
    /// Edge-acutance sharpening amount in [0.0, 1.0] (0.0 = off)
    pub sharpness: f32,
    /// Unsharp mask Gaussian radius in [0.5, 3.0] pixels at preview scale (1.0 = default)
    pub sharpen_radius: f32,
    /// High-frequency micro-detail emphasis in [0.0, 1.0] (0.25 = default)
    pub sharpen_detail: f32,
    /// Edge-gradient threshold protecting smooth areas in [0.0, 1.0] (0.0 = sharpen all)
    pub sharpen_masking: f32,
    /// Midtone local contrast in [-1.0, 1.0] (0.0 = neutral, + = punch, - = mist softness)
    pub clarity: f32,
    /// Edge vignette polarity & strength in [-1.0, 1.0] (-1.0 = white, 0.0 = off, +1.0 = black)
    pub vignette_amount: f32,
    /// Inner clear-zone radius scale in [0.0, 1.0] (0.50 = default)
    pub vignette_midpoint: f32,
    /// Transition smoothness in [0.0, 1.0] (0.60 = default)
    pub vignette_feather: f32,
    /// Geometry shape in [-1.0, 1.0] (-1.0 = rectangular, 0.0 = oval, +1.0 = circular)
    pub vignette_roundness: f32,
}

impl Default for TextureParams {
    fn default() -> Self {
        Self {
            sharpness: 0.0,
            sharpen_radius: 1.0,
            sharpen_detail: 0.25,
            sharpen_masking: 0.0,
            clarity: 0.0,
            vignette_amount: 0.0,
            vignette_midpoint: 0.50,
            vignette_feather: 0.60,
            vignette_roundness: 0.0,
        }
    }
}

#[wasm_bindgen]
impl TextureParams {
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(constructor)]
    pub fn new(
        sharpness: f32,
        sharpen_radius: f32,
        sharpen_detail: f32,
        sharpen_masking: f32,
        clarity: f32,
        vignette_amount: f32,
        vignette_midpoint: f32,
        vignette_feather: f32,
        vignette_roundness: f32,
    ) -> Self {
        Self {
            sharpness,
            sharpen_radius,
            sharpen_detail,
            sharpen_masking,
            clarity,
            vignette_amount,
            vignette_midpoint,
            vignette_feather,
            vignette_roundness,
        }
        .sanitized()
    }

    /// Returns neutral (all texture effects disabled) parameters.
    pub fn neutral() -> Self {
        Self::default()
    }

    /// True if Sharpness, Clarity, and Vignette are all inactive.
    pub fn is_neutral(&self) -> bool {
        let p = self.sanitized();
        p.sharpness < EPSILON && p.clarity.abs() < EPSILON && p.vignette_amount.abs() < EPSILON
    }
}

impl TextureParams {
    /// Clamp all fields to valid domain bounds and replace NaN/Infinity with safe defaults.
    pub fn sanitized(self) -> Self {
        let finite_or = |val: f32, fallback: f32| if val.is_finite() { val } else { fallback };
        Self {
            sharpness: finite_or(self.sharpness, 0.0).clamp(0.0, 1.0),
            sharpen_radius: finite_or(self.sharpen_radius, 1.0).clamp(0.5, 3.0),
            sharpen_detail: finite_or(self.sharpen_detail, 0.25).clamp(0.0, 1.0),
            sharpen_masking: finite_or(self.sharpen_masking, 0.0).clamp(0.0, 1.0),
            clarity: finite_or(self.clarity, 0.0).clamp(-1.0, 1.0),
            vignette_amount: finite_or(self.vignette_amount, 0.0).clamp(-1.0, 1.0),
            vignette_midpoint: finite_or(self.vignette_midpoint, 0.50).clamp(0.0, 1.0),
            vignette_feather: finite_or(self.vignette_feather, 0.60).clamp(0.0, 1.0),
            vignette_roundness: finite_or(self.vignette_roundness, 0.0).clamp(-1.0, 1.0),
        }
    }

    /// True when luminance scratch buffers are required for spatial filtering.
    pub fn needs_luma_scratch(&self) -> bool {
        self.sharpness >= EPSILON || self.clarity.abs() >= EPSILON
    }
}

/// Reusable 1-channel scratch buffers owned by [`crate::buffers::ResolutionBuffers`]
/// to eliminate per-frame WASM heap allocations during live slider drags.
#[derive(Default)]
pub struct TextureScratch {
    pub luma_src: Vec<f32>,
    pub buf_a: Vec<f32>,
    pub buf_b: Vec<f32>,
    pub col_acc: Vec<f32>,
}

impl TextureScratch {
    pub fn new() -> Self {
        Self::default()
    }

    /// Ensure scratch slices match `width * height` (and `width` for column accumulators).
    pub fn ensure_size(&mut self, width: usize, height: usize) {
        let len = width.saturating_mul(height);
        if self.luma_src.len() != len {
            self.luma_src.resize(len, 0.0);
            self.buf_a.resize(len, 0.0);
            self.buf_b.resize(len, 0.0);
        }
        if self.col_acc.len() != width {
            self.col_acc.resize(width, 0.0);
        }
    }
}

/// Extract perceptual luminance `Yp = sqrt(clamp(L, 0, 1))` from a Linear-RGB image.
pub fn extract_perceptual_luma(img: &Image<f32, 3>, out_yp: &mut [f32]) {
    let (pixels, _) = img.as_slice().as_chunks::<3>();
    for (&[r, g, b], dst) in pixels.iter().zip(out_yp.iter_mut()) {
        let luma = (LUMA_R * r + LUMA_G * g + LUMA_B * b).clamp(0.0, 1.0);
        *dst = luma.sqrt();
    }
}

/// Scale a pixel's Linear-RGB channels proportionally from `yp_old` to `yp_new`, preserving hue.
#[inline]
pub fn apply_luma_ratio_rgb(px: &mut [f32; 3], yp_old: f32, yp_new: f32) {
    let l_old = yp_old * yp_old;
    let l_new = yp_new * yp_new;
    if l_old > 1e-6 {
        let ratio = l_new / l_old;
        px[0] = (px[0] * ratio).clamp(0.0, 1.0);
        px[1] = (px[1] * ratio).clamp(0.0, 1.0);
        px[2] = (px[2] * ratio).clamp(0.0, 1.0);
    } else if l_new > 0.0 {
        px[0] = l_new.clamp(0.0, 1.0);
        px[1] = l_new.clamp(0.0, 1.0);
        px[2] = l_new.clamp(0.0, 1.0);
    }
}

/// Horizontal O(1) sliding-window box blur with clamp-to-edge (`BORDER_REPLICATE`) boundaries.
fn box_blur_horiz_clamp(src: &[f32], dst: &mut [f32], width: usize, height: usize, radius: usize) {
    if width == 0 || height == 0 || radius == 0 {
        dst.copy_from_slice(src);
        return;
    }

    let inv_win = 1.0 / (2 * radius + 1) as f32;
    let w_minus_1 = width - 1;

    for y in 0..height {
        let row_off = y * width;
        let row_src = &src[row_off..row_off + width];
        let row_dst = &mut dst[row_off..row_off + width];

        let mut sum = row_src[0] * (radius + 1) as f32;
        for k in 1..=radius {
            sum += row_src[k.min(w_minus_1)];
        }

        for (x, out) in row_dst.iter_mut().enumerate() {
            *out = sum * inv_win;
            if x + 1 < width {
                let sub_x = x.saturating_sub(radius);
                let add_x = (x + 1 + radius).min(w_minus_1);
                sum += row_src[add_x] - row_src[sub_x];
            }
        }
    }
}

/// Vertical O(1) row-streaming box blur with clamp-to-edge (`BORDER_REPLICATE`) boundaries.
fn box_blur_vert_clamp(
    src: &[f32],
    dst: &mut [f32],
    col_acc: &mut [f32],
    width: usize,
    height: usize,
    radius: usize,
) {
    if width == 0 || height == 0 || radius == 0 {
        dst.copy_from_slice(src);
        return;
    }

    let inv_win = 1.0 / (2 * radius + 1) as f32;
    let h_minus_1 = height - 1;

    for x in 0..width {
        col_acc[x] = src[x] * (radius + 1) as f32;
    }
    for k in 1..=radius {
        let sy = k.min(h_minus_1) * width;
        for x in 0..width {
            col_acc[x] += src[sy + x];
        }
    }

    for y in 0..height {
        let dy = y * width;
        for x in 0..width {
            dst[dy + x] = col_acc[x] * inv_win;
        }
        if y + 1 < height {
            let sub_off = y.saturating_sub(radius) * width;
            let add_off = (y + 1 + radius).min(h_minus_1) * width;
            for x in 0..width {
                col_acc[x] += src[add_off + x] - src[sub_off + x];
            }
        }
    }
}

/// 3-pass O(1) separable box blur (closely approximates a wide Gaussian without zero-border halos).
pub fn box_blur_clamp_3pass(
    src: &[f32],
    tmp: &mut [f32],
    dst: &mut [f32],
    col_acc: &mut [f32],
    width: usize,
    height: usize,
    radius: usize,
) {
    box_blur_horiz_clamp(src, tmp, width, height, radius);
    box_blur_vert_clamp(tmp, dst, col_acc, width, height, radius);

    for _ in 0..2 {
        box_blur_horiz_clamp(dst, tmp, width, height, radius);
        box_blur_vert_clamp(tmp, dst, col_acc, width, height, radius);
    }
}

/// Execute Clarity -> Sharpness -> Vignette in-place over Linear-RGB `img`.
pub fn apply_texture_pipeline(
    img: &mut Image<f32, 3>,
    raw_params: TextureParams,
    scratch: &mut TextureScratch,
    res_scale: f32,
) {
    let params = raw_params.sanitized();
    if params.is_neutral() {
        return;
    }

    if params.needs_luma_scratch() {
        scratch.ensure_size(img.width(), img.height());
    }

    if params.clarity.abs() >= EPSILON {
        apply_clarity(img, params.clarity, scratch);
    }

    if params.sharpness >= EPSILON {
        apply_sharpen(
            img,
            params.sharpness,
            params.sharpen_radius,
            params.sharpen_detail,
            params.sharpen_masking,
            res_scale,
            scratch,
        );
    }

    if params.vignette_amount.abs() >= EPSILON {
        apply_vignette(
            img,
            params.vignette_amount,
            params.vignette_midpoint,
            params.vignette_feather,
            params.vignette_roundness,
        );
    }
}
