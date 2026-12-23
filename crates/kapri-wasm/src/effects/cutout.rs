//! Perceptual CIELAB Color & Edge-Stopped Backdrop Removal, Interactive Capsule Brush Overrides,
//! Edge Shift / Feather Matting, and Linear-RGB Foreground Color Decontamination.
//!
//! Designed for zero heap allocations during 60 FPS refinement slider drags and real-time brush strokes.

use kornia_image::{Image, ImageSize};
use wasm_bindgen::prelude::*;

pub const CUTOUT_SOURCE_NONE: u8 = 0;
pub const CUTOUT_SOURCE_COLOR_AUTO_BORDER: u8 = 2;
pub const CUTOUT_SOURCE_COLOR_SEED_CONTIGUOUS: u8 = 3;
pub const CUTOUT_SOURCE_COLOR_SEED_GLOBAL: u8 = 4;
pub const CUTOUT_SOURCE_BRUSH_ONLY: u8 = 5;

pub const CUTOUT_VIEW_COMPOSITE: u8 = 0;
pub const CUTOUT_VIEW_RUBY_OVERLAY: u8 = 1;
pub const CUTOUT_VIEW_ALPHA_MATTE: u8 = 2;

const MAX_BRUSH_STROKES: usize = 2048;
const MAX_POINTS_PER_STROKE: usize = 4096;

#[derive(Clone, Debug, PartialEq)]
pub struct BrushStroke {
    /// `true` = Restore (+1.0), `false` = Erase (0.0)
    pub restore: bool,
    /// Brush radius as a fraction of `max(src_width, src_height)` in `[0.001, 0.25]`
    pub radius_norm: f32,
    /// Edge hardness in `[0.0, 1.0]` (`1.0` = crisp edge, `0.0` = soft Gaussian-like falloff)
    pub hardness: f32,
    /// Normalized `[x, y]` stroke polyline vertices in `[0.0, 1.0]` source coordinates
    pub points: Vec<[f32; 2]>,
}

/// Resolution-independent Background Cutout, Edge Matting, Color Key, and Brush parameters.
#[wasm_bindgen]
#[derive(Clone, Debug, PartialEq)]
pub struct CutoutParams {
    pub enabled: bool,
    pub source_mode: u8,
    pub invert: bool,
    pub color_tolerance: f32,
    pub color_softness: f32,
    pub edge_stop: f32,
    pub seed_x: f32,
    pub seed_y: f32,
    pub has_seed: bool,
    pub edge_shift: f32,
    pub feather: f32,
    pub defringe: f32,
    pub trim_to_subject: bool,
    pub view_mode: u8,
    strokes: Vec<BrushStroke>,
}

impl Default for CutoutParams {
    fn default() -> Self {
        Self {
            enabled: false,
            source_mode: CUTOUT_SOURCE_NONE,
            invert: false,
            color_tolerance: 24.0,
            color_softness: 8.0,
            edge_stop: 0.45,
            seed_x: 0.05,
            seed_y: 0.05,
            has_seed: false,
            edge_shift: 0.0,
            feather: 0.08,
            defringe: 0.65,
            trim_to_subject: false,
            view_mode: CUTOUT_VIEW_COMPOSITE,
            strokes: Vec::new(),
        }
    }
}

fn finite_or(val: f32, fallback: f32) -> f32 {
    if val.is_finite() {
        val
    } else {
        fallback
    }
}

pub fn sanitize_cutout_source(code: u8) -> u8 {
    match code {
        CUTOUT_SOURCE_COLOR_AUTO_BORDER
        | CUTOUT_SOURCE_COLOR_SEED_CONTIGUOUS
        | CUTOUT_SOURCE_COLOR_SEED_GLOBAL
        | CUTOUT_SOURCE_BRUSH_ONLY => code,
        _ => CUTOUT_SOURCE_NONE,
    }
}

pub fn sanitize_cutout_view(code: u8) -> u8 {
    if code <= CUTOUT_VIEW_ALPHA_MATTE {
        code
    } else {
        CUTOUT_VIEW_COMPOSITE
    }
}

/// Unpack flat `[mode_code, radius_norm, hardness, point_count, x0, y0, x1, y1, ...]` slice
/// into validated [`BrushStroke`] records.
pub fn unpack_brush_strokes(packed: &[f32]) -> Vec<BrushStroke> {
    let mut strokes = Vec::new();
    let mut idx = 0usize;
    while idx + 4 <= packed.len() && strokes.len() < MAX_BRUSH_STROKES {
        let mode_val = finite_or(packed[idx], 0.0);
        let radius_norm = finite_or(packed[idx + 1], 0.025).clamp(0.001, 0.25);
        let hardness = finite_or(packed[idx + 2], 0.5).clamp(0.0, 1.0);
        let raw_count = finite_or(packed[idx + 3], 0.0);
        idx += 4;

        if raw_count < 1.0 {
            continue;
        }
        let count = (raw_count.round() as usize).min(MAX_POINTS_PER_STROKE);
        let coords_needed = match count.checked_mul(2) {
            Some(n) => n,
            None => break,
        };
        if idx + coords_needed > packed.len() {
            break;
        }

        let mut pts = Vec::with_capacity(count);
        for &[px, py] in packed[idx..(idx + coords_needed)].as_chunks::<2>().0 {
            if px.is_finite() && py.is_finite() {
                pts.push([px.clamp(0.0, 1.0), py.clamp(0.0, 1.0)]);
            }
        }
        idx += coords_needed;

        if !pts.is_empty() {
            strokes.push(BrushStroke {
                restore: mode_val >= 0.5,
                radius_norm,
                hardness,
                points: pts,
            });
        }
    }
    strokes
}

/// Pack validated [`BrushStroke`] records back into the flat float format.
pub fn pack_brush_strokes(strokes: &[BrushStroke]) -> Vec<f32> {
    let mut out = Vec::new();
    for s in strokes.iter().take(MAX_BRUSH_STROKES) {
        if s.points.is_empty() {
            continue;
        }
        let count = s.points.len().min(MAX_POINTS_PER_STROKE);
        out.push(if s.restore { 1.0 } else { 0.0 });
        out.push(s.radius_norm.clamp(0.001, 0.25));
        out.push(s.hardness.clamp(0.0, 1.0));
        out.push(count as f32);
        for &[px, py] in &s.points[..count] {
            out.push(px.clamp(0.0, 1.0));
            out.push(py.clamp(0.0, 1.0));
        }
    }
    out
}

#[wasm_bindgen]
impl CutoutParams {
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(constructor)]
    pub fn new(
        enabled: bool,
        source_mode: u8,
        invert: bool,
        color_tolerance: f32,
        color_softness: f32,
        edge_stop: f32,
        seed_x: f32,
        seed_y: f32,
        has_seed: bool,
        edge_shift: f32,
        feather: f32,
        defringe: f32,
        trim_to_subject: bool,
        view_mode: u8,
    ) -> Self {
        Self {
            enabled,
            source_mode,
            invert,
            color_tolerance,
            color_softness,
            edge_stop,
            seed_x,
            seed_y,
            has_seed,
            edge_shift,
            feather,
            defringe,
            trim_to_subject,
            view_mode,
            strokes: Vec::new(),
        }
        .sanitized()
    }

    /// Attach manual Restore/Erase brush strokes packed as
    /// `[mode_code, radius_norm, hardness, point_count, x0, y0, ...]`.
    pub fn set_brush_strokes(&mut self, packed_strokes: &[f32]) {
        self.strokes = unpack_brush_strokes(packed_strokes);
    }

    pub fn brush_strokes_flat(&self) -> Vec<f32> {
        pack_brush_strokes(&self.strokes)
    }

    pub fn neutral() -> Self {
        Self::default()
    }

    /// True when cutout masking is disabled or has no active segmentation source or brush strokes.
    pub fn is_neutral(&self) -> bool {
        if !self.enabled {
            return true;
        }
        let mode = sanitize_cutout_source(self.source_mode);
        if mode == CUTOUT_SOURCE_NONE {
            return self.strokes.is_empty();
        }
        if mode == CUTOUT_SOURCE_BRUSH_ONLY && !self.invert && self.strokes.is_empty() {
            return true;
        }
        false
    }
}

impl CutoutParams {
    pub fn sanitized(self) -> Self {
        Self {
            enabled: self.enabled,
            source_mode: sanitize_cutout_source(self.source_mode),
            invert: self.invert,
            color_tolerance: finite_or(self.color_tolerance, 24.0).clamp(1.0, 100.0),
            color_softness: finite_or(self.color_softness, 8.0).clamp(0.0, 50.0),
            edge_stop: finite_or(self.edge_stop, 0.45).clamp(0.0, 1.0),
            seed_x: finite_or(self.seed_x, 0.05).clamp(0.0, 1.0),
            seed_y: finite_or(self.seed_y, 0.05).clamp(0.0, 1.0),
            has_seed: self.has_seed,
            edge_shift: finite_or(self.edge_shift, 0.0).clamp(-1.0, 1.0),
            feather: finite_or(self.feather, 0.08).clamp(0.0, 1.0),
            defringe: finite_or(self.defringe, 0.65).clamp(0.0, 1.0),
            trim_to_subject: self.trim_to_subject,
            view_mode: sanitize_cutout_view(self.view_mode),
            strokes: self.strokes,
        }
    }

    pub fn strokes(&self) -> &[BrushStroke] {
        &self.strokes
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ColorKeyCacheKey {
    mode: u8,
    tol_bits: u32,
    soft_bits: u32,
    edge_bits: u32,
    seed_x_bits: u32,
    seed_y_bits: u32,
    has_seed: bool,
}

impl ColorKeyCacheKey {
    fn from_params(p: &CutoutParams) -> Self {
        Self {
            mode: p.source_mode,
            tol_bits: p.color_tolerance.to_bits(),
            soft_bits: p.color_softness.to_bits(),
            edge_bits: p.edge_stop.to_bits(),
            seed_x_bits: p.seed_x.to_bits(),
            seed_y_bits: p.seed_y.to_bits(),
            has_seed: p.has_seed,
        }
    }
}

/// Per-resolution-tier (`preview` or `full`) caches and scratch memory for non-destructive cutouts.
#[derive(Default)]
pub struct CutoutTierState {
    /// Lazily computed CIELAB `(L*, a*, b*)` buffer for instant perceptual color/backdrop keying.
    lab_cache: Option<Vec<[f32; 3]>>,
    /// Lazily computed normalized `[0.0, 1.0]` Sobel luminance gradient magnitude for edge stopping.
    sobel_cache: Option<Vec<f32>>,
    /// Cached pre-refinement color-key probability map.
    color_matte_cache: Option<(ColorKeyCacheKey, Vec<f32>)>,
    /// Final refined source-space alpha matte `[0.0, 1.0]` for the current render pass.
    pub active_matte: Vec<f32>,
    // Scratch buffers reused across frames
    blur_tmp: Vec<f32>,
    blur_aux: Vec<f32>,
    flood_state: Vec<u8>,
    flood_dist: Vec<f32>,
    flood_queue: Vec<u32>,
    defringe_r: Vec<f32>,
    defringe_g: Vec<f32>,
    defringe_b: Vec<f32>,
    defringe_w: Vec<f32>,
}

impl CutoutTierState {
    pub fn new() -> Self {
        Self::default()
    }

    fn ensure_lab_and_sobel(&mut self, linear_src: &Image<f32, 3>) {
        let w = linear_src.width();
        let h = linear_src.height();
        let total = w * h;
        if self
            .lab_cache
            .as_ref()
            .is_some_and(|buf| buf.len() == total)
            && self
                .sobel_cache
                .as_ref()
                .is_some_and(|buf| buf.len() == total)
        {
            return;
        }

        let mut lab = Vec::with_capacity(total);
        for &[r, g, b] in linear_src.as_slice().as_chunks::<3>().0 {
            lab.push(linear_srgb_to_cielab(r, g, b));
        }

        let mut sobel = vec![0.0_f32; total];
        if w >= 2 && h >= 2 {
            for y in 0..h {
                let ym = y.saturating_sub(1);
                let yp = (y + 1).min(h - 1);
                for x in 0..w {
                    let xm = x.saturating_sub(1);
                    let xp = (x + 1).min(w - 1);

                    let l_tl = lab[ym * w + xm][0];
                    let l_tc = lab[ym * w + x][0];
                    let l_tr = lab[ym * w + xp][0];
                    let l_ml = lab[y * w + xm][0];
                    let l_mr = lab[y * w + xp][0];
                    let l_bl = lab[yp * w + xm][0];
                    let l_bc = lab[yp * w + x][0];
                    let l_br = lab[yp * w + xp][0];

                    let gx = -l_tl + l_tr - 2.0 * l_ml + 2.0 * l_mr - l_bl + l_br;
                    let gy = -l_tl - 2.0 * l_tc - l_tr + l_bl + 2.0 * l_bc + l_br;
                    let mag = (gx * gx + gy * gy).sqrt() / 115.0;
                    sobel[y * w + x] = mag.clamp(0.0, 1.0);
                }
            }
        }

        self.lab_cache = Some(lab);
        self.sobel_cache = Some(sobel);
    }

    /// Evaluate the complete source-space foreground alpha matte `[0.0, 1.0]` into `self.active_matte`.
    /// Returns `true` if an active cutout matte was produced (and `self.active_matte` has length `w * h`).
    pub fn evaluate_matte(
        &mut self,
        params: &CutoutParams,
        linear_src: &Image<f32, 3>,
        res_scale: f32,
    ) -> bool {
        if params.is_neutral() {
            return false;
        }

        let w = linear_src.width();
        let h = linear_src.height();
        let total = w * h;
        if total == 0 {
            return false;
        }

        let mode = sanitize_cutout_source(params.source_mode);
        self.active_matte.resize(total, 1.0);

        // 1. Base Segmentation Matte
        match mode {
            CUTOUT_SOURCE_COLOR_AUTO_BORDER
            | CUTOUT_SOURCE_COLOR_SEED_CONTIGUOUS
            | CUTOUT_SOURCE_COLOR_SEED_GLOBAL => {
                let key = ColorKeyCacheKey::from_params(params);
                let cache_hit = self
                    .color_matte_cache
                    .as_ref()
                    .is_some_and(|(k, buf)| *k == key && buf.len() == total);
                if !cache_hit {
                    self.ensure_lab_and_sobel(linear_src);
                    let computed = self.compute_color_key_matte(params, w, h);
                    self.color_matte_cache = Some((key, computed));
                }
                if let Some((_, ref cached)) = self.color_matte_cache {
                    self.active_matte.copy_from_slice(cached);
                }
            }
            CUTOUT_SOURCE_BRUSH_ONLY | CUTOUT_SOURCE_NONE => {
                self.active_matte.fill(1.0);
            }
            _ => {
                self.active_matte.fill(1.0);
            }
        }

        // 2. Optional Foreground/Background Inversion (applied before Edge Shift / Feather / Brush
        //    so choke/expand and Restore/Erase brushes always operate consistently on the kept region)
        if params.invert {
            for a in &mut self.active_matte {
                *a = (1.0 - *a).clamp(0.0, 1.0);
            }
        }

        // 3. Sub-pixel Smooth Edge Shift (Choke < 0 / Expand > 0)
        let scale = res_scale.max(1.0);
        if params.edge_shift.abs() > 1e-3 && mode != CUTOUT_SOURCE_BRUSH_ONLY {
            let shift = params.edge_shift.clamp(-1.0, 1.0);
            let radius = ((shift.abs() * 5.0 * scale).round() as usize).clamp(1, 32);
            self.blur_tmp.resize(total, 0.0);
            self.blur_aux.resize(total, 0.0);
            box_mean_2d(
                &self.active_matte,
                &mut self.blur_aux,
                &mut self.blur_tmp,
                w,
                h,
                radius,
            );

            // Positive shift lowers the iso-contour threshold (< 0.5) to expand foreground;
            // negative shift raises the iso-contour threshold (> 0.5) to choke/tighten halos.
            let strength = shift.abs();
            let threshold = (0.5 - 0.36 * shift).clamp(0.08, 0.92);
            let half_band = (0.16 + 0.10 * (1.0 - strength)).max(0.05);
            let lo = (threshold - half_band).clamp(0.0, 0.98);
            let hi = (threshold + half_band).clamp(lo + 0.02, 1.0);

            for (orig, &blurred) in self.active_matte.iter_mut().zip(self.blur_aux.iter()) {
                let shifted = smoothstep(lo, hi, blurred);
                *orig = *orig + (shifted - *orig) * strength.sqrt();
            }
        }

        // 4. Separable 2-Pass Edge Feathering (Gaussian approximation)
        if params.feather > 1e-3 {
            let f_radius = ((params.feather * 8.0 * scale).round() as usize).clamp(0, 40);
            if f_radius >= 1 {
                self.blur_tmp.resize(total, 0.0);
                self.blur_aux.resize(total, 0.0);
                box_mean_2d(
                    &self.active_matte,
                    &mut self.blur_aux,
                    &mut self.blur_tmp,
                    w,
                    h,
                    f_radius,
                );
                box_mean_2d(
                    &self.blur_aux,
                    &mut self.active_matte,
                    &mut self.blur_tmp,
                    w,
                    h,
                    (f_radius / 2).max(1),
                );
            }
        }

        // 5. Interactive Restore (+) / Erase (-) Capsule Brush Overrides
        if !params.strokes().is_empty() {
            rasterize_brush_strokes(&mut self.active_matte, w, h, params.strokes());
        }

        true
    }

    fn compute_color_key_matte(&mut self, params: &CutoutParams, w: usize, h: usize) -> Vec<f32> {
        let total = w * h;
        let mut matte = vec![1.0_f32; total];
        let (Some(ref lab), Some(ref sobel)) = (&self.lab_cache, &self.sobel_cache) else {
            return matte;
        };

        let tol = params.color_tolerance.clamp(1.0, 100.0);
        let soft = params.color_softness.clamp(0.0, 50.0).max(1.25);

        if params.source_mode == CUTOUT_SOURCE_COLOR_SEED_GLOBAL {
            let seed_lab = sample_seed_lab(lab, w, h, params.seed_x, params.seed_y);
            for (out_a, &px_lab) in matte.iter_mut().zip(lab.iter()) {
                let de = delta_e_76(px_lab, seed_lab);
                *out_a = smoothstep(tol, tol + soft, de);
            }
            return matte;
        }

        // Contiguous Edge-Stopped Flood Fill (either Auto-Border or Eyedropper Seed)
        self.flood_state.clear();
        self.flood_state.resize(total, 0);
        self.flood_dist.clear();
        self.flood_dist.resize(total, f32::INFINITY);
        self.flood_queue.clear();

        let centroids: Vec<[f32; 3]> =
            if params.source_mode == CUTOUT_SOURCE_COLOR_SEED_CONTIGUOUS && params.has_seed {
                vec![sample_seed_lab(lab, w, h, params.seed_x, params.seed_y)]
            } else {
                extract_border_backdrop_centroids(lab, w, h)
            };

        if centroids.is_empty() {
            return matte;
        }

        // Precompute min perceptual Delta-E to backdrop centroid palette
        for (idx, &px_lab) in lab.iter().enumerate() {
            let mut min_de = f32::INFINITY;
            for &c in &centroids {
                let d = delta_e_76(px_lab, c);
                if d < min_de {
                    min_de = d;
                }
            }
            self.flood_dist[idx] = min_de;
        }

        // Seed flood queue
        if params.source_mode == CUTOUT_SOURCE_COLOR_SEED_CONTIGUOUS && params.has_seed {
            let sx = ((params.seed_x * (w as f32)).floor() as usize).min(w.saturating_sub(1));
            let sy = ((params.seed_y * (h as f32)).floor() as usize).min(h.saturating_sub(1));
            let s_idx = sy * w + sx;
            self.flood_state[s_idx] = 1;
            self.flood_queue.push(s_idx as u32);
        } else {
            for x in 0..w {
                let top = x;
                if self.flood_dist[top] <= tol && self.flood_state[top] == 0 {
                    self.flood_state[top] = 1;
                    self.flood_queue.push(top as u32);
                }
                let bot = (h - 1) * w + x;
                if self.flood_dist[bot] <= tol && self.flood_state[bot] == 0 {
                    self.flood_state[bot] = 1;
                    self.flood_queue.push(bot as u32);
                }
            }
            for y in 1..h.saturating_sub(1) {
                let left = y * w;
                if self.flood_dist[left] <= tol && self.flood_state[left] == 0 {
                    self.flood_state[left] = 1;
                    self.flood_queue.push(left as u32);
                }
                let right = y * w + (w - 1);
                if self.flood_dist[right] <= tol && self.flood_state[right] == 0 {
                    self.flood_state[right] = 1;
                    self.flood_queue.push(right as u32);
                }
            }
        }

        let step_limit = (tol * 0.52).max(6.5);
        let use_edge_barrier = params.edge_stop > 0.01;
        let grad_ceiling = 1.04 - 0.86 * params.edge_stop.clamp(0.0, 1.0);

        let mut head = 0usize;
        while head < self.flood_queue.len() {
            let curr = self.flood_queue[head] as usize;
            head += 1;
            let cx = curr % w;
            let cy = curr / w;
            let curr_lab = lab[curr];

            let neighbors = [
                if cx > 0 { Some(curr - 1) } else { None },
                if cx + 1 < w { Some(curr + 1) } else { None },
                if cy > 0 { Some(curr - w) } else { None },
                if cy + 1 < h { Some(curr + w) } else { None },
            ];

            for n_idx in neighbors.into_iter().flatten() {
                if self.flood_state[n_idx] != 0 {
                    continue;
                }
                if self.flood_dist[n_idx] > tol {
                    continue;
                }
                if use_edge_barrier && sobel[n_idx] > grad_ceiling {
                    continue;
                }
                if delta_e_76(curr_lab, lab[n_idx]) > step_limit {
                    continue;
                }
                self.flood_state[n_idx] = 1;
                self.flood_queue.push(n_idx as u32);
            }
        }

        // Mark 2-ring boundary band around flooded backdrop for anti-aliased soft transition
        for y in 0..h {
            for x in 0..w {
                let idx = y * w + x;
                if self.flood_state[idx] == 1 {
                    matte[idx] = 0.0;
                    continue;
                }

                let mut touches_flood = false;
                let y0 = y.saturating_sub(2);
                let y1 = (y + 2).min(h - 1);
                let x0 = x.saturating_sub(2);
                let x1 = (x + 2).min(w - 1);
                'ring: for ny in y0..=y1 {
                    for nx in x0..=x1 {
                        if self.flood_state[ny * w + nx] == 1 {
                            touches_flood = true;
                            break 'ring;
                        }
                    }
                }

                if touches_flood {
                    let de = self.flood_dist[idx];
                    let ramp_lo = (tol * 0.72).max(0.5);
                    matte[idx] = smoothstep(ramp_lo, tol + soft, de);
                } else {
                    matte[idx] = 1.0;
                }
            }
        }

        matte
    }

    /// Linear-RGB Foreground Color Decontamination: removes background color halos from
    /// semi-transparent boundary pixels (`0.01 < alpha < 0.98`) by unmixing toward local
    /// high-confidence (`alpha > 0.75`) foreground linear RGB neighborhoods in O(W * H) time.
    pub fn apply_linear_defringe(
        &mut self,
        linear_src: &Image<f32, 3>,
        defringed_dst: &mut Image<f32, 3>,
        defringe_amount: f32,
        res_scale: f32,
    ) {
        let strength = defringe_amount.clamp(0.0, 1.0);
        let w = linear_src.width();
        let h = linear_src.height();
        let total = w * h;

        if strength <= 1e-4 || total == 0 || self.active_matte.len() != total {
            defringed_dst
                .as_slice_mut()
                .copy_from_slice(linear_src.as_slice());
            return;
        }

        self.defringe_r.resize(total, 0.0);
        self.defringe_g.resize(total, 0.0);
        self.defringe_b.resize(total, 0.0);
        self.defringe_w.resize(total, 0.0);
        self.blur_tmp.resize(total, 0.0);

        let src_pixels = linear_src.as_slice().as_chunks::<3>().0;
        for (i, (&[r, g, b], &a)) in src_pixels.iter().zip(self.active_matte.iter()).enumerate() {
            // Only confident interior foreground pixels contribute to pure foreground color estimate
            let conf = ((a - 0.72) / 0.28).clamp(0.0, 1.0);
            let w_fg = conf * conf;
            self.defringe_r[i] = r * w_fg;
            self.defringe_g[i] = g * w_fg;
            self.defringe_b[i] = b * w_fg;
            self.defringe_w[i] = w_fg;
        }

        let radius = ((7.0 * res_scale.max(1.0)).round() as usize).clamp(4, 36);
        box_mean_in_place(&mut self.defringe_r, &mut self.blur_tmp, w, h, radius);
        box_mean_in_place(&mut self.defringe_g, &mut self.blur_tmp, w, h, radius);
        box_mean_in_place(&mut self.defringe_b, &mut self.blur_tmp, w, h, radius);
        box_mean_in_place(&mut self.defringe_w, &mut self.blur_tmp, w, h, radius);

        let dst_pixels = defringed_dst.as_slice_mut().as_chunks_mut::<3>().0;
        for (i, ((out_rgb, &[sr, sg, sb]), &a)) in dst_pixels
            .iter_mut()
            .zip(src_pixels.iter())
            .zip(self.active_matte.iter())
            .enumerate()
        {
            let w_sum = self.defringe_w[i];
            if a > 0.005 && a < 0.97 && w_sum > 1e-5 {
                let inv_w = 1.0 / w_sum;
                let fg_r = self.defringe_r[i] * inv_w;
                let fg_g = self.defringe_g[i] * inv_w;
                let fg_b = self.defringe_b[i] * inv_w;

                // Blend strongest where background contamination `(1 - a)` is highest
                let spill_weight = strength * (1.0 - a).powf(0.75);
                out_rgb[0] = (sr + (fg_r - sr) * spill_weight).max(0.0);
                out_rgb[1] = (sg + (fg_g - sg) * spill_weight).max(0.0);
                out_rgb[2] = (sb + (fg_b - sb) * spill_weight).max(0.0);
            } else {
                *out_rgb = [sr, sg, sb];
            }
        }
    }

    /// Compute normalized `[x, y, w, h]` bounding box of non-transparent pixels (`alpha > 0.025`)
    /// in `self.active_matte` with a small 2px safety margin so feathered edges are never clipped.
    pub fn compute_active_matte_bounds(&self, size: ImageSize) -> [f32; 4] {
        let w = size.width;
        let h = size.height;
        if w == 0 || h == 0 || self.active_matte.len() != w * h {
            return [0.0, 0.0, 1.0, 1.0];
        }

        let mut min_x = w;
        let mut max_x = 0usize;
        let mut min_y = h;
        let mut max_y = 0usize;
        let mut found = false;

        for y in 0..h {
            let row = &self.active_matte[(y * w)..((y + 1) * w)];
            for (x, &a) in row.iter().enumerate() {
                if a > 0.025 {
                    found = true;
                    if x < min_x {
                        min_x = x;
                    }
                    if x > max_x {
                        max_x = x;
                    }
                    if y < min_y {
                        min_y = y;
                    }
                    if y > max_y {
                        max_y = y;
                    }
                }
            }
        }

        if !found {
            return [0.0, 0.0, 1.0, 1.0];
        }

        let pad = 2usize;
        let x0 = min_x.saturating_sub(pad);
        let y0 = min_y.saturating_sub(pad);
        let x1 = (max_x + 1 + pad).min(w);
        let y1 = (max_y + 1 + pad).min(h);

        let wf = w as f32;
        let hf = h as f32;
        let nx = (x0 as f32 / wf).clamp(0.0, 0.99);
        let ny = (y0 as f32 / hf).clamp(0.0, 0.99);
        let nw = ((x1.saturating_sub(x0)) as f32 / wf).clamp(0.01, 1.0 - nx);
        let nh = ((y1.saturating_sub(y0)) as f32 / hf).clamp(0.01, 1.0 - ny);

        [nx, ny, nw, nh]
    }
}

fn smoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
    if edge1 <= edge0 + 1e-6 {
        return if x >= edge0 { 1.0 } else { 0.0 };
    }
    let t = ((x - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Separable O(W * H) 2D box-filter mean (`radius` >= 1) with exact boundary window counts.
fn box_mean_2d(src: &[f32], dst: &mut [f32], tmp: &mut [f32], w: usize, h: usize, radius: usize) {
    if w == 0 || h == 0 {
        return;
    }
    if radius == 0 {
        dst.copy_from_slice(src);
        return;
    }

    // Horizontal pass: src -> tmp
    let rx = radius.min(w.saturating_sub(1));
    for y in 0..h {
        let row_in = &src[(y * w)..((y + 1) * w)];
        let row_out = &mut tmp[(y * w)..((y + 1) * w)];

        let mut sum = 0.0_f64;
        let init_end = rx.min(w - 1);
        for &val in &row_in[..=init_end] {
            sum += val as f64;
        }
        let mut count = (init_end + 1) as f64;

        for x in 0..w {
            row_out[x] = (sum / count) as f32;
            let next_add = x + rx + 1;
            if next_add < w {
                sum += row_in[next_add] as f64;
                count += 1.0;
            }
            if x >= rx {
                sum -= row_in[x - rx] as f64;
                count -= 1.0;
            }
        }
    }

    // Vertical pass: tmp -> dst
    let ry = radius.min(h.saturating_sub(1));
    for x in 0..w {
        let mut sum = 0.0_f64;
        let init_end = ry.min(h - 1);
        for y in 0..=init_end {
            sum += tmp[y * w + x] as f64;
        }
        let mut count = (init_end + 1) as f64;

        for y in 0..h {
            dst[y * w + x] = (sum / count) as f32;
            let next_add = y + ry + 1;
            if next_add < h {
                sum += tmp[next_add * w + x] as f64;
                count += 1.0;
            }
            if y >= ry {
                sum -= tmp[(y - ry) * w + x] as f64;
                count -= 1.0;
            }
        }
    }
}

fn box_mean_in_place(buf: &mut [f32], tmp: &mut [f32], w: usize, h: usize, radius: usize) {
    if w == 0 || h == 0 || radius == 0 {
        return;
    }
    let rx = radius.min(w.saturating_sub(1));
    for y in 0..h {
        let row_in = &buf[(y * w)..((y + 1) * w)];
        let row_out = &mut tmp[(y * w)..((y + 1) * w)];
        let mut sum = 0.0_f64;
        let init_end = rx.min(w - 1);
        for &v in &row_in[..=init_end] {
            sum += v as f64;
        }
        let mut count = (init_end + 1) as f64;
        for x in 0..w {
            row_out[x] = (sum / count) as f32;
            let next_add = x + rx + 1;
            if next_add < w {
                sum += row_in[next_add] as f64;
                count += 1.0;
            }
            if x >= rx {
                sum -= row_in[x - rx] as f64;
                count -= 1.0;
            }
        }
    }

    let ry = radius.min(h.saturating_sub(1));
    for x in 0..w {
        let mut sum = 0.0_f64;
        let init_end = ry.min(h - 1);
        for y in 0..=init_end {
            sum += tmp[y * w + x] as f64;
        }
        let mut count = (init_end + 1) as f64;
        for y in 0..h {
            buf[y * w + x] = (sum / count) as f32;
            let next_add = y + ry + 1;
            if next_add < h {
                sum += tmp[next_add * w + x] as f64;
                count += 1.0;
            }
            if y >= ry {
                sum -= tmp[(y - ry) * w + x] as f64;
                count -= 1.0;
            }
        }
    }
}

/// Convert physically linear D65 sRGB `[0.0, 1.0]` to perceptual CIE 1976 `(L*, a*, b*)`.
fn linear_srgb_to_cielab(r: f32, g: f32, b: f32) -> [f32; 3] {
    let rl = r.max(0.0);
    let gl = g.max(0.0);
    let bl = b.max(0.0);

    let x = (0.412_456_4 * rl + 0.357_576_1 * gl + 0.180_437_5 * bl) / 0.950_47;
    let y = 0.212_672_9 * rl + 0.715_152_2 * gl + 0.072_175_0 * bl;
    let z = (0.019_333_9 * rl + 0.119_192 * gl + 0.950_304_1 * bl) / 1.088_83;

    let f = |t: f32| -> f32 {
        const EPS: f32 = 216.0 / 24389.0; // (6/29)^3
        const KAPPA_DIV_116: f32 = (24389.0 / 27.0) / 116.0;
        if t > EPS {
            t.cbrt()
        } else {
            KAPPA_DIV_116 * t + (16.0 / 116.0)
        }
    };

    let fx = f(x);
    let fy = f(y);
    let fz = f(z);

    let l = (116.0 * fy - 16.0).max(0.0);
    let a = 500.0 * (fx - fy);
    let b_star = 200.0 * (fy - fz);
    [l, a, b_star]
}

fn delta_e_76(a: [f32; 3], b: [f32; 3]) -> f32 {
    let dl = a[0] - b[0];
    let da = a[1] - b[1];
    let db = a[2] - b[2];
    (dl * dl + da * da + db * db).sqrt()
}

fn sample_seed_lab(lab: &[[f32; 3]], w: usize, h: usize, seed_x: f32, seed_y: f32) -> [f32; 3] {
    if w == 0 || h == 0 || lab.is_empty() {
        return [0.0, 0.0, 0.0];
    }
    let cx = ((seed_x.clamp(0.0, 1.0) * (w as f32)).floor() as usize).min(w - 1);
    let cy = ((seed_y.clamp(0.0, 1.0) * (h as f32)).floor() as usize).min(h - 1);

    let x0 = cx.saturating_sub(1);
    let x1 = (cx + 1).min(w - 1);
    let y0 = cy.saturating_sub(1);
    let y1 = (cy + 1).min(h - 1);

    let mut sum = [0.0_f32; 3];
    let mut count = 0.0_f32;
    for y in y0..=y1 {
        for x in x0..=x1 {
            let p = lab[y * w + x];
            sum[0] += p[0];
            sum[1] += p[1];
            sum[2] += p[2];
            count += 1.0;
        }
    }
    [sum[0] / count, sum[1] / count, sum[2] / count]
}

/// Extract up to 6 representative backdrop CIELAB centroids from the outer perimeter
/// (prioritizing top, corners, and upper-left/right borders so a portrait subject's torso
/// touching bottom-center is not misclassified as backdrop).
fn extract_border_backdrop_centroids(lab: &[[f32; 3]], w: usize, h: usize) -> Vec<[f32; 3]> {
    if w == 0 || h == 0 || lab.is_empty() {
        return Vec::new();
    }

    let mut samples: Vec<[f32; 3]> = Vec::with_capacity(256);
    let step_x = (w / 64).max(1);
    let step_y = (h / 64).max(1);

    // Top border (full width)
    for x in (0..w).step_by(step_x) {
        samples.push(lab[x]);
    }
    // Left & right borders (upper 80% + bottom corners)
    let side_limit = ((h * 4) / 5).max(1);
    for y in (0..side_limit).step_by(step_y) {
        samples.push(lab[y * w]);
        samples.push(lab[y * w + (w - 1)]);
    }
    // Bottom outer 20% corners on each side
    let corner_span = (w / 5).max(1);
    let bot_y = h - 1;
    for x in (0..corner_span).step_by(step_x) {
        samples.push(lab[bot_y * w + x]);
        samples.push(lab[bot_y * w + (w - 1 - x)]);
    }

    if samples.is_empty() {
        return vec![lab[0]];
    }

    // Greedy perceptual clustering (radius = 14 Delta-E) keeping supported clusters
    let cluster_radius = 14.0_f32;
    let mut clusters: Vec<([f32; 3], usize)> = Vec::new();
    for s in &samples {
        let mut matched = None;
        let mut best_d = cluster_radius;
        for (idx, (c, _)) in clusters.iter().enumerate() {
            let d = delta_e_76(*s, *c);
            if d <= best_d {
                best_d = d;
                matched = Some(idx);
            }
        }
        if let Some(idx) = matched {
            let (ref mut c, ref mut cnt) = clusters[idx];
            let new_cnt = *cnt + 1;
            let alpha = 1.0 / (new_cnt as f32);
            c[0] += (s[0] - c[0]) * alpha;
            c[1] += (s[1] - c[1]) * alpha;
            c[2] += (s[2] - c[2]) * alpha;
            *cnt = new_cnt;
        } else if clusters.len() < 16 {
            clusters.push((*s, 1));
        }
    }

    clusters.sort_by_key(|a| std::cmp::Reverse(a.1));
    let min_support = (samples.len() / 16).max(1);
    let mut centroids: Vec<[f32; 3]> = clusters
        .iter()
        .filter(|&&(_, cnt)| cnt >= min_support)
        .take(6)
        .map(|&(c, _)| c)
        .collect();

    if centroids.is_empty() {
        centroids.push(clusters[0].0);
    }
    centroids
}

/// Rasterize vector Restore/Erase capsule brush strokes directly onto `matte` at native tier resolution.
fn rasterize_brush_strokes(matte: &mut [f32], w: usize, h: usize, strokes: &[BrushStroke]) {
    if w == 0 || h == 0 {
        return;
    }
    let wf = w as f32;
    let hf = h as f32;
    let max_dim = wf.max(hf);

    for stroke in strokes {
        if stroke.points.is_empty() {
            continue;
        }
        let radius_px = (stroke.radius_norm * max_dim).max(1.0);
        let inner_px = radius_px * stroke.hardness.clamp(0.0, 1.0) * 0.92;
        let r_pad = radius_px.ceil() as isize + 1;

        let seg_count = if stroke.points.len() == 1 {
            1
        } else {
            stroke.points.len() - 1
        };

        for s_idx in 0..seg_count {
            let p0 = stroke.points[s_idx];
            let p1 = if stroke.points.len() == 1 {
                p0
            } else {
                stroke.points[s_idx + 1]
            };

            let ax = p0[0] * wf;
            let ay = p0[1] * hf;
            let bx = p1[0] * wf;
            let by = p1[1] * hf;

            let min_x = ((ax.min(bx).floor() as isize) - r_pad).max(0) as usize;
            let max_x = ((ax.max(bx).ceil() as isize) + r_pad)
                .min((w as isize) - 1)
                .max(0) as usize;
            let min_y = ((ay.min(by).floor() as isize) - r_pad).max(0) as usize;
            let max_y = ((ay.max(by).ceil() as isize) + r_pad)
                .min((h as isize) - 1)
                .max(0) as usize;

            let abx = bx - ax;
            let aby = by - ay;
            let len_sq = abx * abx + aby * aby;

            for py in min_y..=max_y {
                let cy = py as f32 + 0.5;
                let row_offset = py * w;
                for px in min_x..=max_x {
                    let cx = px as f32 + 0.5;
                    let t = if len_sq > 1e-6 {
                        (((cx - ax) * abx + (cy - ay) * aby) / len_sq).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    let proj_x = ax + t * abx;
                    let proj_y = ay + t * aby;
                    let dist = ((cx - proj_x).powi(2) + (cy - proj_y).powi(2)).sqrt();
                    if dist >= radius_px {
                        continue;
                    }

                    let weight = 1.0 - smoothstep(inner_px, radius_px, dist);
                    let cell = &mut matte[row_offset + px];
                    if stroke.restore {
                        *cell = (*cell + (1.0 - *cell) * weight).clamp(0.0, 1.0);
                    } else {
                        *cell = (*cell * (1.0 - weight)).clamp(0.0, 1.0);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_border_color_cutout_removes_contiguous_backdrop_and_protects_interior_matching_island()
    {
        // 16x16 white studio backdrop [1.0, 1.0, 1.0], dark ring [0.02, 0.02, 0.02] at [4..=11],
        // and an enclosed white core [1.0, 1.0, 1.0] at [7..=8] (like white eyes inside a subject!)
        let w = 16;
        let h = 16;
        let mut data = vec![1.0_f32; w * h * 3];
        for y in 4..=11 {
            for x in 4..=11 {
                let is_inner_white = (7..=8).contains(&x) && (7..=8).contains(&y);
                let val = if is_inner_white { 1.0 } else { 0.02 };
                let idx = (y * w + x) * 3;
                data[idx] = val;
                data[idx + 1] = val;
                data[idx + 2] = val;
            }
        }

        let img = Image::<f32, 3>::new(
            ImageSize {
                width: w,
                height: h,
            },
            data,
        )
        .expect("valid test image");
        let params = CutoutParams::new(
            true,
            CUTOUT_SOURCE_COLOR_AUTO_BORDER,
            false,
            20.0,
            6.0,
            0.5,
            0.0,
            0.0,
            false,
            0.0,
            0.0,
            0.0,
            false,
            CUTOUT_VIEW_COMPOSITE,
        );

        let mut state = CutoutTierState::new();
        assert!(state.evaluate_matte(&params, &img, 1.0));

        // Outer border (0, 0) is removed -> alpha == 0.0
        assert!(state.active_matte[0] < 1e-4);
        // Dark subject ring (5, 5) is kept -> alpha == 1.0
        assert!((state.active_matte[5 * w + 5] - 1.0).abs() < 1e-4);
        // Enclosed white eye/island (7, 7) is PROTECTED by contiguous flood + edge stop -> alpha == 1.0!
        assert!((state.active_matte[7 * w + 7] - 1.0).abs() < 1e-4);
    }

    #[test]
    fn color_key_global_and_linear_defringe_remove_background_halo() {
        let w = 24;
        let h = 24;
        // Left half dark subject (0.04), right half bright white background (0.95),
        // column x = 12 is a 50% mixed fringe pixel (0.50)
        let mut rgb = vec![0.0_f32; w * h * 3];
        for y in 0..h {
            for x in 0..w {
                let v = if x < 12 {
                    0.04
                } else if x == 12 {
                    0.50
                } else {
                    0.95
                };
                let i = (y * w + x) * 3;
                rgb[i] = v;
                rgb[i + 1] = v;
                rgb[i + 2] = v;
            }
        }
        let linear_src = Image::<f32, 3>::new(
            ImageSize {
                width: w,
                height: h,
            },
            rgb,
        )
        .expect("valid linear src");

        let mut tier = CutoutTierState::new();
        let params = CutoutParams::new(
            true,
            CUTOUT_SOURCE_COLOR_SEED_GLOBAL,
            false,
            24.0,
            12.0,
            0.45,
            0.92,
            0.50,
            true,
            0.0,
            0.0,
            0.9,
            true,
            CUTOUT_VIEW_COMPOSITE,
        );
        assert!(tier.evaluate_matte(&params, &linear_src, 1.0));

        // Deep left (2, 12) is opaque 1.0; deep right (21, 12) is transparent 0.0
        assert!((tier.active_matte[12 * w + 2] - 1.0).abs() < 1e-4);
        assert!(tier.active_matte[12 * w + 21] < 1e-4);

        // Linear-RGB defringing pulls contaminated boundary pixel back toward dark foreground (0.04)
        tier.active_matte[12 * w + 12] = 0.35;
        let mut defringed = Image::<f32, 3>::from_size_val(
            ImageSize {
                width: w,
                height: h,
            },
            0.0,
        )
        .expect("valid dst");
        tier.apply_linear_defringe(&linear_src, &mut defringed, 0.9, 1.0);
        let fringe_after = defringed.as_slice()[(12 * w + 12) * 3];
        assert!(
            fringe_after < 0.30,
            "expected defringed pixel < 0.30 (down from 0.50), got {fringe_after}"
        );
    }

    #[test]
    fn brush_strokes_pack_unpack_and_override_erase_and_restore() {
        let mut params = CutoutParams::new(
            true,
            CUTOUT_SOURCE_BRUSH_ONLY,
            false,
            24.0,
            8.0,
            0.45,
            0.0,
            0.0,
            false,
            0.0,
            0.0,
            0.0,
            false,
            CUTOUT_VIEW_COMPOSITE,
        );
        // Stroke 1: Erase at center (0.5, 0.5), radius 0.25, hardness 1.0
        // Stroke 2: Restore at top-left (0.1, 0.1)
        let packed = [
            0.0_f32, 0.25, 1.0, 1.0, 0.5, 0.5, //
            1.0_f32, 0.15, 0.8, 2.0, 0.1, 0.1, 0.2, 0.1,
        ];
        params.set_brush_strokes(&packed);
        assert!(!params.is_neutral());

        let roundtripped = params.brush_strokes_flat();
        assert_eq!(roundtripped, packed);

        let img = Image::<f32, 3>::from_size_val(
            ImageSize {
                width: 20,
                height: 20,
            },
            0.5,
        )
        .expect("valid image");
        let mut tier = CutoutTierState::new();
        assert!(tier.evaluate_matte(&params, &img, 1.0));
        // Center pixel (10, 10) erased to ~0.0
        assert!(tier.active_matte[10 * 20 + 10] < 1e-3);
        // Corner (19, 19) untouched at 1.0
        assert!((tier.active_matte[19 * 20 + 19] - 1.0).abs() < 1e-4);
    }
}
