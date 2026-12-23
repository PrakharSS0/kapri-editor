use crate::effects::{
    color::apply_invert_u8,
    crop::{apply_geometric_transform, apply_polygon_mask, CropParams, PolygonMaskScratch},
    curves::{apply_curves_srgb, CurvesParams, CurvesPreviewStats},
    cutout::{
        CutoutParams, CutoutTierState, CUTOUT_VIEW_ALPHA_MATTE, CUTOUT_VIEW_COMPOSITE,
        CUTOUT_VIEW_RUBY_OVERLAY,
    },
    stylize::{apply_stylize_pipeline, StylizeParams, StylizeScratch},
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
    defringed_linear: Option<Image<f32, 3>>,
    geo_linear: Option<Image<f32, 3>>,
    pub linear_work: Image<f32, 3>,
    pub srgb_work: Image<f32, 3>,
    pub rgb8_work: Image<u8, 3>,
    pub rgba_out: Image<u8, 4>,
    /// Stored only when the source image contains translucent pixels (alpha < 255).
    alpha_src: Option<Image<f32, 1>>,
    /// Lazily allocated solid-1.0 alpha mask used when an opaque image undergoes affine motion.
    opaque_alpha_src: Option<Image<f32, 1>>,
    /// Lazily allocated source-space combined `(alpha_src * cutout_matte)` buffer.
    combined_alpha_src: Option<Image<f32, 1>>,
    alpha_work: Option<Image<f32, 1>>,
    pub cutout_state: CutoutTierState,
    polygon_scratch: PolygonMaskScratch,
    texture_scratch: TextureScratch,
    stylize_scratch: StylizeScratch,
    curves_stats: Option<CurvesPreviewStats>,
}

impl ResolutionBuffers {
    /// Construct pre-allocated linear-light and sRGB scratch buffers from an `RGBA8` image.
    pub fn from_rgba8(rgba: &Image<u8, 4>, track_preview_stats: bool) -> Result<Self, ImageError> {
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

        let curves_stats = if track_preview_stats {
            let mut stats = CurvesPreviewStats::new();
            stats.update_from_pre_curve_srgb(&srgb_f32)?;
            Some(stats)
        } else {
            None
        };

        let linear_work = Image::<f32, 3>::from_size_val(size, 0.0)?;
        let srgb_work = Image::<f32, 3>::from_size_val(size, 0.0)?;
        let mut rgba_out = Image::<u8, 4>::from_size_val(size, 255)?;
        rgba_out.as_slice_mut().copy_from_slice(rgba_slice);

        Ok(Self {
            linear_src,
            defringed_linear: None,
            geo_linear: None,
            linear_work,
            srgb_work,
            rgb8_work: rgb8,
            rgba_out,
            alpha_src,
            opaque_alpha_src: None,
            combined_alpha_src: None,
            alpha_work: None,
            cutout_state: CutoutTierState::new(),
            polygon_scratch: PolygonMaskScratch::new(),
            texture_scratch: TextureScratch::new(),
            stylize_scratch: StylizeScratch::new(),
            curves_stats,
        })
    }

    /// Resize output working buffers only when the active crop dimensions change.
    fn ensure_output_size(
        &mut self,
        out_size: ImageSize,
        needs_geo_scratch: bool,
        needs_alpha_work: bool,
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
        }

        if needs_alpha_work {
            let alloc_alpha = match self.alpha_work {
                Some(ref buf) => buf.size() != out_size,
                None => true,
            };
            if alloc_alpha {
                self.alpha_work = Some(Image::<f32, 1>::from_size_val(out_size, 0.0)?);
            }
        }

        Ok(())
    }

    /// Execute Cutout Matting & Defringe + Geometric (Crop / Free-Crop Polygon / Rotate / Translate)
    /// + Linear-RGB Tone/Color + Texture + Curves + Stylize/sRGB/Invert pass.
    #[allow(clippy::too_many_arguments)]
    pub fn render_pipeline(
        &mut self,
        edit_params: EditParams,
        curves_params: &CurvesParams,
        texture_params: TextureParams,
        stylize_params: StylizeParams,
        crop_params: &CropParams,
        cutout_params: &CutoutParams,
        res_scale: f32,
    ) -> Result<(), ImageError> {
        let crop = crop_params.clone().sanitized();
        let cutout = cutout_params.clone().sanitized();
        let src_size = self.linear_src.size();
        let rect = crop.resolve_pixel_rect(src_size);
        let out_size = rect.size();

        let has_cutout = self
            .cutout_state
            .evaluate_matte(&cutout, &self.linear_src, res_scale);
        let cutout_view = if has_cutout {
            cutout.view_mode
        } else {
            CUTOUT_VIEW_COMPOSITE
        };

        let use_defringe =
            has_cutout && cutout_view == CUTOUT_VIEW_COMPOSITE && cutout.defringe > 1e-4;
        if use_defringe {
            let alloc_def = match self.defringed_linear {
                Some(ref buf) => buf.size() != src_size,
                None => true,
            };
            if alloc_def {
                self.defringed_linear = Some(Image::<f32, 3>::from_size_val(src_size, 0.0)?);
            }
            if let Some(ref mut def_buf) = self.defringed_linear {
                self.cutout_state.apply_linear_defringe(
                    &self.linear_src,
                    def_buf,
                    cutout.defringe,
                    res_scale,
                );
            }
        }

        if has_cutout {
            let alloc_comb = match self.combined_alpha_src {
                Some(ref buf) => buf.size() != src_size,
                None => true,
            };
            if alloc_comb {
                self.combined_alpha_src = Some(Image::<f32, 1>::from_size_val(src_size, 1.0)?);
            }
            if let Some(ref mut comb) = self.combined_alpha_src {
                if let Some(ref native_a) = self.alpha_src {
                    for ((out_a, &na), &ma) in comb
                        .as_slice_mut()
                        .iter_mut()
                        .zip(native_a.as_slice().iter())
                        .zip(self.cutout_state.active_matte.iter())
                    {
                        *out_a = (na * ma).clamp(0.0, 1.0);
                    }
                } else {
                    comb.as_slice_mut()
                        .copy_from_slice(&self.cutout_state.active_matte);
                }
            }
        }

        let has_spatial_geo = crop.has_crop_box() || crop.has_affine_motion();
        let has_poly = crop.has_polygon_mask();
        let has_custom_src_alpha = self.alpha_src.is_some() || has_cutout;
        let needs_alpha_warp =
            has_spatial_geo && (has_custom_src_alpha || crop.has_affine_motion());
        let needs_alpha_work = needs_alpha_warp || has_poly || has_cutout;

        self.ensure_output_size(out_size, has_spatial_geo, needs_alpha_work)?;

        let active_linear_src = if use_defringe {
            self.defringed_linear.as_ref().unwrap_or(&self.linear_src)
        } else {
            &self.linear_src
        };

        if has_spatial_geo {
            if let Some(ref mut geo_buf) = self.geo_linear {
                apply_geometric_transform(active_linear_src, geo_buf, &crop)?;
                apply_basic_adjustments(geo_buf, &mut self.linear_work, edit_params)?;
            }
            if needs_alpha_warp {
                let src_alpha_ref = if has_cutout {
                    self.combined_alpha_src.as_ref()
                } else {
                    self.alpha_src.as_ref()
                };

                if let Some(a_src) = src_alpha_ref {
                    if let Some(ref mut a_dst) = self.alpha_work {
                        apply_geometric_transform(a_src, a_dst, &crop)?;
                    }
                } else {
                    if self.opaque_alpha_src.is_none() {
                        self.opaque_alpha_src =
                            Some(Image::<f32, 1>::from_size_val(src_size, 1.0)?);
                    }
                    if let (Some(ref a_src), Some(ref mut a_dst)) =
                        (&self.opaque_alpha_src, &mut self.alpha_work)
                    {
                        apply_geometric_transform(a_src, a_dst, &crop)?;
                    }
                }
            }
        } else {
            apply_basic_adjustments(active_linear_src, &mut self.linear_work, edit_params)?;
            if has_cutout {
                if let (Some(ref comb), Some(ref mut a_dst)) =
                    (&self.combined_alpha_src, &mut self.alpha_work)
                {
                    a_dst.as_slice_mut().copy_from_slice(comb.as_slice());
                }
            }
        }

        if has_poly {
            if let Some(ref mut a_dst) = self.alpha_work {
                if !needs_alpha_warp && !has_cutout {
                    if let Some(ref a_src) = self.alpha_src {
                        a_dst.as_slice_mut().copy_from_slice(a_src.as_slice());
                    } else {
                        a_dst.as_slice_mut().fill(1.0);
                    }
                }
                apply_polygon_mask(a_dst, &crop, src_size, rect, &mut self.polygon_scratch);
            }
        }

        apply_texture_pipeline(
            &mut self.linear_work,
            texture_params,
            &mut self.texture_scratch,
            res_scale,
        );

        self.finalize_to_rgba8(
            curves_params,
            stylize_params,
            res_scale,
            edit_params.invert,
            needs_alpha_work,
            cutout_view,
        )
    }

    /// Encode `linear_work` back to gamma-corrected `RGBA8` inside `rgba_out` (with Curves, optional Stylize & Invert).
    fn finalize_to_rgba8(
        &mut self,
        curves_params: &CurvesParams,
        stylize_params: StylizeParams,
        res_scale: f32,
        invert: bool,
        used_transformed_alpha: bool,
        cutout_view: u8,
    ) -> Result<(), ImageError> {
        rgb_from_linear_rgb(&self.linear_work, &mut self.srgb_work)?;

        if let Some(ref mut stats) = self.curves_stats {
            stats.update_from_pre_curve_srgb(&self.srgb_work)?;
        }

        apply_curves_srgb(&mut self.srgb_work, curves_params);

        apply_stylize_pipeline(
            &mut self.srgb_work,
            stylize_params,
            &mut self.stylize_scratch,
            res_scale,
        )?;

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
            match cutout_view {
                CUTOUT_VIEW_RUBY_OVERLAY => {
                    for (rgba_px, &a_f32) in out_pixels.iter_mut().zip(alpha_img.as_slice().iter())
                    {
                        let m = a_f32.clamp(0.0, 1.0);
                        let tint = (1.0 - m) * 0.68;
                        let keep = 1.0 - tint;
                        rgba_px[0] = ((rgba_px[0] as f32) * keep + 255.0 * tint + 0.5) as u8;
                        rgba_px[1] = ((rgba_px[1] as f32) * keep + 26.0 * tint + 0.5) as u8;
                        rgba_px[2] = ((rgba_px[2] as f32) * keep + 88.0 * tint + 0.5) as u8;
                        rgba_px[3] = 255;
                    }
                }
                CUTOUT_VIEW_ALPHA_MATTE => {
                    for (rgba_px, &a_f32) in out_pixels.iter_mut().zip(alpha_img.as_slice().iter())
                    {
                        let g = (a_f32.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                        *rgba_px = [g, g, g, 255];
                    }
                }
                _ => {
                    for (rgba_px, &a_f32) in out_pixels.iter_mut().zip(alpha_img.as_slice().iter())
                    {
                        rgba_px[3] = (a_f32.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                    }
                }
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

    pub fn curves_stats(&self) -> Option<&CurvesPreviewStats> {
        self.curves_stats.as_ref()
    }
}
