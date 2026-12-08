//! Chunky Pixel Scale (Box-averaged Downsample + Nearest-Neighbor Block Upsample).

use kornia_image::{Image, ImageSize};

/// Compute the downsampled grid size for a given `scale >= 1`.
#[inline]
pub fn pixelated_dimensions(size: ImageSize, scale: usize) -> ImageSize {
    let s = scale.max(1);
    ImageSize {
        width: size.width.div_ceil(s),
        height: size.height.div_ceil(s),
    }
}

/// Box-average downsample `src` `(W, H)` into `dst` `(ceil(W/s), ceil(H/s))`.
pub fn downsample_box_srgb(src: &Image<f32, 3>, dst: &mut Image<f32, 3>, scale: usize) {
    let s = scale.max(1);
    let sw = src.width();
    let sh = src.height();
    let dw = dst.width();
    let dh = dst.height();
    if sw == 0 || sh == 0 || dw == 0 || dh == 0 {
        return;
    }

    let (src_px, _) = src.as_slice().as_chunks::<3>();
    let (dst_px, _) = dst.as_slice_mut().as_chunks_mut::<3>();

    for by in 0..dh {
        let y0 = by * s;
        let y1 = (y0 + s).min(sh);
        for bx in 0..dw {
            let x0 = bx * s;
            let x1 = (x0 + s).min(sw);
            let mut sum = [0.0_f32; 3];
            let mut count = 0usize;

            for y in y0..y1 {
                let row_off = y * sw;
                for x in x0..x1 {
                    let px = src_px[row_off + x];
                    sum[0] += px[0];
                    sum[1] += px[1];
                    sum[2] += px[2];
                    count += 1;
                }
            }

            let inv = if count > 0 { 1.0 / count as f32 } else { 0.0 };
            dst_px[by * dw + bx] = [sum[0] * inv, sum[1] * inv, sum[2] * inv];
        }
    }
}

/// Nearest-neighbor block upsample `low` `(ceil(W/s), ceil(H/s))` back into `dst` `(W, H)`.
pub fn upsample_nearest_srgb(low: &Image<f32, 3>, dst: &mut Image<f32, 3>, scale: usize) {
    let s = scale.max(1);
    let lw = low.width();
    let lh = low.height();
    let dw = dst.width();
    let dh = dst.height();
    if lw == 0 || lh == 0 || dw == 0 || dh == 0 {
        return;
    }

    let (low_px, _) = low.as_slice().as_chunks::<3>();
    let (dst_px, _) = dst.as_slice_mut().as_chunks_mut::<3>();
    let lw_max = lw - 1;
    let lh_max = lh - 1;

    for y in 0..dh {
        let ly = (y / s).min(lh_max);
        let low_row = ly * lw;
        let dst_row = y * dw;
        for x in 0..dw {
            let lx = (x / s).min(lw_max);
            dst_px[dst_row + x] = low_px[low_row + lx];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pixelate_produces_uniform_blocks_and_handles_non_divisible_dims() {
        let size = ImageSize {
            width: 7,
            height: 5,
        };
        let scale = 3;
        let low_size = pixelated_dimensions(size, scale);
        assert_eq!(low_size.width, 3);
        assert_eq!(low_size.height, 2);

        let mut src_data = Vec::with_capacity(7 * 5 * 3);
        for y in 0..5 {
            for x in 0..7 {
                src_data.extend_from_slice(&[x as f32 / 6.0, y as f32 / 4.0, 0.5]);
            }
        }
        let src = Image::<f32, 3>::new(size, src_data).unwrap();
        let mut low = Image::<f32, 3>::from_size_val(low_size, 0.0).unwrap();
        let mut out = Image::<f32, 3>::from_size_val(size, 0.0).unwrap();

        downsample_box_srgb(&src, &mut low, scale);
        upsample_nearest_srgb(&low, &mut out, scale);

        let (out_px, _) = out.as_slice().as_chunks::<3>();
        // Top-left 3x3 block must have identical pixels
        let block0 = out_px[0];
        for y in 0..3 {
            for x in 0..3 {
                assert_eq!(out_px[y * 7 + x], block0);
            }
        }
        // Bottom-right remainder (x=6, y=4) must match low(2, 1) = src(6, 3..5) average
        let (low_px, _) = low.as_slice().as_chunks::<3>();
        assert_eq!(out_px[4 * 7 + 6], low_px[3 + 2]);
    }
}
