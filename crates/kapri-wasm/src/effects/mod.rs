//! Modular photographic and geometric effects powered by `kornia-rs`.
//!
//! Each effect domain lives in its own dedicated submodule:
//! - [`tone`]: Linear-RGB Exposure, Brightness, Highlights, Shadows, Whites, and Blacks.
//! - [`curves`]: Perceptual sRGB Master & per-channel (`R`, `G`, `B`) monotone cubic spline curves, LUTs & `kornia-imgproc` histograms.
//! - [`color`]: Skin-aware Vibrance, uniform Saturation, and 8-bit sRGB Invert.
//! - [`crop`]: Free & preset Cropping, central Rotation, and X/Y/Z Translation & Zoom.
//! - [`clarity`], [`sharpen`], [`vignette`], [`texture`]: Local midtone Clarity, Unsharp Mask, and Vignette.
//! - [`dither`], [`halftone`], [`palette`], [`pixelate`], [`stylize`]: sRGB Dithering, Color Selection, Pixelation & Print Halftone.
//! - [`cutout`]: Hybrid AI + Perceptual CIELAB Color/Edge Background Removal, Guided Matting, Brush & Linear-RGB Defringing.
//! - [`blend`]: Multi-layer Porter-Duff Alpha Compositing, Premultiplied Resampling, and 28 Clip Studio Blending Modes.

pub mod blend;
pub mod clarity;
pub mod color;
pub mod crop;
pub mod curves;
pub mod cutout;
pub mod dither;
pub mod halftone;
pub mod palette;
pub mod pixelate;
pub mod sharpen;
pub mod stylize;
pub mod texture;
pub mod tone;
pub mod vignette;
