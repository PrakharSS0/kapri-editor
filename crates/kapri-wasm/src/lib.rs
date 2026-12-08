#[cfg(target_arch = "wasm32")]
use getrandom as _;

pub mod buffers;
pub mod effects;

use buffers::ResolutionBuffers;
pub use effects::{crop::CropParams, texture::TextureParams, tone::EditParams};
use kornia_image::{Image, ImageSize};
use kornia_imgproc::{interpolation::InterpolationMode, resize::resize_fast_u8};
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
            ResolutionBuffers::from_rgba8(&full_rgba)?
        } else {
            let scale = clamped_preview_max as f32 / max_edge as f32;
            let prev_size = ImageSize {
                width: ((width as f32 * scale).round() as usize).max(1),
                height: ((height as f32 * scale).round() as usize).max(1),
            };
            let mut prev_rgba = Image::<u8, 4>::from_size_val(prev_size, 0)?;
            resize_fast_u8(&full_rgba, &mut prev_rgba, InterpolationMode::Bilinear)?;
            ResolutionBuffers::from_rgba8(&prev_rgba)?
        };

        let full_buffers = ResolutionBuffers::from_rgba8(&full_rgba)?;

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

    /// Execute the geometric + Linear-RGB tone/color + texture pass on the preview buffer.
    pub fn render_preview(
        &mut self,
        params: &EditParams,
        texture: &TextureParams,
        crop: &CropParams,
    ) -> Result<(), JsError> {
        self.preview
            .render_pipeline(*params, *texture, *crop, 1.0)?;
        Ok(())
    }

    /// Pointer to the preview `RGBA8` output slice inside WASM linear memory.
    pub fn preview_rgba_ptr(&self) -> *const u8 {
        self.preview.rgba_out.as_slice().as_ptr()
    }

    /// Byte length of the preview `RGBA8` output slice.
    pub fn preview_rgba_len(&self) -> usize {
        self.preview.rgba_out.as_slice().len()
    }

    /// Execute the geometric + Linear-RGB tone/color + texture pass on the full-resolution buffer.
    pub fn render_full(
        &mut self,
        params: &EditParams,
        texture: &TextureParams,
        crop: &CropParams,
    ) -> Result<(), JsError> {
        let full_max = self.full.src_width().max(self.full.src_height()) as f32;
        let prev_max = self
            .preview
            .src_width()
            .max(self.preview.src_height())
            .max(1) as f32;
        let res_scale = (full_max / prev_max).max(1.0);
        self.full
            .render_pipeline(*params, *texture, *crop, res_scale)?;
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
        let texture = TextureParams::neutral();
        let crop = CropParams::neutral();
        engine
            .render_preview(&params, &texture, &crop)
            .expect("preview render should succeed");
        engine
            .render_full(&params, &texture, &crop)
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
        let texture = TextureParams::neutral();

        engine
            .render_preview(&neutral, &texture, &crop)
            .expect("cropped preview should render");
        engine
            .render_full(&neutral, &texture, &crop)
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
        let texture = TextureParams::neutral();
        let crop = CropParams::neutral();

        engine
            .render_full(&invert_only, &texture, &crop)
            .expect("invert render should succeed");

        let out =
            unsafe { std::slice::from_raw_parts(engine.full_rgba_ptr(), engine.full_rgba_len()) };

        assert_eq!(&out[0..4], &[0, 0, 0, 255]);
        assert_eq!(&out[4..8], &[255, 255, 255, 200]);
        assert_eq!(&out[8..12], &[0, 255, 255, 255]);
        assert!((out[12] as i32 - 127).abs() <= 1);
    }
}
