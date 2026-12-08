//! Image-adaptive Color Selection & Fast Nearest-Palette Lookup for palette dithering.
//!
//! Supports three palette extraction methods on gamma-encoded sRGB `[0.0..1.0]`:
//! - **K-means**: Balanced, perceptually distinct colors (redmean-weighted clustering).
//! - **Median cut**: Favors the largest color areas by splitting the highest-population boxes.
//! - **Popularity**: The image's exact most common colors.

use kornia_image::Image;
use std::cmp::Ordering;

/// How colors are picked from the image when building the quantized palette.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ColorSelectionMethod {
    KMeans,
    MedianCut,
    Popularity,
}

/// Weighted histogram bin representing a quantized color cluster and its pixel count.
#[derive(Clone, Copy, Debug)]
pub struct ColorBin {
    pub rgb: [f32; 3],
    pub count: u32,
}

/// Perceptual redmean squared color distance in gamma-encoded sRGB `[0.0..1.0]`.
#[inline]
pub fn perceptual_color_dist_sq(a: [f32; 3], b: [f32; 3]) -> f32 {
    let r_mean = 0.5 * (a[0] + b[0]);
    let dr = a[0] - b[0];
    let dg = a[1] - b[1];
    let db = a[2] - b[2];
    (2.0 + r_mean) * dr * dr + 4.0 * dg * dg + (3.0 - r_mean) * db * db
}

const MAX_SAMPLE_PIXELS: usize = 49_152;
const HIST_555_LEN: usize = 32_768; // 32 * 32 * 32
const HIST_444_LEN: usize = 4_096; // 16 * 16 * 16
const LUT_6BIT_LEN: usize = 262_144; // 64 * 64 * 64

/// Reusable scratch buffers for zero-churn palette extraction and nearest-color LUT caching.
#[derive(Default)]
pub struct PaletteScratch {
    counts_555: Vec<u32>,
    sums_555: Vec<[f32; 3]>,
    touched_555: Vec<u16>,
    counts_444: Vec<u32>,
    sums_444: Vec<[f32; 3]>,
    touched_444: Vec<u16>,
    bins: Vec<ColorBin>,
    bins_extra: Vec<ColorBin>,
    pub lut_6bit: Vec<u8>,
}

impl PaletteScratch {
    pub fn new() -> Self {
        Self::default()
    }

    fn ensure_555(&mut self) {
        if self.counts_555.len() != HIST_555_LEN {
            self.counts_555.resize(HIST_555_LEN, 0);
            self.sums_555.resize(HIST_555_LEN, [0.0; 3]);
        }
        self.touched_555.clear();
        self.bins.clear();
    }

    fn ensure_444(&mut self) {
        if self.counts_444.len() != HIST_444_LEN {
            self.counts_444.resize(HIST_444_LEN, 0);
            self.sums_444.resize(HIST_444_LEN, [0.0; 3]);
        }
        self.touched_444.clear();
        self.bins.clear();
    }

    fn collect_555_bins(&mut self, img: &Image<f32, 3>) {
        self.ensure_555();
        let (pixels, _) = img.as_slice().as_chunks::<3>();
        if pixels.is_empty() {
            return;
        }
        let stride = (pixels.len() / MAX_SAMPLE_PIXELS).max(1);

        for px in pixels.iter().step_by(stride) {
            let r = px[0].clamp(0.0, 1.0);
            let g = px[1].clamp(0.0, 1.0);
            let b = px[2].clamp(0.0, 1.0);
            let r5 = (r * 31.0 + 0.5) as usize;
            let g5 = (g * 31.0 + 0.5) as usize;
            let b5 = (b * 31.0 + 0.5) as usize;
            let idx = (r5 << 10) | (g5 << 5) | b5;

            if self.counts_555[idx] == 0 {
                self.touched_555.push(idx as u16);
            }
            self.counts_555[idx] += 1;
            self.sums_555[idx][0] += r;
            self.sums_555[idx][1] += g;
            self.sums_555[idx][2] += b;
        }

        for &idx_u16 in &self.touched_555 {
            let idx = idx_u16 as usize;
            let count = self.counts_555[idx];
            let inv = 1.0 / count as f32;
            let sum = self.sums_555[idx];
            self.bins.push(ColorBin {
                rgb: [sum[0] * inv, sum[1] * inv, sum[2] * inv],
                count,
            });
            self.counts_555[idx] = 0;
            self.sums_555[idx] = [0.0; 3];
        }
    }

    fn collect_444_bins(&mut self, img: &Image<f32, 3>) {
        self.ensure_444();
        let (pixels, _) = img.as_slice().as_chunks::<3>();
        if pixels.is_empty() {
            return;
        }
        let stride = (pixels.len() / MAX_SAMPLE_PIXELS).max(1);

        for px in pixels.iter().step_by(stride) {
            let r = px[0].clamp(0.0, 1.0);
            let g = px[1].clamp(0.0, 1.0);
            let b = px[2].clamp(0.0, 1.0);
            let r4 = (r * 15.0 + 0.5) as usize;
            let g4 = (g * 15.0 + 0.5) as usize;
            let b4 = (b * 15.0 + 0.5) as usize;
            let idx = (r4 << 8) | (g4 << 4) | b4;

            if self.counts_444[idx] == 0 {
                self.touched_444.push(idx as u16);
            }
            self.counts_444[idx] += 1;
            self.sums_444[idx][0] += r;
            self.sums_444[idx][1] += g;
            self.sums_444[idx][2] += b;
        }

        for &idx_u16 in &self.touched_444 {
            let idx = idx_u16 as usize;
            let count = self.counts_444[idx];
            let inv = 1.0 / count as f32;
            let sum = self.sums_444[idx];
            self.bins.push(ColorBin {
                rgb: [sum[0] * inv, sum[1] * inv, sum[2] * inv],
                count,
            });
            self.counts_444[idx] = 0;
            self.sums_444[idx] = [0.0; 3];
        }
    }

    /// Lazily prepare the 6-bit RGB lookup table when `palette.len() > 8`.
    pub fn prepare_lookup<'a>(&'a mut self, palette: &'a [[f32; 3]]) -> NearestPaletteLookup<'a> {
        let lut_6bit = if palette.len() > 8 {
            if self.lut_6bit.len() != LUT_6BIT_LEN {
                self.lut_6bit.resize(LUT_6BIT_LEN, u8::MAX);
            } else {
                self.lut_6bit.fill(u8::MAX);
            }
            Some(self.lut_6bit.as_mut_slice())
        } else {
            None
        };
        NearestPaletteLookup { palette, lut_6bit }
    }
}

/// Fast nearest-color matcher backed by an optional lazy 6-bit RGB LUT.
pub struct NearestPaletteLookup<'a> {
    palette: &'a [[f32; 3]],
    lut_6bit: Option<&'a mut [u8]>,
}

impl<'a> NearestPaletteLookup<'a> {
    #[inline]
    pub fn palette(&self) -> &[[f32; 3]] {
        self.palette
    }

    #[inline]
    pub fn nearest_idx(&mut self, rgb: [f32; 3]) -> usize {
        if self.palette.len() <= 1 {
            return 0;
        }

        let r = rgb[0].clamp(0.0, 1.0);
        let g = rgb[1].clamp(0.0, 1.0);
        let b = rgb[2].clamp(0.0, 1.0);
        let clamped = [r, g, b];

        if let Some(ref mut lut) = self.lut_6bit {
            let r6 = (r * 63.0 + 0.5) as usize;
            let g6 = (g * 63.0 + 0.5) as usize;
            let b6 = (b * 63.0 + 0.5) as usize;
            let key = (r6 << 12) | (g6 << 6) | b6;
            let cached = lut[key];
            if cached != u8::MAX {
                return cached as usize;
            }
            let best = argmin_palette(self.palette, clamped);
            lut[key] = best as u8;
            best
        } else {
            argmin_palette(self.palette, clamped)
        }
    }

    #[inline]
    pub fn nearest_color(&mut self, rgb: [f32; 3]) -> [f32; 3] {
        let idx = self.nearest_idx(rgb);
        self.palette[idx]
    }
}

#[inline]
fn argmin_palette(palette: &[[f32; 3]], target: [f32; 3]) -> usize {
    let mut best_idx = 0usize;
    let mut best_dist = f32::INFINITY;
    for (idx, &cand) in palette.iter().enumerate() {
        let d = perceptual_color_dist_sq(target, cand);
        if d < best_dist {
            best_dist = d;
            best_idx = idx;
        }
    }
    best_idx
}

#[inline]
fn rgb_cmp_key(rgb: [f32; 3]) -> (u16, u16, u16) {
    (
        (rgb[0].clamp(0.0, 1.0) * 1023.0 + 0.5) as u16,
        (rgb[1].clamp(0.0, 1.0) * 1023.0 + 0.5) as u16,
        (rgb[2].clamp(0.0, 1.0) * 1023.0 + 0.5) as u16,
    )
}

#[inline]
fn cmp_bin_popularity(a: &ColorBin, b: &ColorBin) -> Ordering {
    b.count
        .cmp(&a.count)
        .then_with(|| rgb_cmp_key(a.rgb).cmp(&rgb_cmp_key(b.rgb)))
}

/// Extract up to `num_colors` (`2..=64`) sRGB palette entries from `img`.
pub fn extract_palette(
    img: &Image<f32, 3>,
    method: ColorSelectionMethod,
    num_colors: usize,
    scratch: &mut PaletteScratch,
    out_palette: &mut Vec<[f32; 3]>,
) {
    out_palette.clear();
    let k = num_colors.clamp(2, 64);

    if img.width() == 0 || img.height() == 0 {
        out_palette.push([0.0, 0.0, 0.0]);
        return;
    }

    match method {
        ColorSelectionMethod::Popularity => {
            extract_popularity(img, k, scratch, out_palette);
        }
        ColorSelectionMethod::MedianCut => {
            scratch.collect_555_bins(img);
            extract_median_cut(&mut scratch.bins, k, out_palette);
        }
        ColorSelectionMethod::KMeans => {
            scratch.collect_555_bins(img);
            extract_kmeans(&scratch.bins, k, out_palette);
        }
    }

    if out_palette.is_empty() {
        out_palette.push([0.0, 0.0, 0.0]);
    }
}

fn extract_popularity(
    img: &Image<f32, 3>,
    k: usize,
    scratch: &mut PaletteScratch,
    out_palette: &mut Vec<[f32; 3]>,
) {
    scratch.collect_444_bins(img);
    scratch.bins.sort_unstable_by(cmp_bin_popularity);

    for bin in scratch.bins.iter().take(k) {
        out_palette.push(bin.rgb);
    }

    // If the image has fewer than `k` occupied 12-bit buckets, top up from finer 15-bit bins.
    if out_palette.len() < k {
        std::mem::swap(&mut scratch.bins, &mut scratch.bins_extra);
        scratch.collect_555_bins(img);
        scratch.bins.sort_unstable_by(cmp_bin_popularity);
        for bin in &scratch.bins {
            if out_palette.len() >= k {
                break;
            }
            let already_present = out_palette
                .iter()
                .any(|&c| perceptual_color_dist_sq(c, bin.rgb) < 1e-5);
            if !already_present {
                out_palette.push(bin.rgb);
            }
        }
    }
}

#[derive(Clone, Copy)]
struct MedianBox {
    start: usize,
    end: usize,
    total_count: u64,
    widest_range: f32,
    split_channel: usize,
}

fn build_median_box(bins: &[ColorBin], start: usize, end: usize) -> MedianBox {
    let mut mins = [f32::INFINITY; 3];
    let mut maxs = [f32::NEG_INFINITY; 3];
    let mut total_count = 0_u64;

    for bin in &bins[start..end] {
        total_count += bin.count as u64;
        for ch in 0..3 {
            mins[ch] = mins[ch].min(bin.rgb[ch]);
            maxs[ch] = maxs[ch].max(bin.rgb[ch]);
        }
    }

    let mut split_channel = 0usize;
    let mut widest_range = -1.0_f32;
    for ch in 0..3 {
        let range = maxs[ch] - mins[ch];
        if range > widest_range {
            widest_range = range;
            split_channel = ch;
        }
    }

    MedianBox {
        start,
        end,
        total_count,
        widest_range,
        split_channel,
    }
}

fn box_weighted_mean(bins: &[ColorBin]) -> [f32; 3] {
    let mut sum = [0.0_f64; 3];
    let mut total = 0.0_f64;
    for bin in bins {
        let w = bin.count as f64;
        total += w;
        sum[0] += bin.rgb[0] as f64 * w;
        sum[1] += bin.rgb[1] as f64 * w;
        sum[2] += bin.rgb[2] as f64 * w;
    }
    if total <= 0.0 {
        return [0.0, 0.0, 0.0];
    }
    let inv = 1.0 / total;
    [
        (sum[0] * inv).clamp(0.0, 1.0) as f32,
        (sum[1] * inv).clamp(0.0, 1.0) as f32,
        (sum[2] * inv).clamp(0.0, 1.0) as f32,
    ]
}

fn extract_median_cut(bins: &mut [ColorBin], k: usize, out_palette: &mut Vec<[f32; 3]>) {
    if bins.is_empty() {
        return;
    }
    if bins.len() <= k {
        bins.sort_unstable_by(cmp_bin_popularity);
        for bin in bins.iter() {
            out_palette.push(bin.rgb);
        }
        return;
    }

    let mut boxes = Vec::with_capacity(k);
    boxes.push(build_median_box(bins, 0, bins.len()));

    while boxes.len() < k {
        // Favor splitting the largest color-area box (`total_count`), tie-breaking by widest channel range
        let best_box_idx = boxes
            .iter()
            .enumerate()
            .filter(|(_, b)| b.end - b.start > 1)
            .max_by(|(_, a), (_, b)| {
                a.total_count
                    .cmp(&b.total_count)
                    .then_with(|| a.widest_range.total_cmp(&b.widest_range))
            })
            .map(|(i, _)| i);

        let Some(box_idx) = best_box_idx else {
            break;
        };

        let target = boxes[box_idx];
        let slice = &mut bins[target.start..target.end];
        let ch = target.split_channel;
        slice.sort_unstable_by(|a, b| a.rgb[ch].total_cmp(&b.rgb[ch]));

        let half_count = target.total_count / 2;
        let mut acc = 0_u64;
        let mut split_rel = 1usize;
        for (i, bin) in slice.iter().enumerate() {
            acc += bin.count as u64;
            if acc >= half_count && i + 1 < slice.len() {
                split_rel = (i + 1).max(1);
                break;
            }
        }
        let split_abs = target.start + split_rel.min(slice.len() - 1);

        boxes[box_idx] = build_median_box(bins, target.start, split_abs);
        boxes.push(build_median_box(bins, split_abs, target.end));
    }

    for b in boxes {
        out_palette.push(box_weighted_mean(&bins[b.start..b.end]));
    }
}

fn extract_kmeans(bins: &[ColorBin], k: usize, out_palette: &mut Vec<[f32; 3]>) {
    if bins.is_empty() {
        return;
    }
    if bins.len() <= k {
        for bin in bins {
            out_palette.push(bin.rgb);
        }
        return;
    }

    // 1. Deterministic farthest-point + popularity-weighted seeding
    let first_idx = bins
        .iter()
        .enumerate()
        .max_by(|(_, a), (_, b)| cmp_bin_popularity(b, a))
        .map(|(i, _)| i)
        .unwrap_or(0);

    out_palette.push(bins[first_idx].rgb);
    let mut min_dists = vec![f32::INFINITY; bins.len()];

    for _ in 1..k {
        let last_seed = *out_palette.last().unwrap_or(&[0.0, 0.0, 0.0]);
        let mut best_idx = 0usize;
        let mut best_score = -1.0_f32;

        for (i, bin) in bins.iter().enumerate() {
            let d = perceptual_color_dist_sq(bin.rgb, last_seed);
            if d < min_dists[i] {
                min_dists[i] = d;
            }
            let score = min_dists[i] * (bin.count as f32).powf(0.35);
            if score > best_score {
                best_score = score;
                best_idx = i;
            }
        }
        out_palette.push(bins[best_idx].rgb);
    }

    // 2. Up to 8 weighted Lloyd iterations
    let mut sums = vec![[0.0_f64; 3]; k];
    let mut weights = vec![0.0_f64; k];
    let mut bin_min_dist = vec![0.0_f32; bins.len()];

    for _iter in 0..8 {
        sums.fill([0.0; 3]);
        weights.fill(0.0);

        for (bi, bin) in bins.iter().enumerate() {
            let mut best_c = 0usize;
            let mut best_d = f32::INFINITY;
            for (ci, &centroid) in out_palette.iter().enumerate() {
                let d = perceptual_color_dist_sq(bin.rgb, centroid);
                if d < best_d {
                    best_d = d;
                    best_c = ci;
                }
            }
            bin_min_dist[bi] = best_d;
            let w = bin.count as f64;
            weights[best_c] += w;
            sums[best_c][0] += bin.rgb[0] as f64 * w;
            sums[best_c][1] += bin.rgb[1] as f64 * w;
            sums[best_c][2] += bin.rgb[2] as f64 * w;
        }

        let mut max_shift_sq = 0.0_f32;
        for ci in 0..k {
            let next_c = if weights[ci] > 0.0 {
                let inv = 1.0 / weights[ci];
                [
                    (sums[ci][0] * inv).clamp(0.0, 1.0) as f32,
                    (sums[ci][1] * inv).clamp(0.0, 1.0) as f32,
                    (sums[ci][2] * inv).clamp(0.0, 1.0) as f32,
                ]
            } else {
                // Re-seed empty cluster to the bin farthest from current centroids
                let farthest_bi = bin_min_dist
                    .iter()
                    .enumerate()
                    .max_by(|(_, a), (_, b)| a.total_cmp(b))
                    .map(|(i, _)| i)
                    .unwrap_or(0);
                bins[farthest_bi].rgb
            };

            let shift = perceptual_color_dist_sq(out_palette[ci], next_c);
            if shift > max_shift_sq {
                max_shift_sq = shift;
            }
            out_palette[ci] = next_c;
        }

        if max_shift_sq < 1e-7 {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kornia_image::ImageSize;

    fn make_banded_image(bands: &[([f32; 3], usize)], width: usize) -> Image<f32, 3> {
        let total_px: usize = bands.iter().map(|&(_, rows)| rows * width).sum();
        let height = total_px / width;
        let mut data = Vec::with_capacity(total_px * 3);
        for &(rgb, rows) in bands {
            for _ in 0..(rows * width) {
                data.extend_from_slice(&rgb);
            }
        }
        Image::<f32, 3>::new(ImageSize { width, height }, data).unwrap()
    }

    #[test]
    fn popularity_picks_most_frequent_colors() {
        // 16 rows pure blue, 8 rows pure red, 2 rows green, 1 row yellow
        let img = make_banded_image(
            &[
                ([0.0, 0.2, 0.9], 16),
                ([0.9, 0.1, 0.1], 8),
                ([0.1, 0.8, 0.2], 2),
                ([0.9, 0.9, 0.1], 1),
            ],
            16,
        );
        let mut scratch = PaletteScratch::new();
        let mut palette = Vec::new();
        extract_palette(
            &img,
            ColorSelectionMethod::Popularity,
            2,
            &mut scratch,
            &mut palette,
        );

        assert_eq!(palette.len(), 2);
        assert!(perceptual_color_dist_sq(palette[0], [0.0, 0.2, 0.9]) < 1e-4);
        assert!(perceptual_color_dist_sq(palette[1], [0.9, 0.1, 0.1]) < 1e-4);
    }

    #[test]
    fn median_cut_favors_largest_color_areas() {
        // 20 rows of warm orange gradient vs 1 row of tiny purple accent
        let width = 16;
        let mut data = Vec::new();
        for row in 0..20 {
            let t = row as f32 / 19.0;
            for _ in 0..width {
                data.extend_from_slice(&[0.95, 0.25 + 0.55 * t, 0.05]);
            }
        }
        for _ in 0..width {
            data.extend_from_slice(&[0.5, 0.0, 0.9]);
        }
        let img = Image::<f32, 3>::new(ImageSize { width, height: 21 }, data).unwrap();

        let mut scratch = PaletteScratch::new();
        let mut palette = Vec::new();
        extract_palette(
            &img,
            ColorSelectionMethod::MedianCut,
            3,
            &mut scratch,
            &mut palette,
        );
        assert_eq!(palette.len(), 3);
        // Should allocate multiple shades inside the dominant warm region rather than splitting tiny accent
        let warm_count = palette.iter().filter(|c| c[0] > 0.7 && c[2] < 0.25).count();
        assert!(
            warm_count >= 2,
            "expected MedianCut to favor large warm area, got {palette:?}"
        );
    }

    #[test]
    fn kmeans_captures_distinct_accent_color_alongside_background() {
        let img = make_banded_image(
            &[
                ([0.1, 0.15, 0.2], 24),
                ([0.9, 0.9, 0.85], 12),
                ([0.95, 0.15, 0.1], 2),
            ],
            16,
        );
        let mut scratch = PaletteScratch::new();
        let mut palette = Vec::new();
        extract_palette(
            &img,
            ColorSelectionMethod::KMeans,
            3,
            &mut scratch,
            &mut palette,
        );

        assert_eq!(palette.len(), 3);
        let has_red = palette
            .iter()
            .any(|&c| perceptual_color_dist_sq(c, [0.95, 0.15, 0.1]) < 0.05);
        assert!(
            has_red,
            "expected K-means to capture distinct red accent: {palette:?}"
        );
    }

    #[test]
    fn single_color_image_handles_all_methods_without_panicking() {
        let size = ImageSize {
            width: 8,
            height: 8,
        };
        let img = Image::<f32, 3>::from_size_val(size, 0.4).unwrap();
        let mut scratch = PaletteScratch::new();
        let mut palette = Vec::new();

        for method in [
            ColorSelectionMethod::KMeans,
            ColorSelectionMethod::MedianCut,
            ColorSelectionMethod::Popularity,
        ] {
            extract_palette(&img, method, 16, &mut scratch, &mut palette);
            assert!(!palette.is_empty());
            assert!((palette[0][0] - 0.4).abs() < 1e-4);
        }
    }
}
