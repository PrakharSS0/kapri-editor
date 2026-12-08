//! Modular photographic and geometric effects powered by `kornia-rs`.
//!
//! Each effect domain lives in its own dedicated submodule:
//! - [`tone`]: Linear-RGB Exposure, Brightness, Highlights, and Shadows.
//! - [`color`]: Skin-aware Vibrance, uniform Saturation, and 8-bit sRGB Invert.
//! - [`crop`]: Free & preset Cropping, central Rotation, and planar Translation.

pub mod color;
pub mod crop;
pub mod tone;
