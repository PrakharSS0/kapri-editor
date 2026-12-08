//! Rotated Print Halftone Screens on gamma-encoded sRGB `Image<f32, 3>` (`[0.0..1.0]`):
//! - Monochrome newspaper dot screen (default 45°)
//! - Anti-Moiré 4-plate CMYK offset lithography screen (Cyan 15°, Magenta 75°, Yellow 0°, Black 45°)

use kornia_image::{Image, ImageError};
use kornia_imgproc::color::gray_from_rgb;

/// Evaluate anti-aliased circular halftone ink coverage `[0.0..1.0]` inside a screen cell.
///
/// Guards pure paper (`darkness <= 1e-4`) and solid ink (`darkness >= 1.0 - 1e-4`)
/// so white regions stay completely free of phantom center dots and solid blacks have no pinholes.
#[inline]
fn halftone_dot_ink(darkness: f32, dist: f32, max_radius: f32) -> f32 {
    if darkness <= 1e-4 {
        return 0.0;
    }
    if darkness >= 1.0 - 1e-4 {
        return 1.0;
    }
    let dot_radius = darkness.sqrt() * max_radius;
    let edge = (dot_radius + 0.5 - dist).clamp(0.0, 1.0);
    edge * (dot_radius * 2.0).min(1.0)
}

/// Convert sRGB `[0.0..1.0]` to subtractive `[C, M, Y, K]` ink coverage `[0.0..1.0]`.
#[inline]
fn rgb_to_cmyk(r: f32, g: f32, b: f32) -> [f32; 4] {
    let rc = r.clamp(0.0, 1.0);
    let gc = g.clamp(0.0, 1.0);
    let bc = b.clamp(0.0, 1.0);
    let k = 1.0 - rc.max(gc).max(bc);
    if k >= 1.0 - 1e-5 {
        return [0.0, 0.0, 0.0, 1.0];
    }
    let inv_one_minus_k = 1.0 / (1.0 - k);
    let c = ((1.0 - rc - k) * inv_one_minus_k).clamp(0.0, 1.0);
    let m = ((1.0 - gc - k) * inv_one_minus_k).clamp(0.0, 1.0);
    let y = ((1.0 - bc - k) * inv_one_minus_k).clamp(0.0, 1.0);
    [c, m, y, k]
}

struct ScreenGrid {
    sin_a: f32,
    cos_a: f32,
    cell: f32,
    w_max: f32,
    h_max: f32,
    w: usize,
}

/// Sample rotated halftone cell center index `(cy * w + cx)` and Euclidean distance to cell center.
#[inline]
fn rotated_cell_sample(xf: f32, yf: f32, grid: &ScreenGrid) -> (usize, f32) {
    // Rotate pixel (x, y) into halftone screen grid (u, v)
    let u = xf * grid.cos_a - yf * grid.sin_a;
    let v = xf * grid.sin_a + yf * grid.cos_a;

    // Nearest cell center in rotated grid, then rotate back to image space
    let uc = (u / grid.cell).round() * grid.cell;
    let vc = (v / grid.cell).round() * grid.cell;
    let cx = (uc * grid.cos_a + vc * grid.sin_a)
        .round()
        .clamp(0.0, grid.w_max) as usize;
    let cy = (-uc * grid.sin_a + vc * grid.cos_a)
        .round()
        .clamp(0.0, grid.h_max) as usize;

    let dist = (u - uc).hypot(v - vc);
    (cy * grid.w + cx, dist)
}

/// Monochrome rotated newspaper halftone screen.
///
/// - `cell_size_px`: dot spacing in pixels (e.g., `6.0..16.0`)
/// - `angle_deg`: classic print screen angle is `45.0` degrees
pub fn halftone_monochrome(
    src_srgb: &Image<f32, 3>,
    gray_scratch: &mut Image<f32, 1>,
    dst_srgb: &mut Image<f32, 3>,
    cell_size_px: f32,
    angle_deg: f32,
) -> Result<(), ImageError> {
    if src_srgb.size() != dst_srgb.size() {
        return Err(ImageError::InvalidImageSize(
            src_srgb.cols(),
            src_srgb.rows(),
            dst_srgb.cols(),
            dst_srgb.rows(),
        ));
    }

    let w = src_srgb.width();
    let h = src_srgb.height();
    if w == 0 || h == 0 {
        return Ok(());
    }

    gray_from_rgb(src_srgb, gray_scratch)?;

    let cell = if cell_size_px.is_finite() {
        cell_size_px.max(2.0)
    } else {
        8.0
    };
    let angle = if angle_deg.is_finite() {
        angle_deg
    } else {
        45.0
    };
    let (sin_a, cos_a) = angle.to_radians().sin_cos();
    // Max radius sqrt(2)/2 * cell ensures full black coverage at darkness = 1.0
    let max_radius = cell * std::f32::consts::FRAC_1_SQRT_2;

    let grid = ScreenGrid {
        sin_a,
        cos_a,
        cell,
        w_max: (w - 1) as f32,
        h_max: (h - 1) as f32,
        w,
    };
    let gray_slice = gray_scratch.as_slice();
    let dst_slice = dst_srgb.as_slice_mut();

    for y in 0..h {
        let yf = y as f32;
        for x in 0..w {
            let xf = x as f32;
            let (sample_idx, dist) = rotated_cell_sample(xf, yf, &grid);

            let darkness = (1.0 - gray_slice[sample_idx]).clamp(0.0, 1.0);
            let ink = halftone_dot_ink(darkness, dist, max_radius);
            let paper = 1.0 - ink;

            let out_idx = (y * w + x) * 3;
            dst_slice[out_idx] = paper;
            dst_slice[out_idx + 1] = paper;
            dst_slice[out_idx + 2] = paper;
        }
    }

    Ok(())
}

/// Anti-Moiré 4-plate CMYK color halftone screen (comic-book / offset lithography rosettes).
///
/// Uses traditional offset screen angles relative to `angle_deg` (`45.0°` base):
/// - Cyan: `15° + offset`
/// - Magenta: `75° + offset`
/// - Yellow: `0° + offset`
/// - Key (Black): `45° + offset`
pub fn halftone_cmyk(
    src_srgb: &Image<f32, 3>,
    dst_srgb: &mut Image<f32, 3>,
    cell_size_px: f32,
    angle_deg: f32,
) -> Result<(), ImageError> {
    if src_srgb.size() != dst_srgb.size() {
        return Err(ImageError::InvalidImageSize(
            src_srgb.cols(),
            src_srgb.rows(),
            dst_srgb.cols(),
            dst_srgb.rows(),
        ));
    }

    let w = src_srgb.width();
    let h = src_srgb.height();
    if w == 0 || h == 0 {
        return Ok(());
    }

    let cell = if cell_size_px.is_finite() {
        cell_size_px.max(2.0)
    } else {
        8.0
    };
    let base_angle = if angle_deg.is_finite() {
        angle_deg
    } else {
        45.0
    };
    let angle_offset = base_angle - 45.0;

    let plates = [
        (15.0 + angle_offset).to_radians().sin_cos(), // Cyan
        (75.0 + angle_offset).to_radians().sin_cos(), // Magenta
        (0.0 + angle_offset).to_radians().sin_cos(),  // Yellow
        (45.0 + angle_offset).to_radians().sin_cos(), // Key (Black)
    ];

    let max_radius = cell * std::f32::consts::FRAC_1_SQRT_2;
    let w_max = (w - 1) as f32;
    let h_max = (h - 1) as f32;
    let grids = plates.map(|(sin_a, cos_a)| ScreenGrid {
        sin_a,
        cos_a,
        cell,
        w_max,
        h_max,
        w,
    });
    let src_slice = src_srgb.as_slice();
    let dst_slice = dst_srgb.as_slice_mut();

    for y in 0..h {
        let yf = y as f32;
        for x in 0..w {
            let xf = x as f32;

            let mut inks = [0.0_f32; 4];
            for (plate_idx, grid) in grids.iter().enumerate() {
                let (sample_idx, dist) = rotated_cell_sample(xf, yf, grid);
                let px_off = sample_idx * 3;
                let cmyk = rgb_to_cmyk(
                    src_slice[px_off],
                    src_slice[px_off + 1],
                    src_slice[px_off + 2],
                );
                inks[plate_idx] = halftone_dot_ink(cmyk[plate_idx], dist, max_radius);
            }

            let one_minus_k = 1.0 - inks[3];
            let out_idx = (y * w + x) * 3;
            dst_slice[out_idx] = ((1.0 - inks[0]) * one_minus_k).clamp(0.0, 1.0);
            dst_slice[out_idx + 1] = ((1.0 - inks[1]) * one_minus_k).clamp(0.0, 1.0);
            dst_slice[out_idx + 2] = ((1.0 - inks[2]) * one_minus_k).clamp(0.0, 1.0);
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use kornia_image::ImageSize;

    #[test]
    fn monochrome_halftone_preserves_pure_white_and_solid_black() {
        let size = ImageSize {
            width: 24,
            height: 24,
        };
        let mut gray_scratch = Image::<f32, 1>::from_size_val(size, 0.0).unwrap();
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0).unwrap();

        // Pure white stays 1.0 everywhere (no phantom center dots)
        let white_src = Image::<f32, 3>::from_size_val(size, 1.0).unwrap();
        halftone_monochrome(&white_src, &mut gray_scratch, &mut dst, 8.0, 45.0).unwrap();
        for &v in dst.as_slice() {
            assert!((v - 1.0).abs() < 1e-6, "expected pure white, got {v}");
        }

        // Solid black stays 0.0 everywhere (no pinholes)
        let black_src = Image::<f32, 3>::from_size_val(size, 0.0).unwrap();
        halftone_monochrome(&black_src, &mut gray_scratch, &mut dst, 8.0, 45.0).unwrap();
        for &v in dst.as_slice() {
            assert!(v.abs() < 1e-6, "expected solid black, got {v}");
        }
    }

    #[test]
    fn monochrome_halftone_renders_antialiased_dots_with_balanced_midgray_tone() {
        let size = ImageSize {
            width: 48,
            height: 48,
        };
        let mid_src = Image::<f32, 3>::from_size_val(size, 0.5).unwrap();
        let mut gray_scratch = Image::<f32, 1>::from_size_val(size, 0.0).unwrap();
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0).unwrap();

        halftone_monochrome(&mid_src, &mut gray_scratch, &mut dst, 8.0, 45.0).unwrap();

        let mut min_v = 1.0_f32;
        let mut max_v = 0.0_f32;
        let mut sum_r = 0.0_f32;
        for px in dst.as_slice().as_chunks::<3>().0 {
            // Monochrome output should have identical R, G, B channels
            assert_eq!(px[0], px[1]);
            assert_eq!(px[1], px[2]);
            min_v = min_v.min(px[0]);
            max_v = max_v.max(px[0]);
            sum_r += px[0];
        }
        let mean = sum_r / (48.0 * 48.0);
        let expected_paper = 1.0 - std::f32::consts::FRAC_PI_4;
        assert!(min_v < 0.05, "expected dot centers near black, got {min_v}");
        assert!(max_v > 0.95, "expected paper gaps near white, got {max_v}");
        assert!(
            (mean - expected_paper).abs() < 0.06,
            "expected midgray paper fraction near {expected_paper}, got {mean}"
        );

        // Brighter input (0.75) yields smaller dots and higher average paper reflectance
        let light_src = Image::<f32, 3>::from_size_val(size, 0.75).unwrap();
        halftone_monochrome(&light_src, &mut gray_scratch, &mut dst, 8.0, 45.0).unwrap();
        let light_mean: f32 = dst
            .as_slice()
            .as_chunks::<3>()
            .0
            .iter()
            .map(|px| px[0])
            .sum::<f32>()
            / (48.0 * 48.0);
        assert!(
            light_mean > mean + 0.25,
            "expected lighter tone to produce smaller dots (light_mean={light_mean}, mid_mean={mean})"
        );
    }

    #[test]
    fn cmyk_halftone_preserves_white_black_and_separates_channels() {
        let size = ImageSize {
            width: 32,
            height: 32,
        };
        let mut dst = Image::<f32, 3>::from_size_val(size, 0.0).unwrap();

        // White stays white
        let white_src = Image::<f32, 3>::from_size_val(size, 1.0).unwrap();
        halftone_cmyk(&white_src, &mut dst, 8.0, 45.0).unwrap();
        assert!(dst.as_slice().iter().all(|&v| (v - 1.0).abs() < 1e-6));

        // Black stays black
        let black_src = Image::<f32, 3>::from_size_val(size, 0.0).unwrap();
        halftone_cmyk(&black_src, &mut dst, 8.0, 45.0).unwrap();
        assert!(dst.as_slice().iter().all(|&v| v.abs() < 1e-6));

        // Pure cyan (R=0, G=1, B=1) should leave G and B untouched (1.0) while screening R with Cyan dots
        let mut cyan_vec = Vec::with_capacity(32 * 32 * 3);
        for _ in 0..(32 * 32) {
            cyan_vec.extend_from_slice(&[0.0, 1.0, 1.0]);
        }
        let cyan_src = Image::<f32, 3>::new(size, cyan_vec).unwrap();
        halftone_cmyk(&cyan_src, &mut dst, 8.0, 45.0).unwrap();

        let mut min_r = 1.0_f32;
        for px in dst.as_slice().as_chunks::<3>().0 {
            min_r = min_r.min(px[0]);
            assert!((px[1] - 1.0).abs() < 1e-6);
            assert!((px[2] - 1.0).abs() < 1e-6);
        }
        assert!(min_r < 0.05, "expected cyan ink dots in R channel");
    }
}
