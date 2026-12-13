//! Multi-layer Alpha Compositing, Premultiplied Resampling, and Clip Studio Paint
//! Blending Modes (`Normal`, `Darken`, `Multiply`, `Color Burn`, `Linear Burn`, `Subtract`,
//! `Lighten`, `Screen`, `Color Dodge`, `Glow Dodge`, `Add`, `Add (Glow)`, `Overlay`,
//! `Soft Light`, `Hard Light`, `Difference`, `Vivid Light`, `Linear Light`, `Pin Light`,
//! `Hard Mix`, `Exclusion`, `Darker Color`, `Lighter Color`, `Divide`, `Hue`, `Saturation`,
//! `Color`, and `Brightness`).
//!
//! Operates in normalized gamma-encoded sRGB `[0.0, 1.0]` matching W3C Compositing and
//! Blending Level 1, Adobe PDF imaging model, and Clip Studio Paint's raster layer engine.

use wasm_bindgen::prelude::*;

pub const BLEND_NORMAL: u8 = 0;
pub const BLEND_DARKEN: u8 = 1;
pub const BLEND_MULTIPLY: u8 = 2;
pub const BLEND_COLOR_BURN: u8 = 3;
pub const BLEND_LINEAR_BURN: u8 = 4;
pub const BLEND_SUBTRACT: u8 = 5;
pub const BLEND_LIGHTEN: u8 = 6;
pub const BLEND_SCREEN: u8 = 7;
pub const BLEND_COLOR_DODGE: u8 = 8;
pub const BLEND_GLOW_DODGE: u8 = 9;
pub const BLEND_ADD: u8 = 10;
pub const BLEND_ADD_GLOW: u8 = 11;
pub const BLEND_OVERLAY: u8 = 12;
pub const BLEND_SOFT_LIGHT: u8 = 13;
pub const BLEND_HARD_LIGHT: u8 = 14;
pub const BLEND_DIFFERENCE: u8 = 15;
pub const BLEND_VIVID_LIGHT: u8 = 16;
pub const BLEND_LINEAR_LIGHT: u8 = 17;
pub const BLEND_PIN_LIGHT: u8 = 18;
pub const BLEND_HARD_MIX: u8 = 19;
pub const BLEND_EXCLUSION: u8 = 20;
pub const BLEND_DARKER_COLOR: u8 = 21;
pub const BLEND_LIGHTER_COLOR: u8 = 22;
pub const BLEND_DIVIDE: u8 = 23;
pub const BLEND_HUE: u8 = 24;
pub const BLEND_SATURATION: u8 = 25;
pub const BLEND_COLOR: u8 = 26;
pub const BLEND_BRIGHTNESS: u8 = 27;

pub const MAX_BLEND_MODE_CODE: u8 = BLEND_BRIGHTNESS;

const INV_255: f32 = 1.0 / 255.0;
const ALPHA_EPS: f32 = 1e-6;
/// Minimum 8-bit Dodge/Divide denominator floor (`1 / 256`) so `Glow Dodge` stays continuous as opacity -> 0.
const DODGE_DIV_FLOOR: f32 = 1.0 / 256.0;

/// Sanitize a raw `u8` blend mode code, falling back to [`BLEND_NORMAL`] if out of range.
#[inline]
pub fn sanitize_blend_mode(code: u8) -> u8 {
    if code <= MAX_BLEND_MODE_CODE {
        code
    } else {
        BLEND_NORMAL
    }
}

#[inline]
fn channel_color_burn(b: f32, s: f32) -> f32 {
    if b >= 1.0 - ALPHA_EPS {
        1.0
    } else if s <= ALPHA_EPS {
        0.0
    } else {
        1.0 - ((1.0 - b) / s).min(1.0)
    }
}

#[inline]
fn channel_color_dodge(b: f32, s: f32) -> f32 {
    if b <= ALPHA_EPS {
        0.0
    } else if s >= 1.0 - ALPHA_EPS {
        1.0
    } else {
        (b / (1.0 - s)).min(1.0)
    }
}

#[inline]
fn channel_soft_light(b: f32, s: f32) -> f32 {
    if s <= 0.5 {
        b - (1.0 - 2.0 * s) * b * (1.0 - b)
    } else {
        let d = if b <= 0.25 {
            ((16.0 * b - 12.0) * b + 4.0) * b
        } else {
            b.sqrt()
        };
        b + (2.0 * s - 1.0) * (d - b)
    }
}

#[inline]
fn channel_hard_light(b: f32, s: f32) -> f32 {
    if s <= 0.5 {
        2.0 * b * s
    } else {
        1.0 - 2.0 * (1.0 - b) * (1.0 - s)
    }
}

#[inline]
fn channel_vivid_light(b: f32, s: f32) -> f32 {
    if s <= 0.5 {
        channel_color_burn(b, 2.0 * s)
    } else {
        channel_color_dodge(b, 2.0 * (s - 0.5))
    }
}

#[inline]
fn channel_divide(b: f32, s: f32) -> f32 {
    if b <= ALPHA_EPS {
        0.0
    } else if s <= ALPHA_EPS {
        1.0
    } else {
        (b / s).min(1.0)
    }
}

/// W3C / Adobe non-separable perceptual luma `Lum(C) = 0.30 R + 0.59 G + 0.11 B`.
#[inline]
fn lum(c: [f32; 3]) -> f32 {
    0.30 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}

#[inline]
fn sat(c: [f32; 3]) -> f32 {
    let hi = c[0].max(c[1]).max(c[2]);
    let lo = c[0].min(c[1]).min(c[2]);
    hi - lo
}

/// Clip an out-of-gamut RGB triplet back into `[0.0, 1.0]^3` along constant luminance `lum(c)`.
#[inline]
fn clip_color(mut c: [f32; 3]) -> [f32; 3] {
    let l = lum(c);
    let n = c[0].min(c[1]).min(c[2]);
    let x = c[0].max(c[1]).max(c[2]);

    if n < 0.0 {
        let denom = l - n;
        if denom > ALPHA_EPS {
            let factor = l / denom;
            c[0] = l + (c[0] - l) * factor;
            c[1] = l + (c[1] - l) * factor;
            c[2] = l + (c[2] - l) * factor;
        } else {
            c = [0.0, 0.0, 0.0];
        }
    }

    if x > 1.0 {
        let denom = x - l;
        if denom > ALPHA_EPS {
            let factor = (1.0 - l) / denom;
            c[0] = l + (c[0] - l) * factor;
            c[1] = l + (c[1] - l) * factor;
            c[2] = l + (c[2] - l) * factor;
        } else {
            c = [1.0, 1.0, 1.0];
        }
    }

    [
        c[0].clamp(0.0, 1.0),
        c[1].clamp(0.0, 1.0),
        c[2].clamp(0.0, 1.0),
    ]
}

#[inline]
fn set_lum(c: [f32; 3], target_lum: f32) -> [f32; 3] {
    let d = target_lum - lum(c);
    clip_color([c[0] + d, c[1] + d, c[2] + d])
}

/// W3C / Adobe `SetSat(C, s)` sorting the 3 channels `(min, mid, max)` deterministically.
#[inline]
fn set_sat(c: [f32; 3], target_sat: f32) -> [f32; 3] {
    let mut idx = [0usize, 1, 2];
    if c[idx[0]] > c[idx[1]] {
        idx.swap(0, 1);
    }
    if c[idx[1]] > c[idx[2]] {
        idx.swap(1, 2);
    }
    if c[idx[0]] > c[idx[1]] {
        idx.swap(0, 1);
    }

    let c_min = c[idx[0]];
    let c_mid = c[idx[1]];
    let c_max = c[idx[2]];

    let mut out = [0.0_f32; 3];
    let span = c_max - c_min;
    if span > ALPHA_EPS {
        out[idx[1]] = ((c_mid - c_min) * target_sat) / span;
        out[idx[2]] = target_sat;
    }
    out[idx[0]] = 0.0;
    out
}

/// Evaluate pure uncomposited RGB blend function `B(base, src)` for standard W3C / CSP modes.
#[inline]
pub fn evaluate_blend_rgb(base: [f32; 3], src: [f32; 3], mode: u8) -> [f32; 3] {
    match mode {
        BLEND_NORMAL => src,
        BLEND_DARKEN => [
            base[0].min(src[0]),
            base[1].min(src[1]),
            base[2].min(src[2]),
        ],
        BLEND_MULTIPLY => [base[0] * src[0], base[1] * src[1], base[2] * src[2]],
        BLEND_COLOR_BURN => [
            channel_color_burn(base[0], src[0]),
            channel_color_burn(base[1], src[1]),
            channel_color_burn(base[2], src[2]),
        ],
        BLEND_LINEAR_BURN => [
            (base[0] + src[0] - 1.0).max(0.0),
            (base[1] + src[1] - 1.0).max(0.0),
            (base[2] + src[2] - 1.0).max(0.0),
        ],
        BLEND_SUBTRACT => [
            (base[0] - src[0]).max(0.0),
            (base[1] - src[1]).max(0.0),
            (base[2] - src[2]).max(0.0),
        ],
        BLEND_LIGHTEN => [
            base[0].max(src[0]),
            base[1].max(src[1]),
            base[2].max(src[2]),
        ],
        BLEND_SCREEN => [
            base[0] + src[0] - base[0] * src[0],
            base[1] + src[1] - base[1] * src[1],
            base[2] + src[2] - base[2] * src[2],
        ],
        BLEND_COLOR_DODGE | BLEND_GLOW_DODGE => [
            channel_color_dodge(base[0], src[0]),
            channel_color_dodge(base[1], src[1]),
            channel_color_dodge(base[2], src[2]),
        ],
        BLEND_ADD | BLEND_ADD_GLOW => [
            (base[0] + src[0]).min(1.0),
            (base[1] + src[1]).min(1.0),
            (base[2] + src[2]).min(1.0),
        ],
        BLEND_OVERLAY => [
            channel_hard_light(src[0], base[0]),
            channel_hard_light(src[1], base[1]),
            channel_hard_light(src[2], base[2]),
        ],
        BLEND_SOFT_LIGHT => [
            channel_soft_light(base[0], src[0]),
            channel_soft_light(base[1], src[1]),
            channel_soft_light(base[2], src[2]),
        ],
        BLEND_HARD_LIGHT => [
            channel_hard_light(base[0], src[0]),
            channel_hard_light(base[1], src[1]),
            channel_hard_light(base[2], src[2]),
        ],
        BLEND_DIFFERENCE => [
            (base[0] - src[0]).abs(),
            (base[1] - src[1]).abs(),
            (base[2] - src[2]).abs(),
        ],
        BLEND_VIVID_LIGHT => [
            channel_vivid_light(base[0], src[0]),
            channel_vivid_light(base[1], src[1]),
            channel_vivid_light(base[2], src[2]),
        ],
        BLEND_LINEAR_LIGHT => [
            (base[0] + 2.0 * src[0] - 1.0).clamp(0.0, 1.0),
            (base[1] + 2.0 * src[1] - 1.0).clamp(0.0, 1.0),
            (base[2] + 2.0 * src[2] - 1.0).clamp(0.0, 1.0),
        ],
        BLEND_PIN_LIGHT => [
            if src[0] <= 0.5 {
                base[0].min(2.0 * src[0])
            } else {
                base[0].max(2.0 * src[0] - 1.0)
            },
            if src[1] <= 0.5 {
                base[1].min(2.0 * src[1])
            } else {
                base[1].max(2.0 * src[1] - 1.0)
            },
            if src[2] <= 0.5 {
                base[2].min(2.0 * src[2])
            } else {
                base[2].max(2.0 * src[2] - 1.0)
            },
        ],
        BLEND_HARD_MIX => [
            if base[0] + src[0] >= 1.0 { 1.0 } else { 0.0 },
            if base[1] + src[1] >= 1.0 { 1.0 } else { 0.0 },
            if base[2] + src[2] >= 1.0 { 1.0 } else { 0.0 },
        ],
        BLEND_EXCLUSION => [
            base[0] + src[0] - 2.0 * base[0] * src[0],
            base[1] + src[1] - 2.0 * base[1] * src[1],
            base[2] + src[2] - 2.0 * base[2] * src[2],
        ],
        BLEND_DARKER_COLOR => {
            if lum(src) < lum(base) {
                src
            } else {
                base
            }
        }
        BLEND_LIGHTER_COLOR => {
            if lum(src) > lum(base) {
                src
            } else {
                base
            }
        }
        BLEND_DIVIDE => [
            channel_divide(base[0], src[0]),
            channel_divide(base[1], src[1]),
            channel_divide(base[2], src[2]),
        ],
        BLEND_HUE => set_lum(set_sat(src, sat(base)), lum(base)),
        BLEND_SATURATION => set_lum(set_sat(base, sat(src)), lum(base)),
        BLEND_COLOR => set_lum(src, lum(base)),
        BLEND_BRIGHTNESS => set_lum(base, lum(src)),
        _ => src,
    }
}

/// Composite a single straight-RGBA foreground pixel `(src_rgb, alpha_s)` onto an existing
/// straight-RGBA8 destination pixel `dst_px` using Porter-Duff `Source-Over` + `blend_mode`.
///
/// Special handling for Clip Studio Paint's luminescence modes (`Add (Glow)` & `Glow Dodge`):
/// evaluates the unclamped light curve *before* alpha clamping so translucent brush/layer edges
/// retain vivid saturation and brightness rather than graying out toward SDR clamped white.
#[inline]
pub fn composite_pixel_into_rgba8(
    dst_px: &mut [u8; 4],
    src_rgb: [f32; 3],
    alpha_s: f32,
    blend_mode: u8,
) {
    if alpha_s <= ALPHA_EPS {
        return;
    }
    let a_s = alpha_s.clamp(0.0, 1.0);
    let a_b = (dst_px[3] as f32) * INV_255;

    if a_b <= ALPHA_EPS {
        dst_px[0] = (src_rgb[0].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
        dst_px[1] = (src_rgb[1].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
        dst_px[2] = (src_rgb[2].clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
        dst_px[3] = (a_s * 255.0 + 0.5) as u8;
        return;
    }

    let base_rgb = [
        (dst_px[0] as f32) * INV_255,
        (dst_px[1] as f32) * INV_255,
        (dst_px[2] as f32) * INV_255,
    ];

    let a_out = a_s + a_b * (1.0 - a_s);
    if a_out <= ALPHA_EPS {
        *dst_px = [0, 0, 0, 0];
        return;
    }
    let inv_a_out = 1.0 / a_out;

    let premul_out = match blend_mode {
        BLEND_NORMAL => {
            let w_s = a_s;
            let w_b = a_b * (1.0 - a_s);
            [
                w_s * src_rgb[0] + w_b * base_rgb[0],
                w_s * src_rgb[1] + w_b * base_rgb[1],
                w_s * src_rgb[2] + w_b * base_rgb[2],
            ]
        }
        BLEND_ADD_GLOW => {
            // Unclamped additive accumulation prior to alpha clamp:
            // (1 - a_s)*b + a_s*(b + s) = b + a_s*s, clamped to 1.0 over backdrop a_b.
            let w_unbacked = a_s * (1.0 - a_b);
            [
                w_unbacked * src_rgb[0] + a_b * (base_rgb[0] + a_s * src_rgb[0]).min(1.0),
                w_unbacked * src_rgb[1] + a_b * (base_rgb[1] + a_s * src_rgb[1]).min(1.0),
                w_unbacked * src_rgb[2] + a_b * (base_rgb[2] + a_s * src_rgb[2]).min(1.0),
            ]
        }
        BLEND_GLOW_DODGE => {
            // Unclamped Color Dodge accumulation prior to alpha clamp so semi-transparent
            // glow layers boost saturation & luminance without greying out.
            let w_unbacked = a_s * (1.0 - a_b);
            let glow_ch = |b: f32, s: f32| -> f32 {
                if b <= ALPHA_EPS {
                    0.0
                } else {
                    let unclamped_dodge = b / (1.0 - s).max(DODGE_DIV_FLOOR);
                    ((1.0 - a_s) * b + a_s * unclamped_dodge).min(1.0)
                }
            };
            [
                w_unbacked * src_rgb[0] + a_b * glow_ch(base_rgb[0], src_rgb[0]),
                w_unbacked * src_rgb[1] + a_b * glow_ch(base_rgb[1], src_rgb[1]),
                w_unbacked * src_rgb[2] + a_b * glow_ch(base_rgb[2], src_rgb[2]),
            ]
        }
        mode => {
            let blended = evaluate_blend_rgb(base_rgb, src_rgb, mode);
            let w_src_only = a_s * (1.0 - a_b);
            let w_overlap = a_s * a_b;
            let w_base_only = (1.0 - a_s) * a_b;
            [
                w_src_only * src_rgb[0] + w_overlap * blended[0] + w_base_only * base_rgb[0],
                w_src_only * src_rgb[1] + w_overlap * blended[1] + w_base_only * base_rgb[1],
                w_src_only * src_rgb[2] + w_overlap * blended[2] + w_base_only * base_rgb[2],
            ]
        }
    };

    dst_px[0] = ((premul_out[0] * inv_a_out).clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    dst_px[1] = ((premul_out[1] * inv_a_out).clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    dst_px[2] = ((premul_out[2] * inv_a_out).clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    dst_px[3] = (a_out.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
}

/// Precomputed 1D tent/bilinear filter tap run for separable premultiplied resampling.
#[derive(Default)]
struct FilterTable1D {
    starts: Vec<usize>,
    counts: Vec<u16>,
    indices: Vec<usize>,
    weights: Vec<f32>,
}

impl FilterTable1D {
    /// Build a 1D anti-aliased triangle (tent) resampling table mapping destination pixel indices
    /// `[dst_clip_start .. dst_clip_end)` into `[0 .. src_len)`.
    ///
    /// - Upscaling (`scale <= 1.0`): standard 2-tap bilinear interpolation (`radius = 1.0`).
    /// - Downscaling (`scale > 1.0`): area-preserving triangle filter (`radius = scale`) that
    ///   eliminates aliasing shimmer when scaling high-res overlay layers down onto the canvas.
    fn build(
        &mut self,
        src_len: usize,
        dst_origin_px: f32,
        dst_extent_px: f32,
        dst_clip_start: usize,
        dst_clip_end: usize,
    ) {
        self.starts.clear();
        self.counts.clear();
        self.indices.clear();
        self.weights.clear();

        let out_count = dst_clip_end.saturating_sub(dst_clip_start);
        if out_count == 0 || src_len == 0 || dst_extent_px <= ALPHA_EPS {
            return;
        }

        let scale = (src_len as f32) / dst_extent_px;
        let support = scale.max(1.0);
        let inv_support = 1.0 / support;
        let max_src = (src_len - 1) as isize;

        self.starts.reserve(out_count);
        self.counts.reserve(out_count);

        for dst_i in dst_clip_start..dst_clip_end {
            let center_src = (((dst_i as f32) + 0.5 - dst_origin_px) * scale) - 0.5;
            let left = (center_src - support).ceil() as isize;
            let right = (center_src + support).floor() as isize;

            let tap_start = self.indices.len();
            let mut weight_sum = 0.0_f32;

            if left > right {
                let clamped = (center_src.round() as isize).clamp(0, max_src) as usize;
                self.indices.push(clamped);
                self.weights.push(1.0);
                weight_sum = 1.0;
            } else {
                for s_idx in left..=right {
                    let dist = ((s_idx as f32) - center_src).abs();
                    let w = (1.0 - dist * inv_support).max(0.0);
                    if w > 0.0 {
                        let clamped = s_idx.clamp(0, max_src) as usize;
                        // Coalesce clamped edge taps so boundary pixels stay cache-friendly
                        if let Some(&last_idx) =
                            self.indices.get(tap_start..).and_then(|s| s.last())
                        {
                            if last_idx == clamped {
                                if let Some(last_w) = self.weights.last_mut() {
                                    *last_w += w;
                                    weight_sum += w;
                                    continue;
                                }
                            }
                        }
                        self.indices.push(clamped);
                        self.weights.push(w);
                        weight_sum += w;
                    }
                }
            }

            let count = self.indices.len() - tap_start;
            if count == 0 || weight_sum <= ALPHA_EPS {
                self.indices.truncate(tap_start);
                self.weights.truncate(tap_start);
                let clamped = (center_src.round() as isize).clamp(0, max_src) as usize;
                self.indices.push(clamped);
                self.weights.push(1.0);
                self.starts.push(tap_start);
                self.counts.push(1);
            } else {
                let inv_sum = 1.0 / weight_sum;
                for w in &mut self.weights[tap_start..] {
                    *w *= inv_sum;
                }
                self.starts.push(tap_start);
                self.counts.push(count as u16);
            }
        }
    }
}

#[derive(Default)]
struct CompositorScratch {
    x_table: FilterTable1D,
    y_table: FilterTable1D,
    /// Horizontal resampled premultiplied `[r*a, g*a, b*a, a]` buffer of shape `(needed_src_rows, clip_w)`.
    horiz_premul: Vec<[f32; 4]>,
}

/// Stateful multi-layer RGBA8 compositor executing inside WebAssembly linear memory.
///
/// Reuses its output canvas buffer and separable resampling scratch tables across frames
/// so interactive 60-120 Hz layer dragging, opacity sliding, and blend-mode hover previews
/// incur zero WASM heap churn.
#[wasm_bindgen]
#[derive(Default)]
pub struct LayerCompositor {
    width: usize,
    height: usize,
    has_drawn_pixels: bool,
    canvas_rgba: Vec<u8>,
    scratch: CompositorScratch,
}

#[wasm_bindgen]
impl LayerCompositor {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Prepare a transparent `[0, 0, 0, 0]` destination canvas of `(width, height)`.
    pub fn begin_frame(&mut self, width: usize, height: usize) -> Result<(), JsError> {
        if width == 0 || height == 0 {
            return Err(JsError::new(
                "Compositor frame width and height must be greater than zero.",
            ));
        }
        let byte_len = width
            .checked_mul(height)
            .and_then(|px| px.checked_mul(4))
            .ok_or_else(|| JsError::new("Compositor canvas dimensions overflow buffer size."))?;

        self.width = width;
        self.height = height;
        self.has_drawn_pixels = false;
        if self.canvas_rgba.len() != byte_len {
            self.canvas_rgba.resize(byte_len, 0);
        } else {
            self.canvas_rgba.fill(0);
        }
        Ok(())
    }

    /// Resample `src_rgba` (`src_width x src_height`) into the normalized destination rectangle
    /// `(dst_left, dst_top, dst_width, dst_height)` and composite onto the active frame using
    /// `opacity` (`[0.0, 1.0]`) and `blend_mode` (`0..=27`).
    #[allow(clippy::too_many_arguments)]
    pub fn composite_layer(
        &mut self,
        src_rgba: &[u8],
        src_width: usize,
        src_height: usize,
        dst_left: f32,
        dst_top: f32,
        dst_width: f32,
        dst_height: f32,
        opacity: f32,
        blend_mode: u8,
    ) -> Result<(), JsError> {
        if self.width == 0 || self.height == 0 {
            return Err(JsError::new(
                "LayerCompositor::begin_frame must be called before composite_layer.",
            ));
        }
        if src_width == 0 || src_height == 0 {
            return Ok(());
        }
        let expected_src_len = src_width
            .checked_mul(src_height)
            .and_then(|px| px.checked_mul(4))
            .ok_or_else(|| JsError::new("Layer dimensions overflow RGBA buffer size."))?;
        if src_rgba.len() != expected_src_len {
            return Err(JsError::new(&format!(
                "Invalid layer RGBA length: expected {} bytes for {}x{}, got {}.",
                expected_src_len,
                src_width,
                src_height,
                src_rgba.len()
            )));
        }

        if !dst_left.is_finite()
            || !dst_top.is_finite()
            || !dst_width.is_finite()
            || !dst_height.is_finite()
        {
            return Ok(());
        }

        let safe_opacity = if opacity.is_finite() {
            opacity.clamp(0.0, 1.0)
        } else {
            1.0
        };
        if safe_opacity <= ALPHA_EPS {
            return Ok(());
        }

        let mode = sanitize_blend_mode(blend_mode);
        let canvas_w_f = self.width as f32;
        let canvas_h_f = self.height as f32;

        let dx0 = dst_left * canvas_w_f;
        let dy0 = dst_top * canvas_h_f;
        let dw = dst_width * canvas_w_f;
        let dh = dst_height * canvas_h_f;
        if dw <= 0.25 || dh <= 0.25 {
            return Ok(());
        }

        // Fast Path: Exact 1:1 full-canvas aligned layer
        let is_exact_1to1 = src_width == self.width
            && src_height == self.height
            && dx0.abs() < 1e-3
            && dy0.abs() < 1e-3
            && (dw - canvas_w_f).abs() < 1e-3
            && (dh - canvas_h_f).abs() < 1e-3;

        if is_exact_1to1 {
            if !self.has_drawn_pixels && (safe_opacity - 1.0).abs() < 1e-5 {
                self.canvas_rgba.copy_from_slice(src_rgba);
                self.has_drawn_pixels = true;
                return Ok(());
            }

            let (dst_pixels, _) = self.canvas_rgba.as_chunks_mut::<4>();
            let (src_pixels, _) = src_rgba.as_chunks::<4>();
            for (dst_px, &src_px) in dst_pixels.iter_mut().zip(src_pixels.iter()) {
                if src_px[3] == 0 {
                    continue;
                }
                let a_s = (src_px[3] as f32) * INV_255 * safe_opacity;
                let src_rgb = [
                    (src_px[0] as f32) * INV_255,
                    (src_px[1] as f32) * INV_255,
                    (src_px[2] as f32) * INV_255,
                ];
                composite_pixel_into_rgba8(dst_px, src_rgb, a_s, mode);
            }
            self.has_drawn_pixels = true;
            return Ok(());
        }

        // Clipped destination pixel bounding box
        let clip_x0 = (dx0.floor().max(0.0) as usize).min(self.width);
        let clip_y0 = (dy0.floor().max(0.0) as usize).min(self.height);
        let clip_x1 = ((dx0 + dw).ceil().max(0.0) as usize).min(self.width);
        let clip_y1 = ((dy0 + dh).ceil().max(0.0) as usize).min(self.height);

        if clip_x0 >= clip_x1 || clip_y0 >= clip_y1 {
            return Ok(());
        }

        let clip_w = clip_x1 - clip_x0;
        let clip_h = clip_y1 - clip_y0;

        self.scratch
            .x_table
            .build(src_width, dx0, dw, clip_x0, clip_x1);
        self.scratch
            .y_table
            .build(src_height, dy0, dh, clip_y0, clip_y1);

        if self.scratch.x_table.starts.len() != clip_w
            || self.scratch.y_table.starts.len() != clip_h
        {
            return Ok(());
        }

        // Determine contiguous range of source rows referenced by y_table
        let mut min_src_y = src_height - 1;
        let mut max_src_y = 0usize;
        for &sy in &self.scratch.y_table.indices {
            if sy < min_src_y {
                min_src_y = sy;
            }
            if sy > max_src_y {
                max_src_y = sy;
            }
        }
        let needed_src_rows = max_src_y - min_src_y + 1;
        let horiz_len = needed_src_rows.saturating_mul(clip_w);
        if self.scratch.horiz_premul.len() < horiz_len {
            self.scratch.horiz_premul.resize(horiz_len, [0.0; 4]);
        }

        // Pass 1: Horizontal premultiplied-alpha filtering across needed source rows
        let (src_pixels, _) = src_rgba.as_chunks::<4>();
        for local_sy in 0..needed_src_rows {
            let sy = min_src_y + local_sy;
            let src_row = &src_pixels[sy * src_width..(sy + 1) * src_width];
            let dst_horiz_row =
                &mut self.scratch.horiz_premul[local_sy * clip_w..(local_sy + 1) * clip_w];

            for (cx, out_pm) in dst_horiz_row.iter_mut().enumerate() {
                let t_start = self.scratch.x_table.starts[cx];
                let t_count = self.scratch.x_table.counts[cx] as usize;
                let taps_idx = &self.scratch.x_table.indices[t_start..t_start + t_count];
                let taps_w = &self.scratch.x_table.weights[t_start..t_start + t_count];

                let mut acc_r = 0.0_f32;
                let mut acc_g = 0.0_f32;
                let mut acc_b = 0.0_f32;
                let mut acc_a = 0.0_f32;

                for (&sx, &w) in taps_idx.iter().zip(taps_w.iter()) {
                    let px = src_row[sx];
                    if px[3] != 0 {
                        let a = (px[3] as f32) * INV_255;
                        let wa = w * a;
                        acc_r += ((px[0] as f32) * INV_255) * wa;
                        acc_g += ((px[1] as f32) * INV_255) * wa;
                        acc_b += ((px[2] as f32) * INV_255) * wa;
                        acc_a += wa;
                    }
                }
                *out_pm = [acc_r, acc_g, acc_b, acc_a];
            }
        }

        // Pass 2: Vertical premultiplied-alpha filtering + unpremultiply + BlendMode composite
        let (canvas_pixels, _) = self.canvas_rgba.as_chunks_mut::<4>();
        for cy in 0..clip_h {
            let dst_y = clip_y0 + cy;
            let dst_row =
                &mut canvas_pixels[dst_y * self.width + clip_x0..dst_y * self.width + clip_x1];

            let y_start = self.scratch.y_table.starts[cy];
            let y_count = self.scratch.y_table.counts[cy] as usize;
            let y_idx = &self.scratch.y_table.indices[y_start..y_start + y_count];
            let y_w = &self.scratch.y_table.weights[y_start..y_start + y_count];

            for (cx, dst_px) in dst_row.iter_mut().enumerate() {
                // Smooth sub-pixel boundary coverage feathering at rectangle edges
                let px_left = (clip_x0 + cx) as f32;
                let px_top = dst_y as f32;
                let cov_x = (px_left + 1.0).min(dx0 + dw) - px_left.max(dx0);
                let cov_y = (px_top + 1.0).min(dy0 + dh) - px_top.max(dy0);
                if cov_x <= 0.0 || cov_y <= 0.0 {
                    continue;
                }
                let edge_coverage = (cov_x * cov_y).clamp(0.0, 1.0);

                let mut pm_r = 0.0_f32;
                let mut pm_g = 0.0_f32;
                let mut pm_b = 0.0_f32;
                let mut pm_a = 0.0_f32;

                for (&sy, &wy) in y_idx.iter().zip(y_w.iter()) {
                    let pm = self.scratch.horiz_premul[(sy - min_src_y) * clip_w + cx];
                    pm_r += pm[0] * wy;
                    pm_g += pm[1] * wy;
                    pm_b += pm[2] * wy;
                    pm_a += pm[3] * wy;
                }

                if pm_a <= ALPHA_EPS {
                    continue;
                }

                let inv_pm_a = 1.0 / pm_a;
                let straight_rgb = [
                    (pm_r * inv_pm_a).clamp(0.0, 1.0),
                    (pm_g * inv_pm_a).clamp(0.0, 1.0),
                    (pm_b * inv_pm_a).clamp(0.0, 1.0),
                ];
                let effective_alpha = (pm_a.clamp(0.0, 1.0)) * safe_opacity * edge_coverage;
                composite_pixel_into_rgba8(dst_px, straight_rgb, effective_alpha, mode);
            }
        }

        self.has_drawn_pixels = true;
        Ok(())
    }

    /// Composite the finished RGBA frame over an opaque solid background color (e.g. `#ffffff`
    /// for JPEG export, which lacks an alpha channel) *after* all layer blend modes have been
    /// evaluated against true canvas transparency.
    pub fn flatten_onto_solid_rgb(&mut self, bg_r: u8, bg_g: u8, bg_b: u8) {
        let br = bg_r as f32;
        let bg = bg_g as f32;
        let bb = bg_b as f32;
        let (pixels, _) = self.canvas_rgba.as_chunks_mut::<4>();
        for px in pixels {
            if px[3] == 255 {
                continue;
            }
            if px[3] == 0 {
                *px = [bg_r, bg_g, bg_b, 255];
                continue;
            }
            let a = (px[3] as f32) * INV_255;
            let inv_a = 1.0 - a;
            px[0] = ((px[0] as f32) * a + br * inv_a + 0.5).clamp(0.0, 255.0) as u8;
            px[1] = ((px[1] as f32) * a + bg * inv_a + 0.5).clamp(0.0, 255.0) as u8;
            px[2] = ((px[2] as f32) * a + bb * inv_a + 0.5).clamp(0.0, 255.0) as u8;
            px[3] = 255;
        }
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    pub fn rgba_ptr(&self) -> *const u8 {
        self.canvas_rgba.as_ptr()
    }

    pub fn rgba_len(&self) -> usize {
        self.canvas_rgba.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_blend_mode_clamps_unknown_codes_to_normal() {
        assert_eq!(sanitize_blend_mode(BLEND_NORMAL), BLEND_NORMAL);
        assert_eq!(sanitize_blend_mode(BLEND_SOFT_LIGHT), BLEND_SOFT_LIGHT);
        assert_eq!(sanitize_blend_mode(BLEND_BRIGHTNESS), BLEND_BRIGHTNESS);
        assert_eq!(sanitize_blend_mode(28), BLEND_NORMAL);
        assert_eq!(sanitize_blend_mode(255), BLEND_NORMAL);
    }

    #[test]
    fn all_28_blend_modes_stay_finite_and_bounded_across_extremes() {
        let samples: [[f32; 3]; 7] = [
            [0.0, 0.0, 0.0],
            [1.0, 1.0, 1.0],
            [0.5, 0.5, 0.5],
            [0.85, 0.25, 0.15],
            [0.10, 0.60, 0.92],
            [0.001, 0.999, 0.5],
            [0.25, 0.25, 0.25],
        ];

        for mode in 0..=MAX_BLEND_MODE_CODE {
            for &b in &samples {
                for &s in &samples {
                    let out = evaluate_blend_rgb(b, s, mode);
                    for ch in out {
                        assert!(
                            ch.is_finite() && (0.0..=1.0).contains(&ch),
                            "mode {mode} produced out-of-range channel {ch} for b={b:?}, s={s:?}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn darken_lighten_multiply_screen_and_soft_light_follow_csp_math() {
        let base = [0.60, 0.30, 0.50];
        let src = [0.25, 0.80, 0.50];

        // Darken: min(base, src)
        let darken = evaluate_blend_rgb(base, src, BLEND_DARKEN);
        assert!((darken[0] - 0.25).abs() < 1e-5);
        assert!((darken[1] - 0.30).abs() < 1e-5);
        assert!((darken[2] - 0.50).abs() < 1e-5);

        // Lighten: max(base, src)
        let lighten = evaluate_blend_rgb(base, src, BLEND_LIGHTEN);
        assert!((lighten[0] - 0.60).abs() < 1e-5);
        assert!((lighten[1] - 0.80).abs() < 1e-5);

        // Multiply: base * src (white = identity)
        let mult = evaluate_blend_rgb(base, [1.0, 1.0, 1.0], BLEND_MULTIPLY);
        assert_eq!(mult, base);
        let mult2 = evaluate_blend_rgb([0.5, 0.4, 0.8], [0.5, 0.5, 0.25], BLEND_MULTIPLY);
        assert!((mult2[0] - 0.25).abs() < 1e-5);
        assert!((mult2[1] - 0.20).abs() < 1e-5);
        assert!((mult2[2] - 0.20).abs() < 1e-5);

        // Screen: black = identity
        let scr_id = evaluate_blend_rgb(base, [0.0, 0.0, 0.0], BLEND_SCREEN);
        assert_eq!(scr_id, base);

        // Soft Light: 50% gray (0.5) is exact neutral identity
        let soft_neutral =
            evaluate_blend_rgb([0.12, 0.50, 0.82], [0.5, 0.5, 0.5], BLEND_SOFT_LIGHT);
        assert!((soft_neutral[0] - 0.12).abs() < 1e-5);
        assert!((soft_neutral[1] - 0.50).abs() < 1e-5);
        assert!((soft_neutral[2] - 0.82).abs() < 1e-5);

        // Soft Light darkens below 0.5 and brightens above 0.5 gently without clipping to 0 or 1
        let soft_dark = evaluate_blend_rgb([0.5, 0.5, 0.5], [0.2, 0.2, 0.2], BLEND_SOFT_LIGHT);
        let soft_bright = evaluate_blend_rgb([0.5, 0.5, 0.5], [0.8, 0.8, 0.8], BLEND_SOFT_LIGHT);
        assert!(soft_dark[0] < 0.5 && soft_dark[0] > 0.25);
        assert!(soft_bright[0] > 0.5 && soft_bright[0] < 0.75);
    }

    #[test]
    fn add_glow_and_glow_dodge_outshine_standard_modes_on_translucent_layers() {
        // Opaque dark blue base: [26, 51, 153, 255] (~0.10, 0.20, 0.60)
        let base_px = [26u8, 51, 153, 255];
        let bright_src = [0.85_f32, 0.85, 0.90];
        let half_alpha = 0.50;

        let mut std_add = base_px;
        let mut glow_add = base_px;
        composite_pixel_into_rgba8(&mut std_add, bright_src, half_alpha, BLEND_ADD);
        composite_pixel_into_rgba8(&mut glow_add, bright_src, half_alpha, BLEND_ADD_GLOW);
        // On blue channel: 0.60 + 0.90 = 1.50 > 1.0 -> standard Add clamps to 1.0 before 50% lerp (0.80 = 204),
        // whereas Add (Glow) accumulates 0.60 + 0.5*0.90 = 1.05 -> 1.0 (255)!
        assert!(
            glow_add[2] > std_add[2],
            "Add (Glow) ({}) must be brighter than standard Add ({}) on semi-transparent bright stroke",
            glow_add[2],
            std_add[2]
        );

        let mut std_dodge = base_px;
        let mut glow_dodge = base_px;
        composite_pixel_into_rgba8(&mut std_dodge, bright_src, half_alpha, BLEND_COLOR_DODGE);
        composite_pixel_into_rgba8(&mut glow_dodge, bright_src, half_alpha, BLEND_GLOW_DODGE);
        assert!(
            glow_dodge[2] > std_dodge[2],
            "Glow Dodge ({}) must preserve stronger glow than Color Dodge ({}) on semi-transparent layer",
            glow_dodge[2],
            std_dodge[2]
        );
    }

    #[test]
    fn hsl_component_modes_preserve_target_luminosity_and_hue() {
        let vivid_red = [0.90, 0.10, 0.10];
        let muted_teal = [0.25, 0.45, 0.45];

        // Color mode takes Hue+Sat from src (vivid_red) and Luma from base (muted_teal)
        let colored = evaluate_blend_rgb(muted_teal, vivid_red, BLEND_COLOR);
        assert!((lum(colored) - lum(muted_teal)).abs() < 1e-4);
        assert!(colored[0] > colored[1] && colored[0] > colored[2]);

        // Brightness mode takes Luma from src and Hue+Sat from base
        let re_lit = evaluate_blend_rgb(vivid_red, muted_teal, BLEND_BRIGHTNESS);
        assert!((lum(re_lit) - lum(muted_teal)).abs() < 1e-4);
        assert!(re_lit[0] > re_lit[1]);

        // Saturation with grayscale src (sat = 0) produces neutral gray at base's luma
        let desat = evaluate_blend_rgb(vivid_red, [0.5, 0.5, 0.5], BLEND_SATURATION);
        assert!((desat[0] - desat[1]).abs() < 1e-4);
        assert!((desat[1] - desat[2]).abs() < 1e-4);
        assert!((lum(desat) - lum(vivid_red)).abs() < 1e-4);
    }

    #[test]
    fn compositor_resamples_without_dark_alpha_halos_and_flattens_jpeg() {
        let mut comp = LayerCompositor::new();
        comp.begin_frame(4, 4).expect("begin_frame should succeed");

        // Base: solid white 4x4
        let white_base = vec![255u8; 4 * 4 * 4];
        comp.composite_layer(&white_base, 4, 4, 0.0, 0.0, 1.0, 1.0, 1.0, BLEND_NORMAL)
            .expect("base composite should succeed");

        // Overlay: 4x4 half opaque white [255,255,255,255], half transparent black [0,0,0,0],
        // scaled down to 0.5x0.5 in center -> premultiplied resampling must keep RGB pure white (255), NOT gray!
        let mut cutout = vec![0u8; 4 * 4 * 4];
        for px in cutout.as_chunks_mut::<4>().0.iter_mut().take(8) {
            *px = [255, 255, 255, 255];
        }
        comp.composite_layer(&cutout, 4, 4, 0.25, 0.25, 0.5, 0.5, 1.0, BLEND_NORMAL)
            .expect("cutout overlay composite should succeed");

        let out = unsafe { std::slice::from_raw_parts(comp.rgba_ptr(), comp.rgba_len()) };
        for px in out.as_chunks::<4>().0 {
            assert_eq!(
                *px,
                [255, 255, 255, 255],
                "white cutout over white base must have zero dark fringe halo, got {px:?}"
            );
        }

        // Test transparent canvas + 50% opacity red layer flattened onto white for JPEG
        comp.begin_frame(2, 2).unwrap();
        let red = [255u8, 0, 0, 255].repeat(4);
        comp.composite_layer(&red, 2, 2, 0.0, 0.0, 1.0, 1.0, 0.5, BLEND_NORMAL)
            .unwrap();
        comp.flatten_onto_solid_rgb(255, 255, 255);
        let flat = unsafe { std::slice::from_raw_parts(comp.rgba_ptr(), comp.rgba_len()) };
        assert_eq!(flat[0], 255);
        assert!((flat[1] as i32 - 127).abs() <= 1);
        assert!((flat[2] as i32 - 127).abs() <= 1);
        assert_eq!(flat[3], 255);
    }
}
