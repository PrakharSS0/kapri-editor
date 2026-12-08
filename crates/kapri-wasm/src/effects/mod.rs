//! Modular photographic and geometric effects powered by `kornia-rs`.
//!
//! Each effect domain lives in its own dedicated submodule:
//! - [`tone`]: Linear-RGB Exposure, Brightness, Highlights, Shadows, Whites, and Blacks.
//! - [`color`]: Skin-aware Vibrance, uniform Saturation, and 8-bit sRGB Invert.
//! - [`crop`]: Free & preset Cropping, central Rotation, and X/Y/Z Translation & Zoom.
//! - [`clarity`], [`sharpen`], [`vignette`], [`texture`]: Local midtone Clarity, Unsharp Mask, and Vignette.

pub mod clarity;
pub mod color;
pub mod crop;
pub mod sharpen;
pub mod texture;
pub mod tone;
pub mod vignette;
