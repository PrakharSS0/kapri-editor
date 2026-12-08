use kornia_image::{Image, ImageError};
use kornia_imgproc::color::{
    linear_rgb_from_rgb, rgb_from_linear_rgb, rgb_from_rgba, rgba_from_rgb,
};

/// Pre-allocated working buffers for a single resolution tier (Preview or Full-Res).
///
/// Keeping all intermediate `kornia_image::Image` allocations alive inside the engine
/// eliminates per-frame WASM heap churn during 60 FPS slider interactions.
pub struct ResolutionBuffers {
    pub linear_src: Image<f32, 3>,
    pub linear_work: Image<f32, 3>,
    pub srgb_work: Image<f32, 3>,
    pub rgb8_work: Image<u8, 3>,
    pub rgba_out: Image<u8, 4>,
    /// Stored only when the source image contains translucent pixels (alpha < 255).
    alpha_channel: Option<Vec<u8>>,
}

impl ResolutionBuffers {
    /// Construct pre-allocated linear-light and sRGB scratch buffers from an `RGBA8` image.
    pub fn from_rgba8(rgba: &Image<u8, 4>) -> Result<Self, ImageError> {
        let size = rgba.size();
        let rgba_slice = rgba.as_slice();

        // Only allocate an alpha sidecar if at least one pixel is non-opaque.
        let (rgba_pixels, _) = rgba_slice.as_chunks::<4>();
        let has_transparency = rgba_pixels.iter().any(|px| px[3] != 255);
        let alpha_channel = if has_transparency {
            Some(rgba_pixels.iter().map(|px| px[3]).collect())
        } else {
            None
        };

        let mut rgb8 = Image::<u8, 3>::from_size_val(size, 0)?;
        rgb_from_rgba(rgba, &mut rgb8, None)?;

        // Normalize gamma-encoded sRGB u8 [0..255] -> f32 [0.0..1.0]
        let inv_255 = 1.0_f32 / 255.0;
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
            linear_work,
            srgb_work,
            rgb8_work: rgb8,
            rgba_out,
            alpha_channel,
        })
    }

    /// Encode `linear_work` back to gamma-corrected `RGBA8` inside `rgba_out`.
    ///
    /// When `invert` is `true`, flips each 8-bit sRGB channel (`New = 255 - Old`)
    /// for true film-negative inversion while preserving the original alpha channel.
    pub fn finalize_to_rgba8(&mut self, invert: bool) -> Result<(), ImageError> {
        rgb_from_linear_rgb(&self.linear_work, &mut self.srgb_work)?;

        for (&val_f32, out_u8) in self
            .srgb_work
            .as_slice()
            .iter()
            .zip(self.rgb8_work.as_slice_mut().iter_mut())
        {
            let quantized = (val_f32.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
            *out_u8 = if invert { 255 - quantized } else { quantized };
        }

        rgba_from_rgb(&self.rgb8_work, &mut self.rgba_out)?;

        if let Some(ref alpha) = self.alpha_channel {
            let (out_pixels, _) = self.rgba_out.as_slice_mut().as_chunks_mut::<4>();
            for (rgba_px, &a) in out_pixels.iter_mut().zip(alpha.iter()) {
                rgba_px[3] = a;
            }
        }

        Ok(())
    }

    pub fn width(&self) -> usize {
        self.rgba_out.width()
    }

    pub fn height(&self) -> usize {
        self.rgba_out.height()
    }
}
