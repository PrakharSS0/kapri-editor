#[cfg(target_arch = "wasm32")]
use getrandom as _;

pub mod buffers;
pub mod effects;
pub mod session;

use buffers::ResolutionBuffers;
pub use effects::{
    blend::LayerCompositor,
    crop::CropParams,
    curves::CurvesParams,
    cutout::{CutoutParams, CUTOUT_VIEW_COMPOSITE},
    stylize::StylizeParams,
    texture::TextureParams,
    tone::EditParams,
};
use kornia_image::{Image, ImageSize};
use kornia_imgproc::{interpolation::InterpolationMode, resize::resize_fast_u8};
pub use session::{
    decode_layer_state, encode_layer_state, pack_image_asset, unpack_image_asset,
    DecodedLayerState, UnpackedImageAsset,
};
use wasm_bindgen::prelude::*;

/// Stateful dual-resolution photo processing engine backed by `kornia-rs`.
///
/// Holds both a downscaled `preview` buffer (for <4 ms interactive slider updates)
/// and the `full` resolution buffer (for crisp lossless/high-res export) in WASM memory.
#[wasm_bindgen]
pub struct PhotoEditorEngine {
    full: ResolutionBuffers,
    preview: ResolutionBuffers,
}

#[wasm_bindgen]
impl PhotoEditorEngine {
    /// Initialize the engine once when an image is uploaded.
    #[wasm_bindgen(constructor)]
    pub fn new(
        rgba_bytes: &[u8],
        width: usize,
        height: usize,
        max_preview_dim: usize,
    ) -> Result<PhotoEditorEngine, JsError> {
        if width == 0 || height == 0 {
            return Err(JsError::new(
                "Image width and height must be greater than zero.",
            ));
        }

        let expected_len = width
            .checked_mul(height)
            .and_then(|px| px.checked_mul(4))
            .ok_or_else(|| JsError::new("Image dimensions overflow buffer size calculation."))?;

        if rgba_bytes.len() != expected_len {
            return Err(JsError::new(&format!(
                "Invalid RGBA buffer length: expected {} bytes for {}x{}, got {} bytes.",
                expected_len,
                width,
                height,
                rgba_bytes.len()
            )));
        }

        let clamped_preview_max = max_preview_dim.max(64);
        let full_size = ImageSize { width, height };
        let full_rgba = Image::<u8, 4>::new(full_size, rgba_bytes.to_vec())?;

        // Compute aspect-preserving preview dimensions
        let max_edge = width.max(height);
        let preview_buffers = if max_edge <= clamped_preview_max {
            ResolutionBuffers::from_rgba8(&full_rgba, true)?
        } else {
            let scale = clamped_preview_max as f32 / max_edge as f32;
            let prev_size = ImageSize {
                width: ((width as f32 * scale).round() as usize).max(1),
                height: ((height as f32 * scale).round() as usize).max(1),
            };
            let mut prev_rgba = Image::<u8, 4>::from_size_val(prev_size, 0)?;
            resize_fast_u8(&full_rgba, &mut prev_rgba, InterpolationMode::Bilinear)?;
            ResolutionBuffers::from_rgba8(&prev_rgba, true)?
        };

        let full_buffers = ResolutionBuffers::from_rgba8(&full_rgba, false)?;

        Ok(Self {
            full: full_buffers,
            preview: preview_buffers,
        })
    }

    /// Original uncropped full-resolution width.
    pub fn full_width(&self) -> usize {
        self.full.src_width()
    }

    /// Original uncropped full-resolution height.
    pub fn full_height(&self) -> usize {
        self.full.src_height()
    }

    /// Active (post-crop) full-resolution output width.
    pub fn full_out_width(&self) -> usize {
        self.full.out_width()
    }

    /// Active (post-crop) full-resolution output height.
    pub fn full_out_height(&self) -> usize {
        self.full.out_height()
    }

    /// Original uncropped preview width.
    pub fn preview_width(&self) -> usize {
        self.preview.src_width()
    }

    /// Original uncropped preview height.
    pub fn preview_height(&self) -> usize {
        self.preview.src_height()
    }

    /// Active (post-crop) preview output width.
    pub fn preview_out_width(&self) -> usize {
        self.preview.out_width()
    }

    /// Active (post-crop) preview output height.
    pub fn preview_out_height(&self) -> usize {
        self.preview.out_height()
    }

    /// Execute the cutout + geometric + Linear-RGB tone/color + texture + curves + stylize pass on the preview buffer.
    pub fn render_preview(
        &mut self,
        params: &EditParams,
        curves: &CurvesParams,
        texture: &TextureParams,
        stylize: &StylizeParams,
        crop: &CropParams,
        cutout: &CutoutParams,
    ) -> Result<(), JsError> {
        self.preview
            .render_pipeline(*params, curves, *texture, *stylize, crop, cutout, 1.0)?;
        Ok(())
    }

    /// Evaluate the preview cutout matte and return normalized `[x, y, w, h]` non-transparent
    /// source-space subject bounds in `[0.0, 1.0]`.
    pub fn compute_cutout_bounds(&mut self, cutout: &CutoutParams) -> Vec<f32> {
        let clean = cutout.clone().sanitized();
        let size = self.preview.linear_src.size();
        if self
            .preview
            .cutout_state
            .evaluate_matte(&clean, &self.preview.linear_src, 1.0)
        {
            self.preview
                .cutout_state
                .compute_active_matte_bounds(size)
                .to_vec()
        } else {
            vec![0.0, 0.0, 1.0, 1.0]
        }
    }

    /// Pointer to the preview `RGBA8` output slice inside WASM linear memory.
    pub fn preview_rgba_ptr(&self) -> *const u8 {
        self.preview.rgba_out.as_slice().as_ptr()
    }

    /// Byte length of the preview `RGBA8` output slice.
    pub fn preview_rgba_len(&self) -> usize {
        self.preview.rgba_out.as_slice().len()
    }

    /// Pointer to the packed `[R(256), G(256), B(256), Luma(256)]` `u32` pre-curve histogram in WASM memory.
    pub fn preview_histogram_ptr(&self) -> *const u32 {
        match self.preview.curves_stats() {
            Some(stats) => stats.packed_histogram_slice().as_ptr(),
            None => std::ptr::null(),
        }
    }

    /// Number of `u32` elements in the packed pre-curve histogram (`1024`).
    pub fn preview_histogram_len(&self) -> usize {
        match self.preview.curves_stats() {
            Some(stats) => stats.packed_histogram_slice().len(),
            None => 0,
        }
    }

    /// Pointer to the downsampled (`<= 256px`) pre-curve `RGB8` probe buffer inside WASM memory.
    pub fn preview_probe_rgb_ptr(&self) -> *const u8 {
        match self.preview.curves_stats() {
            Some(stats) => stats.probe_rgb8_slice().as_ptr(),
            None => std::ptr::null(),
        }
    }

    /// Byte length of the pre-curve `RGB8` probe buffer (`probe_width * probe_height * 3`).
    pub fn preview_probe_rgb_len(&self) -> usize {
        match self.preview.curves_stats() {
            Some(stats) => stats.probe_rgb8_slice().len(),
            None => 0,
        }
    }

    /// Width of the pre-curve `RGB8` probe grid.
    pub fn preview_probe_width(&self) -> usize {
        self.preview
            .curves_stats()
            .map_or(0, |stats| stats.probe_width())
    }

    /// Height of the pre-curve `RGB8` probe grid.
    pub fn preview_probe_height(&self) -> usize {
        self.preview
            .curves_stats()
            .map_or(0, |stats| stats.probe_height())
    }

    /// Execute the cutout + geometric + Linear-RGB tone/color + texture + curves + stylize pass on the full-resolution buffer.
    /// Diagnostic cutout view modes (Ruby Overlay / Alpha Matte) are always forced to `CUTOUT_VIEW_COMPOSITE` on export.
    pub fn render_full(
        &mut self,
        params: &EditParams,
        curves: &CurvesParams,
        texture: &TextureParams,
        stylize: &StylizeParams,
        crop: &CropParams,
        cutout: &CutoutParams,
    ) -> Result<(), JsError> {
        let full_max = self.full.src_width().max(self.full.src_height()) as f32;
        let prev_max = self
            .preview
            .src_width()
            .max(self.preview.src_height())
            .max(1) as f32;
        let res_scale = (full_max / prev_max).max(1.0);
        let mut export_cutout = cutout.clone();
        export_cutout.view_mode = CUTOUT_VIEW_COMPOSITE;
        self.full.render_pipeline(
            *params,
            curves,
            *texture,
            *stylize,
            crop,
            &export_cutout,
            res_scale,
        )?;
        Ok(())
    }

    /// Pointer to the full-resolution `RGBA8` output slice inside WASM linear memory.
    pub fn full_rgba_ptr(&self) -> *const u8 {
        self.full.rgba_out.as_slice().as_ptr()
    }

    /// Byte length of the full-resolution `RGBA8` output slice.
    pub fn full_rgba_len(&self) -> usize {
        self.full.rgba_out.as_slice().len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_downscales_preview_and_preserves_full_res_alpha() {
        let width = 200;
        let height = 100;
        let mut rgba = vec![0u8; width * height * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            *px = [120, 160, 200, 180]; // translucent pixel
        }

        let mut engine =
            PhotoEditorEngine::new(&rgba, width, height, 100).expect("engine should initialize");
        assert_eq!(engine.full_width(), 200);
        assert_eq!(engine.full_height(), 100);
        assert_eq!(engine.preview_width(), 100);
        assert_eq!(engine.preview_height(), 50);

        let params = EditParams::new(0.05, 0.5, 1.2, 0.3, 0.1, -0.2, 0.1, -0.1, false);
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();
        let crop = CropParams::neutral();
        let cutout = CutoutParams::neutral();
        engine
            .render_preview(&params, &curves, &texture, &stylize, &crop, &cutout)
            .expect("preview render should succeed");
        engine
            .render_full(&params, &curves, &texture, &stylize, &crop, &cutout)
            .expect("full render should succeed");

        assert_eq!(engine.preview_rgba_len(), 100 * 50 * 4);
        assert_eq!(engine.full_rgba_len(), 200 * 100 * 4);

        let full_slice =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        assert_eq!(full_slice[3], 180);
    }

    #[test]
    fn engine_crops_and_rotates_both_preview_and_full_res() {
        let width = 200;
        let height = 100;
        let rgba = vec![200u8; width * height * 4];

        let mut engine =
            PhotoEditorEngine::new(&rgba, width, height, 100).expect("engine should initialize");

        // 1:1 square center crop on 200x100 -> 100x100 full, 50x50 preview, rotated 15 deg + Z zoom
        let crop = CropParams::new(0.25, 0.0, 0.50, 1.0, 15.0, 0.05, -0.05, 0.25);
        let neutral = EditParams::neutral();
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();
        let cutout = CutoutParams::neutral();

        engine
            .render_preview(&neutral, &curves, &texture, &stylize, &crop, &cutout)
            .expect("cropped preview should render");
        engine
            .render_full(&neutral, &curves, &texture, &stylize, &crop, &cutout)
            .expect("cropped full-res should render");

        assert_eq!(engine.preview_out_width(), 50);
        assert_eq!(engine.preview_out_height(), 50);
        assert_eq!(engine.preview_rgba_len(), 50 * 50 * 4);

        assert_eq!(engine.full_out_width(), 100);
        assert_eq!(engine.full_out_height(), 100);
        assert_eq!(engine.full_rgba_len(), 100 * 100 * 4);
    }

    #[test]
    fn invert_flips_srgb_channels_to_255_minus_old_and_keeps_alpha() {
        let rgba: Vec<u8> = vec![
            255, 255, 255, 255, // white -> black (0, 0, 0, 255)
            0, 0, 0, 200, // black -> white (255, 255, 255, 200)
            255, 0, 0, 255, // red -> cyan (0, 255, 255, 255)
            128, 128, 128, 255, // mid-gray -> ~127
        ];

        let mut engine = PhotoEditorEngine::new(&rgba, 4, 1, 64).expect("engine should initialize");
        let invert_only = EditParams {
            invert: true,
            ..EditParams::neutral()
        };
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();
        let crop = CropParams::neutral();
        let cutout = CutoutParams::neutral();

        engine
            .render_full(&invert_only, &curves, &texture, &stylize, &crop, &cutout)
            .expect("invert render should succeed");

        let out =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };

        assert_eq!(&out[0..4], &[0, 0, 0, 255]);
        assert_eq!(&out[4..8], &[255, 255, 255, 200]);
        assert_eq!(&out[8..12], &[0, 255, 255, 255]);
        assert!((out[12] as i32 - 127).abs() <= 1);
    }

    #[test]
    fn engine_applies_all_dither_algorithms_color_selectors_and_pixel_scale() {
        let width = 16;
        let height = 16;
        let mut rgba = vec![0u8; width * height * 4];
        for (i, px) in rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let x = i % width;
            let y = i / width;
            *px = [
                ((x * 16).min(255)) as u8,
                ((y * 16).min(255)) as u8,
                128,
                175,
            ];
        }

        let mut engine =
            PhotoEditorEngine::new(&rgba, width, height, 64).expect("engine should initialize");
        let neutral = EditParams::neutral();
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let crop = CropParams::neutral();

        // 1. Monochrome 2-color test across all 7 dithering modes + alpha preservation
        for mode in [
            effects::stylize::DITHER_BAYER_4X4,
            effects::stylize::DITHER_BAYER_ORDERED,
            effects::stylize::DITHER_KNOLL,
            effects::stylize::DITHER_FLOYD_STEINBERG,
            effects::stylize::DITHER_ATKINSON,
            effects::stylize::DITHER_JARVIS_JUDICE_NINKE,
            effects::stylize::DITHER_DIZZY,
        ] {
            let stylize = StylizeParams::new(
                mode,
                effects::stylize::COLOR_SELECT_KMEANS,
                true,
                2,
                1.0,
                1,
                effects::stylize::HALFTONE_OFF,
                8.0,
                45.0,
            );
            engine
                .render_full(
                    &neutral,
                    &curves,
                    &texture,
                    &stylize,
                    &crop,
                    &CutoutParams::neutral(),
                )
                .expect("monochrome dither render should succeed");

            let out = unsafe {
                std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len())
            };
            let (out_pixels, _) = out.as_chunks::<4>();
            for px in out_pixels {
                assert!(
                    px[0] == 0 || px[0] == 255,
                    "expected 1-bit quantized R in mode {mode}, got {}",
                    px[0]
                );
                assert_eq!(px[0], px[1]);
                assert_eq!(px[1], px[2]);
                assert_eq!(px[3], 175);
            }
        }

        // 2. Picked color palette (K-means, Median cut, Popularity) with num_colors = 4 + pixel_scale = 2
        for selector in [
            effects::stylize::COLOR_SELECT_KMEANS,
            effects::stylize::COLOR_SELECT_MEDIAN_CUT,
            effects::stylize::COLOR_SELECT_POPULARITY,
        ] {
            let stylize = StylizeParams::new(
                effects::stylize::DITHER_JARVIS_JUDICE_NINKE,
                selector,
                false,
                4,
                1.0,
                2,
                effects::stylize::HALFTONE_OFF,
                8.0,
                45.0,
            );
            engine
                .render_full(
                    &neutral,
                    &curves,
                    &texture,
                    &stylize,
                    &crop,
                    &CutoutParams::neutral(),
                )
                .expect("picked palette render should succeed");

            let out = unsafe {
                std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len())
            };
            let (out_pixels, _) = out.as_chunks::<4>();
            let mut distinct = std::collections::HashSet::new();
            for px in out_pixels {
                distinct.insert([px[0], px[1], px[2]]);
                assert_eq!(px[3], 175);
            }
            assert!(
                distinct.len() <= 4,
                "expected at most 4 distinct colors, got {}",
                distinct.len()
            );
            // Verify 2x2 pixel block uniformity at top-left
            assert_eq!(&out[0..3], &out[4..7]);
            assert_eq!(&out[0..3], &out[width * 4..width * 4 + 3]);
        }
    }

    #[test]
    fn engine_applies_monochrome_and_cmyk_halftone() {
        let width = 32;
        let height = 32;
        let mut rgba = vec![0u8; width * height * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            *px = [210, 110, 70, 255];
        }

        let mut engine =
            PhotoEditorEngine::new(&rgba, width, height, 64).expect("engine should initialize");
        let neutral = EditParams::neutral();
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let crop = CropParams::neutral();

        // Monochrome halftone produces grayscale pixels
        let mono_halftone = StylizeParams::new(
            effects::stylize::DITHER_OFF,
            effects::stylize::COLOR_SELECT_KMEANS,
            false,
            8,
            1.0,
            1,
            effects::stylize::HALFTONE_MONOCHROME,
            8.0,
            45.0,
        );
        engine
            .render_full(
                &neutral,
                &curves,
                &texture,
                &mono_halftone,
                &crop,
                &CutoutParams::neutral(),
            )
            .expect("mono halftone render should succeed");
        let out_mono =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        let (mono_pixels, _) = out_mono.as_chunks::<4>();
        for px in mono_pixels {
            assert_eq!(px[0], px[1]);
            assert_eq!(px[1], px[2]);
        }

        // CMYK halftone preserves color modulation across channels
        let cmyk_halftone = StylizeParams::new(
            effects::stylize::DITHER_OFF,
            effects::stylize::COLOR_SELECT_KMEANS,
            false,
            8,
            1.0,
            1,
            effects::stylize::HALFTONE_CMYK,
            8.0,
            45.0,
        );
        engine
            .render_full(
                &neutral,
                &curves,
                &texture,
                &cmyk_halftone,
                &crop,
                &CutoutParams::neutral(),
            )
            .expect("cmyk halftone render should succeed");
        let out_cmyk =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        let (cmyk_pixels, _) = out_cmyk.as_chunks::<4>();
        assert!(cmyk_pixels
            .iter()
            .any(|px| px[0] != px[1] || px[1] != px[2]));
    }

    #[test]
    fn rotated_opaque_image_has_transparent_out_of_bounds_corners() {
        let width = 32;
        let height = 32;
        let mut rgba = vec![0u8; width * height * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            *px = [200, 140, 80, 255];
        }

        let mut engine =
            PhotoEditorEngine::new(&rgba, width, height, 64).expect("engine should initialize");
        let neutral = EditParams::neutral();
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();
        let rotated = CropParams::new(0.0, 0.0, 1.0, 1.0, 45.0, 0.0, 0.0, 0.0);

        engine
            .render_full(
                &neutral,
                &curves,
                &texture,
                &stylize,
                &rotated,
                &CutoutParams::neutral(),
            )
            .expect("rotated render should succeed");

        let out =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        // Corner (0, 0) lies outside the rotated 32x32 square -> transparent
        assert_eq!(out[3], 0);
        // Center (16, 16) stays solid opaque
        let center_idx = (16 * width + 16) * 4;
        assert_eq!(out[center_idx + 3], 255);
    }

    #[test]
    fn engine_free_crop_polygon_masks_and_trims_inside_and_inverts_outside() {
        let width = 160;
        let height = 160;
        let mut rgba = vec![0u8; width * height * 4];
        for px in rgba.as_chunks_mut::<4>().0 {
            *px = [220, 120, 60, 255];
        }

        let mut engine =
            PhotoEditorEngine::new(&rgba, width, height, 80).expect("engine should initialize");
        let neutral = EditParams::neutral();
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();

        // Triangle inside [0.25..0.75, 0.25..0.75] -> trimmed full-res output = 80x80, preview = 40x40
        let triangle = [0.50, 0.25, 0.75, 0.75, 0.25, 0.75];
        let mut inside_crop = CropParams::neutral();
        inside_crop.set_free_crop_polygon(&triangle, false, true);

        let cutout = CutoutParams::neutral();
        engine
            .render_preview(&neutral, &curves, &texture, &stylize, &inside_crop, &cutout)
            .expect("inside preview should render");
        engine
            .render_full(&neutral, &curves, &texture, &stylize, &inside_crop, &cutout)
            .expect("inside full should render");

        assert_eq!(engine.preview_out_width(), 40);
        assert_eq!(engine.preview_out_height(), 40);
        assert_eq!(engine.full_out_width(), 80);
        assert_eq!(engine.full_out_height(), 80);

        let out_inside =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        // Top-left corner (0, 0) of trimmed 80x80 box lies outside triangle -> alpha = 0
        assert_eq!(out_inside[3], 0);
        // Bottom-center (40, 64) of trimmed 80x80 box lies deep inside triangle -> alpha = 255
        let inside_idx = (64 * 80 + 40) * 4;
        assert_eq!(out_inside[inside_idx + 3], 255);

        // Inverted (outside) mode: keeps full 160x160 frame, punches transparent hole inside triangle
        let mut outside_crop = CropParams::neutral();
        outside_crop.set_free_crop_polygon(&triangle, true, true);
        engine
            .render_full(
                &neutral,
                &curves,
                &texture,
                &stylize,
                &outside_crop,
                &cutout,
            )
            .expect("outside full should render");

        assert_eq!(engine.full_out_width(), 160);
        assert_eq!(engine.full_out_height(), 160);

        let out_outside =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        // Outer corner (0, 0) stays opaque (255)
        assert_eq!(out_outside[3], 255);
        // Interior of triangle (80, 104) is transparent (0)
        let hole_idx = (104 * 160 + 80) * 4;
        assert_eq!(out_outside[hole_idx + 3], 0);

        // Clearing back to neutral restores full opaque 160x160
        let reset = CropParams::neutral();
        engine
            .render_full(&neutral, &curves, &texture, &stylize, &reset, &cutout)
            .expect("neutral reset should render");
        let out_reset =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        assert_eq!(out_reset[hole_idx + 3], 255);
    }

    #[test]
    fn engine_applies_curves_and_exposes_pre_curve_histogram_and_probe() {
        let rgba: Vec<u8> = vec![
            0, 0, 0, 255, // pure black
            128, 128, 128, 255, // mid-gray
            255, 255, 255, 255, // pure white
        ];
        let mut engine = PhotoEditorEngine::new(&rgba, 3, 1, 64).expect("engine should initialize");
        assert_eq!(engine.preview_histogram_len(), 1024);
        assert_eq!(engine.preview_probe_width(), 3);
        assert_eq!(engine.preview_probe_height(), 1);
        assert_eq!(engine.preview_probe_rgb_len(), 9);

        // Matte lift on Master (0 -> 0.10, 1 -> 0.90) + Red boost in midtones + Blue drop in midtones
        let curves = CurvesParams::new(
            &[0.0, 0.10, 1.0, 0.90],
            &[0.0, 0.0, 0.5, 0.70, 1.0, 1.0],
            &[0.0, 0.0, 1.0, 1.0],
            &[0.0, 0.0, 0.5, 0.30, 1.0, 1.0],
        );
        let neutral = EditParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();
        let crop = CropParams::neutral();
        let cutout = CutoutParams::neutral();

        engine
            .render_preview(&neutral, &curves, &texture, &stylize, &crop, &cutout)
            .expect("curves preview should render");
        engine
            .render_full(&neutral, &curves, &texture, &stylize, &crop, &cutout)
            .expect("curves full should render");

        let out =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        // Matte black lifted to ~26 (0.10 * 255)
        assert!((out[0] as i32 - 26).abs() <= 2);
        // Mid-gray shifts warm (R > G > B)
        assert!(out[4] > out[5] && out[5] > out[6]);
        // Matte white pulled down to ~230 (0.90 * 255)
        assert!((out[8] as i32 - 230).abs() <= 2);

        // Pre-curve probe still holds un-curved black (0), mid-gray (~128), and white (255)!
        let probe = unsafe {
            std::slice::from_raw_parts(
                engine.preview_probe_rgb_ptr(),
                engine.preview_probe_rgb_len(),
            )
        };
        assert_eq!(probe[0], 0);
        assert!((probe[3] as i32 - 128).abs() <= 1);
        assert_eq!(probe[6], 255);
    }

    #[test]
    fn engine_color_key_cutout_ruby_overlay_and_export_composite_safeguard() {
        let width = 80;
        let height = 80;
        let mut rgba = vec![0u8; width * height * 4];
        for (i, px) in rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let x = i % width;
            let y = i / width;
            if (20..60).contains(&x) && (20..60).contains(&y) {
                *px = [30, 60, 200, 255]; // blue center subject
            } else {
                *px = [245, 245, 245, 255]; // bright white backdrop
            }
        }

        let mut engine =
            PhotoEditorEngine::new(&rgba, width, height, 64).expect("engine should initialize");

        let ruby_cutout = CutoutParams::new(
            true,
            effects::cutout::CUTOUT_SOURCE_COLOR_AUTO_BORDER,
            false,
            24.0,
            8.0,
            0.45,
            0.0,
            0.0,
            false,
            0.0,
            0.0,
            0.65,
            true,
            effects::cutout::CUTOUT_VIEW_RUBY_OVERLAY,
        );
        let bounds = engine.compute_cutout_bounds(&ruby_cutout);
        assert_eq!(bounds.len(), 4);
        assert!(bounds[0] > 0.15 && bounds[2] < 0.70);

        let neutral = EditParams::neutral();
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();
        let crop = CropParams::neutral();

        // Preview in Ruby Overlay keeps alpha = 255 for visual brush context
        engine
            .render_preview(&neutral, &curves, &texture, &stylize, &crop, &ruby_cutout)
            .expect("ruby preview should render");
        let prev_out = unsafe {
            std::slice::from_raw_parts(engine.preview_rgba_ptr(), engine.preview_rgba_len())
        };
        assert_eq!(prev_out[3], 255);

        // Full-res export automatically enforces CUTOUT_VIEW_COMPOSITE (transparent background!)
        engine
            .render_full(&neutral, &curves, &texture, &stylize, &crop, &ruby_cutout)
            .expect("full export should render composite");
        let full_out =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };
        assert_eq!(full_out[3], 0);
        let center_idx = (40 * width + 40) * 4;
        assert_eq!(full_out[center_idx + 3], 255);
    }
}
