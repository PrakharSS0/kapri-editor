//! Post-crop Lens Vignette (`-1.0` = white edge fade, `+1.0` = black edge fade).

use super::tone::{LUMA_B, LUMA_G, LUMA_R};
use kornia_image::Image;

/// Applies an edge vignette in Linear-RGB space.
///
/// - `amount < 0.0`: brightens edges toward white (`-1.0` = full white edge fade).
/// - `amount > 0.0`: darkens edges toward black (`+1.0` = deep black edge fade) with highlight protection.
pub fn apply_vignette(
    img: &mut Image<f32, 3>,
    amount: f32,
    midpoint: f32,
    feather: f32,
    roundness: f32,
) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return;
    }

    let cx = (w as f32 - 1.0) * 0.5;
    let cy = (h as f32 - 1.0) * 0.5;
    let half_w = (w as f32 * 0.5).max(1.0);
    let half_h = (h as f32 * 0.5).max(1.0);

    let (rx, ry, p) = if roundness >= 0.0 {
        let min_half = half_w.min(half_h);
        (
            half_w + roundness * (min_half - half_w),
            half_h + roundness * (min_half - half_h),
            2.0_f32,
        )
    } else {
        (half_w, half_h, 2.0 + (-roundness) * 4.0)
    };

    let x_pow: Vec<f32> = (0..w)
        .map(|x| ((x as f32 - cx).abs() / rx).powf(p))
        .collect();
    let y_pow: Vec<f32> = (0..h)
        .map(|y| ((y as f32 - cy).abs() / ry).powf(p))
        .collect();

    let r0 = 0.15 + midpoint * 0.85;
    let span = 0.06 + feather * 0.95;
    let r1 = r0 + span;
    let r0_pow = r0.powf(p);
    let r1_pow = r1.powf(p);
    let inv_p = 1.0 / p;
    let inv_span = 1.0 / span;

    let (pixels, _) = img.as_slice_mut().as_chunks_mut::<3>();

    for (y, &yp) in y_pow.iter().enumerate() {
        let row_off = y * w;
        for (x, &xp) in x_pow.iter().enumerate() {
            let sum_pow = xp + yp;
            if sum_pow <= r0_pow {
                continue;
            }

            let falloff = if sum_pow >= r1_pow {
                1.0
            } else {
                let dist = sum_pow.powf(inv_p);
                let t = ((dist - r0) * inv_span).clamp(0.0, 1.0);
                t * t * (3.0 - 2.0 * t)
            };

            let px = &mut pixels[row_off + x];
            if amount > 0.0 {
                // +1.0 => Black Vignette with highlight priority protection
                let luma = (LUMA_R * px[0] + LUMA_G * px[1] + LUMA_B * px[2]).clamp(0.0, 1.0);
                let hp = 1.0 - 0.30 * luma * luma;
                let darken = (1.0 - amount * 0.92 * falloff * hp).clamp(0.0, 1.0);
                px[0] *= darken;
                px[1] *= darken;
                px[2] *= darken;
            } else {
                // -1.0 => White Vignette via smooth screen blend toward 1.0
                let whiten = ((-amount) * 0.92 * falloff).clamp(0.0, 1.0);
                px[0] = (px[0] + whiten * (1.0 - px[0])).clamp(0.0, 1.0);
                px[1] = (px[1] + whiten * (1.0 - px[1])).clamp(0.0, 1.0);
                px[2] = (px[2] + whiten * (1.0 - px[2])).clamp(0.0, 1.0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kornia_image::ImageSize;

    #[test]
    fn vignette_positive_darkens_corners_to_black_and_negative_brightens_to_white() {
        let w = 21;
        let h = 21;
        let size = ImageSize {
            width: w,
            height: h,
        };
        let mid_gray = vec![0.35_f32; w * h * 3];

        let center_idx = (10 * w + 10) * 3;
        let corner_idx = 0;

        // +1.0 => Black edges, untouched center
        let mut black_vig = Image::<f32, 3>::new(size, mid_gray.clone()).unwrap();
        apply_vignette(&mut black_vig, 1.0, 0.5, 0.6, 0.0);
        assert!((black_vig.as_slice()[center_idx] - 0.35).abs() < 1e-6);
        assert!(black_vig.as_slice()[corner_idx] < 0.08);

        // -1.0 => White edges, untouched center
        let mut white_vig = Image::<f32, 3>::new(size, mid_gray).unwrap();
        apply_vignette(&mut white_vig, -1.0, 0.5, 0.6, 0.0);
        assert!((white_vig.as_slice()[center_idx] - 0.35).abs() < 1e-6);
        assert!(white_vig.as_slice()[corner_idx] > 0.88);
    }
}
