//! Spatial Dithering filters on gamma-encoded sRGB `Image<f32, C>` (`[0.0..1.0]`):
//! - Ordered Bayer 4×4 & Bayer-ordered 8×8 threshold matrix dithering
//! - Thomas Knoll Pattern Dithering (64 luminance-sorted candidates indexed by 8×8 Bayer)
//! - Raster Error Diffusion: Floyd–Steinberg, Atkinson, and Jarvis–Judice–Ninke
//! - Dizzy Dithering (shuffled traversal order with normalized unvisited neighbor diffusion)

use super::{
    palette::NearestPaletteLookup,
    tone::{LUMA_B, LUMA_G, LUMA_R},
};
use kornia_image::Image;

#[allow(clippy::eq_op)]
const BAYER_4X4: [[f32; 4]; 4] = [
    [
        0.0 / 16.0 - 0.5,
        8.0 / 16.0 - 0.5,
        2.0 / 16.0 - 0.5,
        10.0 / 16.0 - 0.5,
    ],
    [
        12.0 / 16.0 - 0.5,
        4.0 / 16.0 - 0.5,
        14.0 / 16.0 - 0.5,
        6.0 / 16.0 - 0.5,
    ],
    [
        3.0 / 16.0 - 0.5,
        11.0 / 16.0 - 0.5,
        1.0 / 16.0 - 0.5,
        9.0 / 16.0 - 0.5,
    ],
    [
        15.0 / 16.0 - 0.5,
        7.0 / 16.0 - 0.5,
        13.0 / 16.0 - 0.5,
        5.0 / 16.0 - 0.5,
    ],
];

/// Classic 8×8 Bayer ordered threshold matrix (`0..63`).
pub const BAYER_8X8_U8: [[u8; 8]; 8] = [
    [0, 32, 8, 40, 2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
];

/// Error-diffusion weighting kernel for sequential spatial dithering.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DiffusionKernel {
    FloydSteinberg,
    Atkinson,
    JarvisJudiceNinke,
}

/// In-place ordered Bayer 4×4 dithering on sRGB `f32` `[0.0..1.0]`.
///
/// `levels = 2` yields classic 1-bit per channel; `levels = 4..8` yields retro CRT palettes.
pub fn dither_bayer_in_place<const C: usize>(img: &mut Image<f32, C>, levels: u8, spread: f32) {
    let width = img.width();
    let height = img.height();
    if width == 0 || height == 0 || C == 0 {
        return;
    }

    let max_step = (levels.max(2) - 1) as f32;
    let inv_step = 1.0 / max_step;
    let clamped_spread = if spread.is_finite() {
        spread.clamp(0.0, 2.0)
    } else {
        1.0
    };
    let data = img.as_slice_mut();

    for (y, row) in data.chunks_exact_mut(width * C).enumerate() {
        let bayer_row = &BAYER_4X4[y & 3];
        let (row_pixels, _) = row.as_chunks_mut::<C>();
        for (x, px) in row_pixels.iter_mut().enumerate() {
            let offset = bayer_row[x & 3] * clamped_spread * inv_step;
            for ch in px.iter_mut() {
                let shifted = (*ch + offset).clamp(0.0, 1.0);
                *ch = (shifted * max_step).round() * inv_step;
            }
        }
    }
}

/// 1-bit monochrome error-diffusion dithering over a single-channel `f32` `[0.0..1.0]` Kornia Image.
pub fn dither_error_diffusion_gray(gray: &mut Image<f32, 1>, kernel: DiffusionKernel) {
    let w = gray.width();
    let h = gray.height();
    if w == 0 || h == 0 {
        return;
    }

    let buf = gray.as_slice_mut();

    for y in 0..h {
        for x in 0..w {
            let idx = y * w + x;
            let old_val = buf[idx];
            let new_val = if old_val >= 0.5 { 1.0 } else { 0.0 };
            buf[idx] = new_val;
            let err = old_val - new_val;

            diffuse_error_strided::<1>(buf, w, h, x, y, 0, err, kernel);
        }
    }
}

/// Multi-level per-channel error-diffusion dithering over a `C`-channel `f32` `[0.0..1.0]` image.
pub fn dither_error_diffusion_in_place<const C: usize>(
    img: &mut Image<f32, C>,
    kernel: DiffusionKernel,
    levels: u8,
) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 || C == 0 {
        return;
    }

    let max_step = (levels.max(2) - 1) as f32;
    let inv_step = 1.0 / max_step;
    let buf = img.as_slice_mut();

    for y in 0..h {
        for x in 0..w {
            let base = (y * w + x) * C;
            for ch in 0..C {
                let idx = base + ch;
                let old_val = buf[idx];
                let new_val = (old_val.clamp(0.0, 1.0) * max_step).round() * inv_step;
                buf[idx] = new_val;
                // Clamp residual error to avoid runaway overshoot across multi-level palettes
                let err = (old_val - new_val).clamp(-1.0, 1.0);

                diffuse_error_strided::<C>(buf, w, h, x, y, ch, err, kernel);
            }
        }
    }
}

#[inline]
#[allow(clippy::too_many_arguments)]
fn diffuse_error_strided<const C: usize>(
    buf: &mut [f32],
    w: usize,
    h: usize,
    x: usize,
    y: usize,
    ch: usize,
    err: f32,
    kernel: DiffusionKernel,
) {
    let idx = (y * w + x) * C + ch;
    let row_stride = w * C;

    match kernel {
        DiffusionKernel::FloydSteinberg => {
            if x + 1 < w {
                buf[idx + C] += err * (7.0 / 16.0);
            }
            if y + 1 < h {
                if x > 0 {
                    buf[idx + row_stride - C] += err * (3.0 / 16.0);
                }
                buf[idx + row_stride] += err * (5.0 / 16.0);
                if x + 1 < w {
                    buf[idx + row_stride + C] += err * (1.0 / 16.0);
                }
            }
        }
        DiffusionKernel::Atkinson => {
            let e8 = err * 0.125; // 1/8
            if x + 1 < w {
                buf[idx + C] += e8;
            }
            if x + 2 < w {
                buf[idx + 2 * C] += e8;
            }
            if y + 1 < h {
                if x > 0 {
                    buf[idx + row_stride - C] += e8;
                }
                buf[idx + row_stride] += e8;
                if x + 1 < w {
                    buf[idx + row_stride + C] += e8;
                }
            }
            if y + 2 < h {
                buf[idx + 2 * row_stride] += e8;
            }
        }
        DiffusionKernel::JarvisJudiceNinke => {
            const INV_48: f32 = 1.0 / 48.0;
            // Row 0: (+1, 0): 7, (+2, 0): 5
            if x + 1 < w {
                buf[idx + C] += err * (7.0 * INV_48);
            }
            if x + 2 < w {
                buf[idx + 2 * C] += err * (5.0 * INV_48);
            }
            // Row +1: (-2..+2): 3, 5, 7, 5, 3
            if y + 1 < h {
                let r1 = idx + row_stride;
                if x >= 2 {
                    buf[r1 - 2 * C] += err * (3.0 * INV_48);
                }
                if x >= 1 {
                    buf[r1 - C] += err * (5.0 * INV_48);
                }
                buf[r1] += err * (7.0 * INV_48);
                if x + 1 < w {
                    buf[r1 + C] += err * (5.0 * INV_48);
                }
                if x + 2 < w {
                    buf[r1 + 2 * C] += err * (3.0 * INV_48);
                }
            }
            // Row +2: (-2..+2): 1, 3, 5, 3, 1
            if y + 2 < h {
                let r2 = idx + 2 * row_stride;
                if x >= 2 {
                    buf[r2 - 2 * C] += err * INV_48;
                }
                if x >= 1 {
                    buf[r2 - C] += err * (3.0 * INV_48);
                }
                buf[r2] += err * (5.0 * INV_48);
                if x + 1 < w {
                    buf[r2 + C] += err * (3.0 * INV_48);
                }
                if x + 2 < w {
                    buf[r2 + 2 * C] += err * INV_48;
                }
            }
        }
    }
}

#[inline]
fn clamp_spread(spread: f32) -> f32 {
    if spread.is_finite() {
        spread.clamp(0.0, 2.0)
    } else {
        1.0
    }
}

#[inline]
fn palette_step_scale(palette_len: usize) -> f32 {
    1.0 / (palette_len.saturating_sub(1).max(1) as f32).cbrt()
}

/// Ordered Bayer 4×4 dithering onto an arbitrary picked sRGB palette.
pub fn dither_palette_bayer_4x4(
    img: &mut Image<f32, 3>,
    spread: f32,
    lookup: &mut NearestPaletteLookup<'_>,
) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return;
    }

    let step = clamp_spread(spread) * palette_step_scale(lookup.palette().len());
    let data = img.as_slice_mut();

    for (y, row) in data.chunks_exact_mut(w * 3).enumerate() {
        let bayer_row = &BAYER_4X4[y & 3];
        let (pixels, _) = row.as_chunks_mut::<3>();
        for (x, px) in pixels.iter_mut().enumerate() {
            let offset = bayer_row[x & 3] * step;
            let shifted = [
                (px[0] + offset).clamp(0.0, 1.0),
                (px[1] + offset).clamp(0.0, 1.0),
                (px[2] + offset).clamp(0.0, 1.0),
            ];
            *px = lookup.nearest_color(shifted);
        }
    }
}

/// Ordered Bayer 8×8 (`Bayer-ordered`) dithering onto an arbitrary picked sRGB palette.
pub fn dither_palette_bayer_8x8(
    img: &mut Image<f32, 3>,
    spread: f32,
    lookup: &mut NearestPaletteLookup<'_>,
) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return;
    }

    let step = clamp_spread(spread) * palette_step_scale(lookup.palette().len());
    let data = img.as_slice_mut();

    for (y, row) in data.chunks_exact_mut(w * 3).enumerate() {
        let bayer_row = &BAYER_8X8_U8[y & 7];
        let (pixels, _) = row.as_chunks_mut::<3>();
        for (x, px) in pixels.iter_mut().enumerate() {
            let threshold = bayer_row[x & 7] as f32 / 64.0 - 0.5;
            let offset = threshold * step;
            let shifted = [
                (px[0] + offset).clamp(0.0, 1.0),
                (px[1] + offset).clamp(0.0, 1.0),
                (px[2] + offset).clamp(0.0, 1.0),
            ];
            *px = lookup.nearest_color(shifted);
        }
    }
}

const KNOLL_CACHE_LEN: usize = 4096;

#[derive(Clone, Copy)]
struct KnollSlot {
    tag: u16,
    candidates: [u8; 64],
}

/// Reusable 4096-slot direct-mapped cache for Thomas Knoll 64-candidate pattern lists.
#[derive(Default)]
pub struct KnollCache {
    slots: Vec<KnollSlot>,
}

impl KnollCache {
    pub fn new() -> Self {
        Self::default()
    }

    fn reset(&mut self) {
        if self.slots.len() != KNOLL_CACHE_LEN {
            self.slots.resize(
                KNOLL_CACHE_LEN,
                KnollSlot {
                    tag: u16::MAX,
                    candidates: [0; 64],
                },
            );
        } else {
            for slot in &mut self.slots {
                slot.tag = u16::MAX;
            }
        }
    }
}

/// Thomas Knoll Pattern Dithering onto an arbitrary picked sRGB palette.
///
/// For each input color, constructs 64 error-accumulated palette candidates, sorts them
/// by perceptual luminance, and indexes the sorted list via an 8×8 Bayer matrix.
pub fn dither_palette_knoll(
    img: &mut Image<f32, 3>,
    spread: f32,
    lookup: &mut NearestPaletteLookup<'_>,
    cache: &mut KnollCache,
) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return;
    }

    cache.reset();
    let palette_len = lookup.palette().len().min(64);
    let mut luma = [0.0_f32; 64];
    for (i, c) in lookup.palette().iter().take(palette_len).enumerate() {
        luma[i] = LUMA_R * c[0] + LUMA_G * c[1] + LUMA_B * c[2];
    }

    let clamped_spread = clamp_spread(spread);
    let err_mult = (0.10 + 0.45 * clamped_spread).clamp(0.0, 1.0);
    let data = img.as_slice_mut();

    for (y, row) in data.chunks_exact_mut(w * 3).enumerate() {
        let bayer_row = &BAYER_8X8_U8[y & 7];
        let (pixels, _) = row.as_chunks_mut::<3>();
        for (x, px) in pixels.iter_mut().enumerate() {
            let r = px[0].clamp(0.0, 1.0);
            let g = px[1].clamp(0.0, 1.0);
            let b = px[2].clamp(0.0, 1.0);
            let r5 = (r * 31.0 + 0.5) as u16;
            let g5 = (g * 31.0 + 0.5) as u16;
            let b5 = (b * 31.0 + 0.5) as u16;
            let rgb15 = (r5 << 10) | (g5 << 5) | b5;
            let slot_idx = ((rgb15 as usize).wrapping_mul(40_503)) & (KNOLL_CACHE_LEN - 1);

            if cache.slots[slot_idx].tag != rgb15 {
                let mut candidates = [0_u8; 64];
                if clamped_spread <= 1e-4 {
                    let exact = lookup.nearest_idx([r, g, b]) as u8;
                    candidates.fill(exact);
                } else {
                    let goal = [r, g, b];
                    let mut err = [0.0_f32; 3];
                    for cand in &mut candidates {
                        let attempt = [
                            (goal[0] + err[0] * err_mult).clamp(0.0, 1.0),
                            (goal[1] + err[1] * err_mult).clamp(0.0, 1.0),
                            (goal[2] + err[2] * err_mult).clamp(0.0, 1.0),
                        ];
                        let idx = lookup.nearest_idx(attempt);
                        *cand = idx as u8;
                        let pal = lookup.palette()[idx];
                        err[0] += goal[0] - pal[0];
                        err[1] += goal[1] - pal[1];
                        err[2] += goal[2] - pal[2];
                    }
                    candidates.sort_unstable_by(|&a, &b| {
                        luma[a as usize]
                            .total_cmp(&luma[b as usize])
                            .then_with(|| a.cmp(&b))
                    });
                }
                cache.slots[slot_idx] = KnollSlot {
                    tag: rgb15,
                    candidates,
                };
            }

            let pat_idx = bayer_row[x & 7] as usize;
            let chosen = cache.slots[slot_idx].candidates[pat_idx] as usize;
            *px = lookup.palette()[chosen];
        }
    }
}

/// Raster-scan error-diffusion dithering onto an arbitrary picked sRGB palette.
///
/// Supports `FloydSteinberg`, `Atkinson`, and `JarvisJudiceNinke`.
pub fn dither_palette_error_diffusion(
    img: &mut Image<f32, 3>,
    kernel: DiffusionKernel,
    lookup: &mut NearestPaletteLookup<'_>,
) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return;
    }

    let buf = img.as_slice_mut();
    for y in 0..h {
        for x in 0..w {
            let base = (y * w + x) * 3;
            let old_rgb = [buf[base], buf[base + 1], buf[base + 2]];
            let chosen = lookup.nearest_color(old_rgb);
            buf[base] = chosen[0];
            buf[base + 1] = chosen[1];
            buf[base + 2] = chosen[2];

            for ch in 0..3 {
                let err = (old_rgb[ch] - chosen[ch]).clamp(-1.0, 1.0);
                diffuse_error_strided::<3>(buf, w, h, x, y, ch, err, kernel);
            }
        }
    }
}

/// Reusable buffers for randomized-order Dizzy Dithering.
#[derive(Default)]
pub struct DizzyScratch {
    order: Vec<u32>,
    visited: Vec<u8>,
}

impl DizzyScratch {
    pub fn new() -> Self {
        Self::default()
    }

    fn prepare(&mut self, len: usize) {
        if self.order.len() != len {
            self.order.resize(len, 0);
            self.visited.resize(len, 0);
        }
        for (i, slot) in self.order.iter_mut().enumerate() {
            *slot = i as u32;
        }
        self.visited.fill(0);
    }
}

/// Dizzy Dithering onto an arbitrary picked sRGB palette.
///
/// Visits pixels in a deterministic shuffled order and normalizes error diffusion
/// strictly across unvisited 8-neighborhood pixels (`1.0` orthogonal, `0.15` diagonal),
/// producing organic blue-noise-like dot placement without directional scanline worms.
pub fn dither_palette_dizzy(
    img: &mut Image<f32, 3>,
    lookup: &mut NearestPaletteLookup<'_>,
    scratch: &mut DizzyScratch,
) {
    let w = img.width();
    let h = img.height();
    let len = w.saturating_mul(h);
    if len == 0 {
        return;
    }

    scratch.prepare(len);

    // Deterministic SplitMix64 shuffle seeded by image dimensions (prevents frame-to-frame flicker)
    let mut state = (w as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (h as u64).wrapping_mul(0xBF58_476D_1CE4_E5B9)
        ^ 0x94D0_49BB_1331_11EB;
    for i in (1..len).rev() {
        state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        let j = (z as usize) % (i + 1);
        scratch.order.swap(i, j);
    }

    const NEIGHBORS: [(isize, isize, f32); 8] = [
        (-1, 0, 1.0),
        (1, 0, 1.0),
        (0, -1, 1.0),
        (0, 1, 1.0),
        (-1, -1, 0.15),
        (1, -1, 0.15),
        (-1, 1, 0.15),
        (1, 1, 0.15),
    ];

    let w_isize = w as isize;
    let h_isize = h as isize;
    let buf = img.as_slice_mut();

    for &idx_u32 in &scratch.order {
        let idx = idx_u32 as usize;
        scratch.visited[idx] = 1;

        let base = idx * 3;
        let old_rgb = [buf[base], buf[base + 1], buf[base + 2]];
        let chosen = lookup.nearest_color(old_rgb);
        buf[base] = chosen[0];
        buf[base + 1] = chosen[1];
        buf[base + 2] = chosen[2];

        let err = [
            (old_rgb[0] - chosen[0]).clamp(-1.0, 1.0),
            (old_rgb[1] - chosen[1]).clamp(-1.0, 1.0),
            (old_rgb[2] - chosen[2]).clamp(-1.0, 1.0),
        ];

        let x = (idx % w) as isize;
        let y = (idx / w) as isize;

        let mut active = [(0usize, 0.0_f32); 8];
        let mut active_len = 0usize;
        let mut total_weight = 0.0_f32;

        for (dx, dy, weight) in NEIGHBORS {
            let nx = x + dx;
            let ny = y + dy;
            if nx >= 0 && nx < w_isize && ny >= 0 && ny < h_isize {
                let n_idx = ny as usize * w + nx as usize;
                if scratch.visited[n_idx] == 0 {
                    active[active_len] = (n_idx, weight);
                    active_len += 1;
                    total_weight += weight;
                }
            }
        }

        if total_weight > 0.0 {
            let inv_w = 1.0 / total_weight;
            for &(n_idx, weight) in &active[..active_len] {
                let scale = weight * inv_w;
                let n_base = n_idx * 3;
                buf[n_base] += err[0] * scale;
                buf[n_base + 1] += err[1] * scale;
                buf[n_base + 2] += err[2] * scale;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kornia_image::ImageSize;

    #[test]
    fn bayer_2_level_quantizes_to_binary_and_preserves_midgray_density() {
        let size = ImageSize {
            width: 16,
            height: 16,
        };
        let mut img = Image::<f32, 1>::from_size_val(size, 0.5).unwrap();
        dither_bayer_in_place(&mut img, 2, 1.0);

        let mut ones = 0usize;
        for &v in img.as_slice() {
            assert!(v == 0.0 || v == 1.0, "expected binary output, got {v}");
            if v == 1.0 {
                ones += 1;
            }
        }
        let mean = ones as f32 / img.as_slice().len() as f32;
        assert!(
            (mean - 0.5).abs() <= 0.12,
            "expected midgray density ~0.5, got {mean}"
        );
    }

    #[test]
    fn bayer_4_level_uses_exact_discrete_palette_steps() {
        let size = ImageSize {
            width: 16,
            height: 16,
        };
        let vals: Vec<f32> = (0..256).map(|i| i as f32 / 255.0).collect();
        let mut img = Image::<f32, 1>::new(size, vals).unwrap();
        dither_bayer_in_place(&mut img, 4, 1.0);

        let allowed = [0.0_f32, 1.0 / 3.0, 2.0 / 3.0, 1.0];
        for &v in img.as_slice() {
            assert!(
                allowed.iter().any(|&a| (v - a).abs() < 1e-6),
                "unexpected 4-level quantized value: {v}"
            );
        }
    }

    #[test]
    fn floyd_steinberg_1bit_preserves_mean_tone_on_midgray() {
        let size = ImageSize {
            width: 32,
            height: 32,
        };
        let mut gray = Image::<f32, 1>::from_size_val(size, 0.5).unwrap();
        dither_error_diffusion_gray(&mut gray, DiffusionKernel::FloydSteinberg);

        let ones = gray
            .as_slice()
            .iter()
            .filter(|&&v| {
                assert!(v == 0.0 || v == 1.0);
                v == 1.0
            })
            .count();
        let mean = ones as f32 / (32.0 * 32.0);
        assert!(
            (mean - 0.5).abs() < 0.05,
            "Floyd-Steinberg should preserve 0.5 average tone, got {mean}"
        );
    }

    #[test]
    fn atkinson_1bit_quantizes_to_binary_and_produces_crisp_contrast() {
        let size = ImageSize {
            width: 24,
            height: 24,
        };
        // Atkinson discards 25% of error, keeping dark shadows crisp and highlights clean
        let mut dark = Image::<f32, 1>::from_size_val(size, 0.15).unwrap();
        dither_error_diffusion_gray(&mut dark, DiffusionKernel::Atkinson);
        let dark_ones = dark
            .as_slice()
            .iter()
            .filter(|&&v| {
                assert!(v == 0.0 || v == 1.0);
                v == 1.0
            })
            .count();
        let dark_mean = dark_ones as f32 / (24.0 * 24.0);
        assert!(dark_mean < 0.15);

        let mut mid = Image::<f32, 1>::from_size_val(size, 0.5).unwrap();
        dither_error_diffusion_gray(&mut mid, DiffusionKernel::Atkinson);
        let mid_ones = mid.as_slice().iter().filter(|&&v| v == 1.0).count();
        let mid_mean = mid_ones as f32 / (24.0 * 24.0);
        assert!((mid_mean - 0.5).abs() < 0.12);
    }

    #[test]
    fn color_error_diffusion_preserves_channel_independence_and_palette_steps() {
        let size = ImageSize {
            width: 16,
            height: 16,
        };
        // Pure saturated red-tinted gradient: G=0, B=0 should remain 0 everywhere
        let mut data = Vec::with_capacity(16 * 16 * 3);
        for i in 0..(16 * 16) {
            data.push(i as f32 / 255.0);
            data.push(0.0);
            data.push(0.0);
        }
        let mut rgb = Image::<f32, 3>::new(size, data).unwrap();
        dither_error_diffusion_in_place(&mut rgb, DiffusionKernel::FloydSteinberg, 4);

        let allowed = [0.0_f32, 1.0 / 3.0, 2.0 / 3.0, 1.0];
        let (pixels, _) = rgb.as_slice().as_chunks::<3>();
        for px in pixels {
            assert!(allowed.iter().any(|&a| (px[0] - a).abs() < 1e-6));
            assert_eq!(px[1], 0.0);
            assert_eq!(px[2], 0.0);
        }
    }

    fn assert_strictly_from_palette(img: &Image<f32, 3>, palette: &[[f32; 3]]) {
        let (pixels, _) = img.as_slice().as_chunks::<3>();
        for &px in pixels {
            let matched = palette.iter().any(|&c| {
                (px[0] - c[0]).abs() < 1e-6
                    && (px[1] - c[1]).abs() < 1e-6
                    && (px[2] - c[2]).abs() < 1e-6
            });
            assert!(matched, "pixel {px:?} not in palette {palette:?}");
        }
    }

    #[test]
    fn palette_bayer8_knoll_jjn_and_dizzy_strictly_use_palette_and_preserve_midgray() {
        use super::super::palette::PaletteScratch;

        let size = ImageSize {
            width: 24,
            height: 24,
        };
        let palette = [[0.0_f32, 0.0, 0.0], [1.0, 1.0, 1.0]];
        let mut pal_scratch = PaletteScratch::new();
        let mut knoll_cache = KnollCache::new();
        let mut dizzy_scratch = DizzyScratch::new();

        // Bayer-ordered 8x8
        let mut b8 = Image::<f32, 3>::from_size_val(size, 0.5).unwrap();
        {
            let mut lookup = pal_scratch.prepare_lookup(&palette);
            dither_palette_bayer_8x8(&mut b8, 1.0, &mut lookup);
        }
        assert_strictly_from_palette(&b8, &palette);
        let mean_b8: f32 = b8
            .as_slice()
            .as_chunks::<3>()
            .0
            .iter()
            .map(|p| p[0])
            .sum::<f32>()
            / (24.0 * 24.0);
        assert!((mean_b8 - 0.5).abs() < 0.08, "bayer 8x8 mean {mean_b8}");

        // Thomas Knoll Pattern Dithering
        let mut knoll = Image::<f32, 3>::from_size_val(size, 0.5).unwrap();
        {
            let mut lookup = pal_scratch.prepare_lookup(&palette);
            dither_palette_knoll(&mut knoll, 1.0, &mut lookup, &mut knoll_cache);
        }
        assert_strictly_from_palette(&knoll, &palette);
        let mean_knoll: f32 = knoll
            .as_slice()
            .as_chunks::<3>()
            .0
            .iter()
            .map(|p| p[0])
            .sum::<f32>()
            / (24.0 * 24.0);
        assert!((mean_knoll - 0.5).abs() < 0.08, "knoll mean {mean_knoll}");

        // Jarvis-Judice-Ninke
        let mut jjn = Image::<f32, 3>::from_size_val(size, 0.5).unwrap();
        {
            let mut lookup = pal_scratch.prepare_lookup(&palette);
            dither_palette_error_diffusion(
                &mut jjn,
                DiffusionKernel::JarvisJudiceNinke,
                &mut lookup,
            );
        }
        assert_strictly_from_palette(&jjn, &palette);
        let mean_jjn: f32 = jjn
            .as_slice()
            .as_chunks::<3>()
            .0
            .iter()
            .map(|p| p[0])
            .sum::<f32>()
            / (24.0 * 24.0);
        assert!((mean_jjn - 0.5).abs() < 0.08, "jjn mean {mean_jjn}");

        // Dizzy Dithering
        let mut dizzy = Image::<f32, 3>::from_size_val(size, 0.5).unwrap();
        {
            let mut lookup = pal_scratch.prepare_lookup(&palette);
            dither_palette_dizzy(&mut dizzy, &mut lookup, &mut dizzy_scratch);
        }
        assert_strictly_from_palette(&dizzy, &palette);
        let mean_dizzy: f32 = dizzy
            .as_slice()
            .as_chunks::<3>()
            .0
            .iter()
            .map(|p| p[0])
            .sum::<f32>()
            / (24.0 * 24.0);
        assert!((mean_dizzy - 0.5).abs() < 0.12, "dizzy mean {mean_dizzy}");
    }
}
