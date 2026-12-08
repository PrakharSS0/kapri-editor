//! Stylize Effects pipeline (`Print Halftone`, `Pixel Scale`, `Color Selection`, & `Dithering`)
//! operating in gamma-encoded sRGB `[0.0..1.0]`.
//!
//! Execution order when active:
//! 1. **Print Halftone** (Monochrome or Anti-Moiré CMYK)
//! 2. **Pixel Scale Downsample** (`eff_scale > 1`: box-average into `pixel_low`)
//! 3. **Color Selection + Dithering** (extract `2..64` colors via K-means / Median cut / Popularity
//!    or build evenly spaced Monochrome shades, then dither strictly onto that palette)
//! 4. **Pixel Scale Upsample** (`eff_scale > 1`: nearest-neighbor crisp blocks back to `srgb_work`)

use super::{
    dither::{
        dither_palette_bayer_4x4, dither_palette_bayer_8x8, dither_palette_dizzy,
        dither_palette_error_diffusion, dither_palette_knoll, DiffusionKernel, DizzyScratch,
        KnollCache,
    },
    halftone::{halftone_cmyk, halftone_monochrome},
    palette::{extract_palette, ColorSelectionMethod, PaletteScratch},
    pixelate::{downsample_box_srgb, pixelated_dimensions, upsample_nearest_srgb},
};
use kornia_image::{Image, ImageError, ImageSize};
use kornia_imgproc::color::{gray_from_rgb, rgb_from_gray};
use wasm_bindgen::prelude::*;

pub const DITHER_OFF: u8 = 0;
pub const DITHER_BAYER_4X4: u8 = 1;
pub const DITHER_BAYER_ORDERED: u8 = 2;
pub const DITHER_KNOLL: u8 = 3;
pub const DITHER_FLOYD_STEINBERG: u8 = 4;
pub const DITHER_ATKINSON: u8 = 5;
pub const DITHER_JARVIS_JUDICE_NINKE: u8 = 6;
pub const DITHER_DIZZY: u8 = 7;

pub const COLOR_SELECT_KMEANS: u8 = 0;
pub const COLOR_SELECT_MEDIAN_CUT: u8 = 1;
pub const COLOR_SELECT_POPULARITY: u8 = 2;

pub const HALFTONE_OFF: u8 = 0;
pub const HALFTONE_MONOCHROME: u8 = 1;
pub const HALFTONE_CMYK: u8 = 2;

/// Dithering, Color Selection, Pixelation, and Print Halftone parameters exposed to WASM / JS.
#[wasm_bindgen]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StylizeParams {
    /// Dither mode: `0`=Off, `1`=Bayer 4×4, `2`=Bayer-ordered 8×8, `3`=Knoll,
    /// `4`=Floyd–Steinberg, `5`=Atkinson, `6`=Jarvis–Judice–Ninke, `7`=Dizzy
    pub dither_mode: u8,
    /// Color selection method: `0`=K-means, `1`=Median cut, `2`=Popularity
    pub color_selection: u8,
    /// When `true`, quantizes onto an evenly spaced monochrome grayscale palette
    pub dither_monochrome: bool,
    /// Number of palette colors in `[2..=64]`
    pub num_colors: u8,
    /// Ordered threshold / pattern spread in `[0.0..=2.0]` (`1.0` = standard)
    pub dither_spread: f32,
    /// Pixelation block scale in `[1..=16]` (`1` = native sharp pixels)
    pub pixel_scale: u8,
    /// Halftone mode: `0` = Off, `1` = Monochrome, `2` = CMYK Comic
    pub halftone_mode: u8,
    /// Halftone dot cell pitch in preview pixels `[2.0..=32.0]` (`8.0` = default)
    pub halftone_cell_size: f32,
    /// Primary screen angle in degrees `[0.0..=90.0]` (`45.0` = classic newspaper)
    pub halftone_angle: f32,
}

impl Default for StylizeParams {
    fn default() -> Self {
        Self {
            dither_mode: DITHER_OFF,
            color_selection: COLOR_SELECT_KMEANS,
            dither_monochrome: false,
            num_colors: 8,
            dither_spread: 1.0,
            pixel_scale: 1,
            halftone_mode: HALFTONE_OFF,
            halftone_cell_size: 8.0,
            halftone_angle: 45.0,
        }
    }
}

#[wasm_bindgen]
impl StylizeParams {
    #[allow(clippy::too_many_arguments)]
    #[wasm_bindgen(constructor)]
    pub fn new(
        dither_mode: u8,
        color_selection: u8,
        dither_monochrome: bool,
        num_colors: u8,
        dither_spread: f32,
        pixel_scale: u8,
        halftone_mode: u8,
        halftone_cell_size: f32,
        halftone_angle: f32,
    ) -> Self {
        Self {
            dither_mode,
            color_selection,
            dither_monochrome,
            num_colors,
            dither_spread,
            pixel_scale,
            halftone_mode,
            halftone_cell_size,
            halftone_angle,
        }
        .sanitized()
    }

    /// Returns neutral (Dithering off, Pixel Scale 1×, Halftone off) parameters.
    pub fn neutral() -> Self {
        Self::default()
    }

    /// True when Dithering, Pixel Scale, and Halftone are all inactive.
    pub fn is_neutral(&self) -> bool {
        let p = self.sanitized();
        p.dither_mode == DITHER_OFF && p.halftone_mode == HALFTONE_OFF && p.pixel_scale <= 1
    }
}

impl StylizeParams {
    /// Clamp all fields to valid bounds and replace NaN/Infinity or unknown enum codes safely.
    pub fn sanitized(self) -> Self {
        let finite_or = |val: f32, fallback: f32| if val.is_finite() { val } else { fallback };
        let dither_mode = if self.dither_mode <= DITHER_DIZZY {
            self.dither_mode
        } else {
            DITHER_OFF
        };
        let color_selection = if self.color_selection <= COLOR_SELECT_POPULARITY {
            self.color_selection
        } else {
            COLOR_SELECT_KMEANS
        };
        let halftone_mode = if self.halftone_mode <= HALFTONE_CMYK {
            self.halftone_mode
        } else {
            HALFTONE_OFF
        };
        Self {
            dither_mode,
            color_selection,
            dither_monochrome: self.dither_monochrome,
            num_colors: self.num_colors.clamp(2, 64),
            dither_spread: finite_or(self.dither_spread, 1.0).clamp(0.0, 2.0),
            pixel_scale: self.pixel_scale.clamp(1, 16),
            halftone_mode,
            halftone_cell_size: finite_or(self.halftone_cell_size, 8.0).clamp(2.0, 32.0),
            halftone_angle: finite_or(self.halftone_angle, 45.0).clamp(0.0, 90.0),
        }
    }

    fn selection_method(&self) -> ColorSelectionMethod {
        match self.color_selection {
            COLOR_SELECT_MEDIAN_CUT => ColorSelectionMethod::MedianCut,
            COLOR_SELECT_POPULARITY => ColorSelectionMethod::Popularity,
            _ => ColorSelectionMethod::KMeans,
        }
    }
}

/// Lazily allocated scratch buffers owned by [`crate::buffers::ResolutionBuffers`]
/// so interactive Dithering/Pixelation/Halftone slider drags incur zero per-frame allocations.
#[derive(Default)]
pub struct StylizeScratch {
    pub gray_full: Option<Image<f32, 1>>,
    pub gray_low: Option<Image<f32, 1>>,
    pub srgb_dst: Option<Image<f32, 3>>,
    pub pixel_low: Option<Image<f32, 3>>,
    pub palette: Vec<[f32; 3]>,
    pub palette_scratch: PaletteScratch,
    pub knoll_cache: KnollCache,
    pub dizzy_scratch: DizzyScratch,
}

impl StylizeScratch {
    pub fn new() -> Self {
        Self::default()
    }

    fn ensure_gray_full(&mut self, size: ImageSize) -> Result<(), ImageError> {
        let realloc = match self.gray_full {
            Some(ref img) => img.size() != size,
            None => true,
        };
        if realloc {
            self.gray_full = Some(Image::<f32, 1>::from_size_val(size, 0.0)?);
        }
        Ok(())
    }

    fn ensure_gray_low(&mut self, size: ImageSize) -> Result<(), ImageError> {
        let realloc = match self.gray_low {
            Some(ref img) => img.size() != size,
            None => true,
        };
        if realloc {
            self.gray_low = Some(Image::<f32, 1>::from_size_val(size, 0.0)?);
        }
        Ok(())
    }

    fn ensure_srgb_dst(&mut self, size: ImageSize) -> Result<(), ImageError> {
        let realloc = match self.srgb_dst {
            Some(ref img) => img.size() != size,
            None => true,
        };
        if realloc {
            self.srgb_dst = Some(Image::<f32, 3>::from_size_val(size, 0.0)?);
        }
        Ok(())
    }

    fn ensure_pixel_low(&mut self, size: ImageSize) -> Result<(), ImageError> {
        let realloc = match self.pixel_low {
            Some(ref img) => img.size() != size,
            None => true,
        };
        if realloc {
            self.pixel_low = Some(Image::<f32, 3>::from_size_val(size, 0.0)?);
        }
        Ok(())
    }
}

fn build_monochrome_palette(num_colors: usize, out_palette: &mut Vec<[f32; 3]>) {
    out_palette.clear();
    let k = num_colors.clamp(2, 64);
    let max_step = (k - 1) as f32;
    for i in 0..k {
        let g = i as f32 / max_step;
        out_palette.push([g, g, g]);
    }
}

fn apply_dither_pass(
    target: &mut Image<f32, 3>,
    gray_buf: &mut Option<Image<f32, 1>>,
    params: StylizeParams,
    scratch_palette: &mut Vec<[f32; 3]>,
    palette_scratch: &mut PaletteScratch,
    knoll_cache: &mut KnollCache,
    dizzy_scratch: &mut DizzyScratch,
) -> Result<(), ImageError> {
    if params.dither_monochrome {
        if let Some(ref mut gray) = gray_buf {
            gray_from_rgb(target, gray)?;
            rgb_from_gray(gray, target)?;
        }
        build_monochrome_palette(params.num_colors as usize, scratch_palette);
    } else {
        extract_palette(
            target,
            params.selection_method(),
            params.num_colors as usize,
            palette_scratch,
            scratch_palette,
        );
    }

    let mut lookup = palette_scratch.prepare_lookup(scratch_palette);

    match params.dither_mode {
        DITHER_BAYER_4X4 => {
            dither_palette_bayer_4x4(target, params.dither_spread, &mut lookup);
        }
        DITHER_BAYER_ORDERED => {
            dither_palette_bayer_8x8(target, params.dither_spread, &mut lookup);
        }
        DITHER_KNOLL => {
            dither_palette_knoll(target, params.dither_spread, &mut lookup, knoll_cache);
        }
        DITHER_FLOYD_STEINBERG => {
            dither_palette_error_diffusion(target, DiffusionKernel::FloydSteinberg, &mut lookup);
        }
        DITHER_ATKINSON => {
            dither_palette_error_diffusion(target, DiffusionKernel::Atkinson, &mut lookup);
        }
        DITHER_JARVIS_JUDICE_NINKE => {
            dither_palette_error_diffusion(target, DiffusionKernel::JarvisJudiceNinke, &mut lookup);
        }
        DITHER_DIZZY => {
            dither_palette_dizzy(target, &mut lookup, dizzy_scratch);
        }
        _ => {}
    }

    Ok(())
}

/// Execute optional Halftone -> Pixel Scale -> Color Selection + Dithering in-place over `srgb_work`.
pub fn apply_stylize_pipeline(
    srgb_work: &mut Image<f32, 3>,
    raw_params: StylizeParams,
    scratch: &mut StylizeScratch,
    res_scale: f32,
) -> Result<(), ImageError> {
    let params = raw_params.sanitized();
    if params.is_neutral() {
        return Ok(());
    }

    let size = srgb_work.size();
    if size.width == 0 || size.height == 0 {
        return Ok(());
    }

    let scale_mult = res_scale.max(1.0);

    // 1. Print Halftone
    if params.halftone_mode != HALFTONE_OFF {
        scratch.ensure_srgb_dst(size)?;
        let cell_size = (params.halftone_cell_size * scale_mult).max(2.0);
        if params.halftone_mode == HALFTONE_MONOCHROME {
            scratch.ensure_gray_full(size)?;
        }
        if let Some(ref mut dst) = scratch.srgb_dst {
            match params.halftone_mode {
                HALFTONE_MONOCHROME => {
                    if let Some(ref mut gray) = scratch.gray_full {
                        halftone_monochrome(
                            srgb_work,
                            gray,
                            dst,
                            cell_size,
                            params.halftone_angle,
                        )?;
                    }
                }
                HALFTONE_CMYK => {
                    halftone_cmyk(srgb_work, dst, cell_size, params.halftone_angle)?;
                }
                _ => {}
            }
            std::mem::swap(srgb_work, dst);
        }
    }

    // 2. Pixel Scale + Color Selection + Dithering
    let eff_scale = if params.pixel_scale <= 1 {
        1
    } else {
        ((params.pixel_scale as f32) * scale_mult).round().max(1.0) as usize
    };

    if eff_scale > 1 {
        let low_size = pixelated_dimensions(size, eff_scale);
        scratch.ensure_pixel_low(low_size)?;
        if params.dither_mode != DITHER_OFF && params.dither_monochrome {
            scratch.ensure_gray_low(low_size)?;
        }

        if let Some(ref mut low) = scratch.pixel_low {
            downsample_box_srgb(srgb_work, low, eff_scale);

            if params.dither_mode != DITHER_OFF {
                apply_dither_pass(
                    low,
                    &mut scratch.gray_low,
                    params,
                    &mut scratch.palette,
                    &mut scratch.palette_scratch,
                    &mut scratch.knoll_cache,
                    &mut scratch.dizzy_scratch,
                )?;
            }

            upsample_nearest_srgb(low, srgb_work, eff_scale);
        }
    } else if params.dither_mode != DITHER_OFF {
        if params.dither_monochrome {
            scratch.ensure_gray_full(size)?;
        }
        apply_dither_pass(
            srgb_work,
            &mut scratch.gray_full,
            params,
            &mut scratch.palette,
            &mut scratch.palette_scratch,
            &mut scratch.knoll_cache,
            &mut scratch.dizzy_scratch,
        )?;
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stylize_params_sanitizes_invalid_codes_nans_and_bounds() {
        let dirty = StylizeParams::new(99, 77, false, 1, f32::NAN, 0, 77, f32::INFINITY, -15.0);
        assert_eq!(dirty.dither_mode, DITHER_OFF);
        assert_eq!(dirty.color_selection, COLOR_SELECT_KMEANS);
        assert_eq!(dirty.num_colors, 2);
        assert_eq!(dirty.dither_spread, 1.0);
        assert_eq!(dirty.pixel_scale, 1);
        assert_eq!(dirty.halftone_mode, HALFTONE_OFF);
        assert_eq!(dirty.halftone_cell_size, 8.0);
        assert_eq!(dirty.halftone_angle, 0.0);
        assert!(dirty.is_neutral());
    }

    #[test]
    fn neutral_stylize_is_noop_and_allocates_zero_scratch() {
        let size = ImageSize {
            width: 8,
            height: 8,
        };
        let orig = vec![0.42_f32; 8 * 8 * 3];
        let mut srgb = Image::<f32, 3>::new(size, orig.clone()).unwrap();
        let mut scratch = StylizeScratch::new();

        apply_stylize_pipeline(&mut srgb, StylizeParams::neutral(), &mut scratch, 1.0).unwrap();
        assert_eq!(srgb.as_slice(), orig.as_slice());
        assert!(scratch.gray_full.is_none());
        assert!(scratch.gray_low.is_none());
        assert!(scratch.srgb_dst.is_none());
        assert!(scratch.pixel_low.is_none());
    }
}
