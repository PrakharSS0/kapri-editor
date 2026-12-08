//! Edge-acutance Sharpening (Unsharp Mask with Radius, Micro-Detail, and Edge Masking).

use super::texture::{apply_luma_ratio_rgb, extract_perceptual_luma, TextureScratch};
use kornia_image::Image;

/// Build a normalized 1D Gaussian kernel of length `2 * half + 1`.
fn build_gaussian_kernel_1d(sigma: f32) -> (Vec<f32>, usize) {
    let half = ((2.5 * sigma).ceil() as usize).clamp(1, 24);
    let len = 2 * half + 1;
    let mut kernel = Vec::with_capacity(len);
    let inv_two_sigma_sq = 1.0 / (2.0 * sigma * sigma);
    let mut sum = 0.0_f32;

    for i in 0..len {
        let d = i as isize - half as isize;
        let w = (-((d * d) as f32) * inv_two_sigma_sq).exp();
        kernel.push(w);
        sum += w;
    }

    let inv_sum = 1.0 / sum;
    for w in &mut kernel {
        *w *= inv_sum;
    }
    (kernel, half)
}

/// Clamp-to-edge separable 1D Gaussian blur into `dst` using `tmp` as horizontal scratch.
fn gaussian_blur_clamp(
    src: &[f32],
    tmp: &mut [f32],
    dst: &mut [f32],
    width: usize,
    height: usize,
    sigma: f32,
) {
    let (kernel, half) = build_gaussian_kernel_1d(sigma);
    let w_max = width as isize - 1;
    let h_max = height as isize - 1;

    // Horizontal pass
    for y in 0..height {
        let row_off = y * width;
        let row_src = &src[row_off..row_off + width];
        let row_tmp = &mut tmp[row_off..row_off + width];

        for (x, out) in row_tmp.iter_mut().enumerate() {
            let xi = x as isize;
            let mut acc = 0.0_f32;
            for (ki, &kw) in kernel.iter().enumerate() {
                let sx = (xi + ki as isize - half as isize).clamp(0, w_max) as usize;
                acc += row_src[sx] * kw;
            }
            *out = acc;
        }
    }

    // Vertical pass
    for y in 0..height {
        let yi = y as isize;
        let dst_off = y * width;
        for x in 0..width {
            let mut acc = 0.0_f32;
            for (ki, &kw) in kernel.iter().enumerate() {
                let sy = (yi + ki as isize - half as isize).clamp(0, h_max) as usize;
                acc += tmp[sy * width + x] * kw;
            }
            dst[dst_off + x] = acc;
        }
    }
}

/// Applies edge-masked, halo-suppressed Unsharp Mask sharpening on Linear-RGB pixels.
pub fn apply_sharpen(
    img: &mut Image<f32, 3>,
    amount: f32,
    radius: f32,
    detail: f32,
    masking: f32,
    res_scale: f32,
    scratch: &mut TextureScratch,
) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return;
    }

    extract_perceptual_luma(img, &mut scratch.luma_src);

    let sigma = (radius * res_scale.max(1.0) * 0.75).clamp(0.35, 10.0);
    gaussian_blur_clamp(
        &scratch.luma_src,
        &mut scratch.buf_a,
        &mut scratch.buf_b,
        w,
        h,
        sigma,
    );

    let w_max = w as isize - 1;
    let h_max = h as isize - 1;
    let use_masking = masking > 1e-5;
    let t0 = masking * 0.08;
    let t1 = t0 * 2.2 + 1e-4;
    let inv_span = 1.0 / (t1 - t0);

    let yp_slice = &scratch.luma_src;
    let blur_slice = &scratch.buf_b;
    let (pixels, _) = img.as_slice_mut().as_chunks_mut::<3>();

    for y in 0..h {
        let yi = y as isize;
        let y_prev = (yi - 1).max(0) as usize;
        let y_next = (yi + 1).min(h_max) as usize;
        let row_off = y * w;

        for x in 0..w {
            let xi = x as isize;
            let x_prev = (xi - 1).max(0) as usize;
            let x_next = (xi + 1).min(w_max) as usize;

            let idx = row_off + x;
            let yp = yp_slice[idx];
            let blur_radius = blur_slice[idx];

            // Fast 5-point cross micro-blur (sigma ~ 0.6 px) for fine texture `Detail`
            let blur_fine = 0.50 * yp
                + 0.125
                    * (yp_slice[row_off + x_prev]
                        + yp_slice[row_off + x_next]
                        + yp_slice[y_prev * w + x]
                        + yp_slice[y_next * w + x]);

            let hf_radius = yp - blur_radius;
            let hf_fine = yp - blur_fine;
            let signal = hf_radius * (1.0 - 0.45 * detail) + hf_fine * (0.85 * detail);
            let limited = signal / (1.0 + 3.0 * signal.abs());

            let edge_mask = if use_masking {
                let gx = (yp_slice[row_off + x_next] - yp_slice[row_off + x_prev]).abs();
                let gy = (yp_slice[y_next * w + x] - yp_slice[y_prev * w + x]).abs();
                let grad = gx.max(gy);
                let u = ((grad - t0) * inv_span).clamp(0.0, 1.0);
                u * u * (3.0 - 2.0 * u)
            } else {
                1.0
            };

            let yp_new = (yp + amount * 1.40 * edge_mask * limited).clamp(0.0, 1.0);
            apply_luma_ratio_rgb(&mut pixels[idx], yp, yp_new);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kornia_image::ImageSize;

    #[test]
    fn sharpen_increases_edge_acutance_and_masking_protects_low_gradient_noise() {
        let w = 16;
        let h = 8;
        let size = ImageSize {
            width: w,
            height: h,
        };
        let mut data = vec![0.0_f32; w * h * 3];

        for y in 0..h {
            for x in 0..w {
                let idx = (y * w + x) * 3;
                // Left half: strong vertical step edge (0.20 -> 0.60 at x = 4)
                // Right half (x >= 10): tiny low-gradient texture ripple (0.30 +/- 0.01)
                let val = if x < 4 {
                    0.20
                } else if x < 9 {
                    0.60
                } else if (x + y) % 2 == 0 {
                    0.308
                } else {
                    0.292
                };
                data[idx] = val;
                data[idx + 1] = val;
                data[idx + 2] = val;
            }
        }

        let mut scratch = TextureScratch::new();
        scratch.ensure_size(w, h);

        let mut unmasked = Image::<f32, 3>::new(size, data.clone()).unwrap();
        apply_sharpen(&mut unmasked, 0.85, 1.0, 0.4, 0.0, 1.0, &mut scratch);

        let mut masked = Image::<f32, 3>::new(size, data.clone()).unwrap();
        apply_sharpen(&mut masked, 0.85, 1.0, 0.4, 0.85, 1.0, &mut scratch);

        // Edge at x=3 / x=4 should have higher acutance contrast after sharpening
        let edge_left = (4 * w + 3) * 3;
        let edge_right = (4 * w + 4) * 3;
        let orig_edge_diff = data[edge_right] - data[edge_left];
        let sharp_edge_diff = unmasked.as_slice()[edge_right] - unmasked.as_slice()[edge_left];
        assert!(sharp_edge_diff > orig_edge_diff);

        // High masking protects low-gradient ripple at x=12, y=4 relative to unmasked sharpening
        let ripple_idx = (4 * w + 12) * 3;
        let unmasked_delta = (unmasked.as_slice()[ripple_idx] - data[ripple_idx]).abs();
        let masked_delta = (masked.as_slice()[ripple_idx] - data[ripple_idx]).abs();
        assert!(masked_delta < unmasked_delta * 0.25);
    }
}
