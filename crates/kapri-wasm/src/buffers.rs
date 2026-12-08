use crate::effects::{
    color::apply_invert_u8,
    crop::{apply_geometric_transform, CropParams},
    texture::{apply_texture_pipeline, TextureParams, TextureScratch},
    tone::{apply_basic_adjustments, EditParams},
};
use kornia_image::{Image, ImageError, ImageSize};
use kornia_imgproc::color::{
    linear_rgb_from_rgb, rgb_from_linear_rgb, rgb_from_rgba, rgba_from_rgb,
};

/// Pre-allocated working buffers for a single resolution tier (Preview or Full-Res).
///
/// Reuses intermediate `kornia_image::Image` allocations across frames so 60 FPS
/// slider drags incur zero WASM heap churn.
pub struct ResolutionBuffers {
    pub linear_src: Image<f32, 3>,
    geo_linear: Option<Image<f32, 3>>,
    pub linear_work: Image<f32, 3>,
    pub srgb_work: Image<f32, 3>,
    pub rgb8_work: Image<u8, 3>,
    pub rgba_out: Image<u8, 4>,
    /// Stored only when the source image contains translucent pixels (alpha < 255).
    alpha_src: Option<Image<f32, 1>>,
    alpha_work: Option<Image<f32, 1>>,
    texture_scratch: TextureScratch,
}

impl ResolutionBuffers {
    /// Construct pre-allocated linear-light and sRGB scratch buffers from an `RGBA8` image.
    pub fn from_rgba8(rgba: &Image<u8, 4>) -> Result<Self, ImageError> {
        let size = rgba.size();
        let rgba_slice = rgba.as_slice();
        let inv_255 = 1.0_f32 / 255.0;

        let (rgba_pixels, _) = rgba_slice.as_chunks::<4>();
        let has_transparency = rgba_pixels.iter().any(|px| px[3] != 255);
        let alpha_src = if has_transparency {
            let alpha_f32: Vec<f32> = rgba_pixels
                .iter()
                .map(|px| (px[3] as f32) * inv_255)
                .collect();
            Some(Image::<f32, 1>::new(size, alpha_f32)?)
        } else {
            None
        };

        let mut rgb8 = Image::<u8, 3>::from_size_val(size, 0)?;
        rgb_from_rgba(rgba, &mut rgb8, None)?;

        // Normalize gamma-encoded sRGB u8 [0..255] -> f32 [0.0..1.0]
        let srgb_vec: Vec<f32> = rgb8
            .as_slice()
            .iter()
            .map(|&v| (v as f32) * inv_255)
            .collect();
        let srgb_f32 = Image::<f32, 3>::new(size, srgb_vec)?;

        // Convert gamma-encoded sRGB -> physically linear RGB via Kornia
        let mut linear_src = Image::<f32, 3>::from_size_val(size, 0.0)?;
        linear_rgb_from_rgb(&srgb_f32, &mut linear_src)?;

        let linear_work = Image::<f32, 3>::from_size_val(size, 0.0)?;
        let srgb_work = Image::<f32, 3>::from_size_val(size, 0.0)?;
        let mut rgba_out = Image::<u8, 4>::from_size_val(size, 255)?;
        rgba_out.as_slice_mut().copy_from_slice(rgba_slice);

        Ok(Self {
            linear_src,
            geo_linear: None,
            linear_work,
            srgb_work,
            rgb8_work: rgb8,
            rgba_out,
            alpha_src,
            alpha_work: None,
            texture_scratch: TextureScratch::new(),
        })
    }

    /// Resize output working buffers only when the active crop dimensions change.
    fn ensure_output_size(
        &mut self,
        out_size: ImageSize,
        needs_geo_scratch: bool,
    ) -> Result<(), ImageError> {
        if self.linear_work.size() != out_size {
            self.linear_work = Image::<f32, 3>::from_size_val(out_size, 0.0)?;
            self.srgb_work = Image::<f32, 3>::from_size_val(out_size, 0.0)?;
            self.rgb8_work = Image::<u8, 3>::from_size_val(out_size, 0)?;
            self.rgba_out = Image::<u8, 4>::from_size_val(out_size, 255)?;
        }

        if needs_geo_scratch {
            let alloc_geo = match self.geo_linear {
                Some(ref buf) => buf.size() != out_size,
                None => true,
            };
            if alloc_geo {
                self.geo_linear = Some(Image::<f32, 3>::from_size_val(out_size, 0.0)?);
            }

            if self.alpha_src.is_some() {
                let alloc_alpha = match self.alpha_work {
                    Some(ref buf) => buf.size() != out_size,
                    None => true,
                };
                if alloc_alpha {
                    self.alpha_work = Some(Image::<f32, 1>::from_size_val(out_size, 1.0)?);
                }
            }
        }

        Ok(())
    }

    /// Execute Geometric (Crop / Rotate / Translate) + Linear-RGB Tone/Color + Texture + sRGB/Invert pass.
    pub fn render_pipeline(
        &mut self,
        edit_params: EditParams,
        texture_params: TextureParams,
        crop_params: CropParams,
        res_scale: f32,
    ) -> Result<(), ImageError> {
        let crop = crop_params.sanitized();
        let rect = crop.resolve_pixel_rect(self.linear_src.size());
        let out_size = rect.size();
        let has_geo = !crop.is_neutral();

        self.ensure_output_size(out_size, has_geo)?;

        if has_geo {
            if let Some(ref mut geo_buf) = self.geo_linear {
                apply_geometric_transform(&self.linear_src, geo_buf, crop)?;
                apply_basic_adjustments(geo_buf, &mut self.linear_work, edit_params)?;
            }
            if let (Some(a_src), Some(a_dst)) = (&self.alpha_src, &mut self.alpha_work) {
                apply_geometric_transform(a_src, a_dst, crop)?;
            }
        } else {
            apply_basic_adjustments(&self.linear_src, &mut self.linear_work, edit_params)?;
        }

        apply_texture_pipeline(
            &mut self.linear_work,
            texture_params,
            &mut self.texture_scratch,
            res_scale,
        );

        self.finalize_to_rgba8(edit_params.invert, has_geo)
    }

    /// Encode `linear_work` back to gamma-corrected `RGBA8` inside `rgba_out`.
    fn finalize_to_rgba8(
        &mut self,
        invert: bool,
        used_transformed_alpha: bool,
    ) -> Result<(), ImageError> {
        rgb_from_linear_rgb(&self.linear_work, &mut self.srgb_work)?;

        for (&val_f32, out_u8) in self
            .srgb_work
            .as_slice()
            .iter()
            .zip(self.rgb8_work.as_slice_mut().iter_mut())
        {
            let quantized = (val_f32.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
            *out_u8 = apply_invert_u8(quantized, invert);
        }

        rgba_from_rgb(&self.rgb8_work, &mut self.rgba_out)?;

        let active_alpha = if used_transformed_alpha {
            self.alpha_work.as_ref()
        } else {
            self.alpha_src.as_ref()
        };

        if let Some(alpha_img) = active_alpha {
            let (out_pixels, _) = self.rgba_out.as_slice_mut().as_chunks_mut::<4>();
            for (rgba_px, &a_f32) in out_pixels.iter_mut().zip(alpha_img.as_slice().iter()) {
                rgba_px[3] = (a_f32.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
            }
        }

        Ok(())
    }

    pub fn src_width(&self) -> usize {
        self.linear_src.width()
    }

    pub fn src_height(&self) -> usize {
        self.linear_src.height()
    }

    pub fn out_width(&self) -> usize {
        self.rgba_out.width()
    }

    pub fn out_height(&self) -> usize {
        self.rgba_out.height()
    }
}
