//! Midtone local-contrast Clarity (`+` crisp texture punch, `-` dreamy mist diffusion).

use super::texture::{
    apply_luma_ratio_rgb, box_blur_clamp_3pass, extract_perceptual_luma, TextureScratch,
};
use kornia_image::Image;

/// Applies resolution-normalized local midtone contrast over Linear-RGB pixels.
pub fn apply_clarity(img: &mut Image<f32, 3>, clarity: f32, scratch: &mut TextureScratch) {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return;
    }

    extract_perceptual_luma(img, &mut scratch.luma_src);

    let radius = ((w.max(h) as f32 * 0.018).round() as usize).max(2);
    box_blur_clamp_3pass(
        &scratch.luma_src,
        &mut scratch.buf_a,
        &mut scratch.buf_b,
        &mut scratch.col_acc,
        w,
        h,
        radius,
    );

    let (pixels, _) = img.as_slice_mut().as_chunks_mut::<3>();
    for ((px, &yp), &yp_blur) in pixels
        .iter_mut()
        .zip(scratch.luma_src.iter())
        .zip(scratch.buf_b.iter())
    {
        // Bell weight peaking at midtones (yp = 0.5 -> 1.0) and tapering to 0 at black/white endpoints
        let w_mid = 4.0 * yp * (1.0 - yp);
        let diff = yp - yp_blur;
        let soft_diff = diff / (1.0 + 2.5 * diff.abs());
        let yp_new = (yp + clarity * 0.75 * w_mid * soft_diff).clamp(0.0, 1.0);
        apply_luma_ratio_rgb(px, yp, yp_new);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use kornia_image::ImageSize;

    #[test]
    fn clarity_boosts_and_softens_midtone_detail_without_shifting_flat_fields() {
        let w = 24;
        let h = 24;
        // Flat midtone field with a small mid-gray texture step in the center
        let mut data = vec![0.22_f32; w * h * 3];
        for y in 8..16 {
            for x in 8..16 {
                let idx = (y * w + x) * 3;
                data[idx] = 0.30;
                data[idx + 1] = 0.30;
                data[idx + 2] = 0.30;
            }
        }
        let size = ImageSize {
            width: w,
            height: h,
        };
        let mut scratch = TextureScratch::new();
        scratch.ensure_size(w, h);

        // Positive clarity increases local step contrast; negative clarity softens it
        let mut pos_img = Image::<f32, 3>::new(size, data.clone()).unwrap();
        apply_clarity(&mut pos_img, 1.0, &mut scratch);

        let mut neg_img = Image::<f32, 3>::new(size, data.clone()).unwrap();
        apply_clarity(&mut neg_img, -1.0, &mut scratch);

        let center_idx = (12 * w + 12) * 3;
        let outer_idx = (2 * w + 2) * 3;

        // Flat outer border stays completely unchanged (no border halo!)
        assert!((pos_img.as_slice()[0] - 0.22).abs() < 1e-5);
        assert!((neg_img.as_slice()[0] - 0.22).abs() < 1e-5);

        let orig_step = data[center_idx] - data[outer_idx];
        let pos_step = pos_img.as_slice()[center_idx] - pos_img.as_slice()[outer_idx];
        let neg_step = neg_img.as_slice()[center_idx] - neg_img.as_slice()[outer_idx];

        assert!(pos_step > orig_step);
        assert!(neg_step < orig_step);
    }
}
