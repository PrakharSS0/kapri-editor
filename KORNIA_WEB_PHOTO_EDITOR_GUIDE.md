# Building a Web-Based Photo Editor with Rust, WebAssembly & `kornia-rs`

`Target: wasm32-unknown-unknown` · `Engine: kornia-rs v0.2` · `Architecture: Web Worker + Stateful WASM Pipeline`

> [!IMPORTANT]
> **Executive Takeaways**
> - **Use `kornia-rs` compiled to WebAssembly (`wasm32-unknown-unknown`)** inside a dedicated **Web Worker**, keeping your source image resident in WASM linear memory.
> - **Fuse your 5 basic adjustments** (`Brightness`, `Exposure`, `Saturation`, `Highlights`, `Shadows`) into a **single per-pixel pass in Linear RGB (`LinearRgbf32`)** rather than chaining 5 separate full-image passes in gamma-encoded `u8` sRGB.
> - **Rust + Kornia shines on Halftone & Dithering**: Error-diffusion dithering (Floyd–Steinberg, Atkinson) has sequential pixel-to-pixel data dependencies that cannot execute in a single WebGL fragment shader and run dramatically faster over contiguous `kornia_image::Image` slices than in JavaScript.

---

## Table of Contents
1. [End-to-End Web Editor Architecture](#1-end-to-end-web-editor-architecture)
2. [Project Setup & WASM `Cargo.toml`](#2-project-setup--wasm-cargotoml)
3. [Feature Implementation Guide](#3-feature-implementation-guide)
   - [3.1 Stateful WASM Engine & Dual-Resolution Buffers](#31-stateful-wasm-engine--dual-resolution-buffers)
   - [3.2 Basic Adjustments: Fused Linear-RGB Kernel](#32-basic-adjustments-fused-linear-rgb-kernel)
   - [3.3 Dithering: Ordered Bayer & Error Diffusion (Floyd–Steinberg / Atkinson)](#33-dithering-ordered-bayer--error-diffusion-floydsteinberg--atkinson)
   - [3.4 Halftone: Rotated Monochrome & Anti-Moiré CMYK Dot Screens](#34-halftone-rotated-monochrome--anti-moiré-cmyk-dot-screens)
4. [Frontend Integration (Web Worker + Canvas)](#4-frontend-integration-web-worker--canvas)
5. [What Else Can You Build with `kornia-rs`?](#5-what-else-can-you-build-with-kornia-rs)
6. [Architectural Tips & Traps to Avoid](#6-architectural-tips--traps-to-avoid)

---

## 1. End-to-End Web Editor Architecture

A responsive photo editor separates **file decoding** (handled natively by the browser), **heavy pixel math** (handled by `kornia-rs` in a Web Worker), and **UI rendering** (handled on the main thread at 60 FPS).

```mermaid
flowchart LR
    UI["Main Thread UI (Sliders & Canvas)"]
    Decode["Browser createImageBitmap + OffscreenCanvas"]
    Worker["Web Worker (WASM PhotoEditorEngine)"]
    FullBuf["Full-Res LinearRgbf32 Cache (e.g. 6000x4000)"]
    PrevBuf["Preview LinearRgbf32 Cache (e.g. 1280x853)"]
    Pipeline["Fused Tone Pass -> Optional Dither / Halftone -> Rgba8"]

    UI -->|"1. User drops JPEG/PNG/WebP"| Decode
    Decode -->|"2. Transfer RGBA Uint8Array once"| Worker
    Worker -->|"kornia resize + linear_rgb_from_rgb"| FullBuf
    Worker -->|"kornia resize_fast_u8"| PrevBuf
    UI -->|"3. Slider drag (coalesced via rAF)"| Worker
    PrevBuf --> Pipeline
    FullBuf -.->|"4. Pointer release or Export"| Pipeline
    Pipeline -->|"Zero-copy WASM memory slice -> ImageData"| UI
```

### Capability Matrix: Built-In vs. Custom on Top of `kornia-rs`

| Editor Feature | `kornia-rs` Support | Implementation Strategy |
| :--- | :--- | :--- |
| **Image Containers** | Built-in (`kornia-image`) | `Image<u8, 4>`, `Image<u8, 3>`, `Image<f32, 3>`, `Image<f32, 1>` |
| **Color Conversions** | Built-in (`kornia_imgproc::color`) | `rgb_from_rgba`, `rgba_from_rgb`, `linear_rgb_from_rgb`, `rgb_from_linear_rgb`, `gray_from_rgb`, `lab_from_rgb`, `hsv_from_rgb` |
| **Preview Downscaling** | Built-in (`kornia_imgproc::resize`) | `resize_fast_u8` (`Bilinear`, `Bicubic`, `Lanczos`, `Nearest`) |
| **Brightness** | Built-in (`kornia_imgproc::enhance`) | `enhance::adjust_brightness` (or fused into the main tone loop) |
| **Exposure** | Custom (~10 LoC on `Image<f32, 3>`) | Multiply linear RGB channels by $2^{\text{EV}}$ with highlight roll-off |
| **Saturation** | Custom (~10 LoC on `Image<f32, 3>`) | Interpolate linear RGB channels against Rec. 709 luminance $Y$ |
| **Highlights & Shadows** | Custom (~20 LoC on `Image<f32, 3>`) | Smooth luminance-masked lift/gain curves preserving chromatic ratios |
| **Dithering** | Custom (~45 LoC on `Image<f32, 1/3>`) | Bayer matrix (ordered) or Floyd–Steinberg / Atkinson error diffusion |
| **Halftone** | Custom (~55 LoC on `Image<f32, 1/3>`) | Rotated 2D dot-screen grid (`Gray` ink or 4-angle `CMYK` rosette) |

---

## 2. Project Setup & WASM `Cargo.toml`

Create a dedicated Rust crate (e.g., `editor-wasm/`) compiled with `wasm-pack build --target web --release`.

```toml
[package]
name = "editor-wasm"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib", "rlib"]

[dependencies]
# Core pure-Rust Kornia crates (leave `cuda` and `opencv_bench` features disabled)
kornia-tensor = "0.2"
kornia-image = "0.2"
kornia-imgproc = "0.2"

# Browser / WebAssembly bindings
wasm-bindgen = "0.2"
js-sys = "0.3"

[profile.release]
opt-level = 3
lto = true
codegen-units = 1
```

> [!TIP]
> Enable **WebAssembly 128-bit SIMD** by placing `.cargo/config.toml` in your project root. All major browsers (Chrome, Firefox, Safari, Edge) support WASM SIMD128 natively, accelerating float math in tight pixel loops by 2–4×:
> ```toml
> [target.wasm32-unknown-unknown]
> rustflags = ["-C", "target-feature=+simd128"]
> ```

---

## 3. Feature Implementation Guide

Following `kornia-rs` engineering standards, the code below avoids `.unwrap()` / `panic!()` in library/binding paths, validates buffer dimensions up front, and pre-allocates scratch buffers so **zero heap allocations occur while dragging sliders**.

### 3.1 Stateful WASM Engine & Dual-Resolution Buffers

When an image is loaded, we store **two** pre-decoded linear-light (`LinearRgbf32`) caches inside WASM memory:
1. `full_linear`: Full resolution for crisp export and final zoom inspection.
2. `preview_linear`: Downscaled (e.g., max `1280px` edge) via `kornia_imgproc::resize::resize_fast_u8` for instant `<4 ms` slider updates.

```rust
use kornia_image::{Image, ImageError, ImageSize};
use kornia_imgproc::{
    color::{linear_rgb_from_rgb, rgb_from_linear_rgb, rgb_from_rgba, rgba_from_rgb},
    interpolation::InterpolationMode,
    resize::resize_fast_u8,
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
#[derive(Clone, Copy, Debug)]
pub struct EditParams {
    /// Additive brightness offset in [-0.5, 0.5]
    pub brightness: f32,
    /// Photographic stops (EV) in [-3.0, 3.0]
    pub exposure_ev: f32,
    /// Saturation multiplier in [0.0, 2.0] (1.0 = neutral, 0.0 = grayscale)
    pub saturation: f32,
    /// Shadow lift/crush in [-1.0, 1.0]
    pub shadows: f32,
    /// Highlight recovery/boost in [-1.0, 1.0]
    pub highlights: f32,
}

struct ResolutionBuffers {
    linear_src: Image<f32, 3>,
    linear_work: Image<f32, 3>,
    srgb_work: Image<f32, 3>,
    rgb8_work: Image<u8, 3>,
    rgba_out: Image<u8, 4>,
}

impl ResolutionBuffers {
    fn from_rgba8(rgba: &Image<u8, 4>) -> Result<Self, ImageError> {
        let size = rgba.size();
        let mut rgb8 = Image::<u8, 3>::from_size_val(size, 0)?;
        rgb_from_rgba(rgba, &mut rgb8, None)?;

        // Normalize sRGB u8 [0..255] -> sRGB f32 [0.0..1.0]
        let inv_255 = 1.0_f32 / 255.0;
        let srgb_vec: Vec<f32> = rgb8.as_slice().iter().map(|&v| v as f32 * inv_255).collect();
        let srgb_f32 = Image::<f32, 3>::new(size, srgb_vec)?;

        // Convert gamma-encoded sRGB -> physically linear RGB via Kornia
        let mut linear_src = Image::<f32, 3>::from_size_val(size, 0.0)?;
        linear_rgb_from_rgb(&srgb_f32, &mut linear_src)?;

        Ok(Self {
            linear_src,
            linear_work: Image::<f32, 3>::from_size_val(size, 0.0)?,
            srgb_work: Image::<f32, 3>::from_size_val(size, 0.0)?,
            rgb8_work: rgb8,
            rgba_out: Image::<u8, 4>::from_size_val(size, 255)?,
        })
    }
}

#[wasm_bindgen]
pub struct PhotoEditorEngine {
    full: ResolutionBuffers,
    preview: ResolutionBuffers,
}

#[wasm_bindgen]
impl PhotoEditorEngine {
    /// Initialize the engine once when the user opens an image.
    #[wasm_bindgen(constructor)]
    pub fn new(
        rgba_bytes: &[u8],
        width: usize,
        height: usize,
        max_preview_dim: usize,
    ) -> Result<PhotoEditorEngine, JsError> {
        let full_size = ImageSize { width, height };
        let full_rgba = Image::<u8, 4>::new(full_size, rgba_bytes.to_vec())?;

        // Compute aspect-preserving preview dimensions
        let scale = (max_preview_dim as f32 / width.max(height) as f32).min(1.0);
        let prev_size = ImageSize {
            width: ((width as f32 * scale).round() as usize).max(1),
            height: ((height as f32 * scale).round() as usize).max(1),
        };

        let mut prev_rgba = Image::<u8, 4>::from_size_val(prev_size, 0)?;
        resize_fast_u8(&full_rgba, &mut prev_rgba, InterpolationMode::Bilinear)?;

        Ok(Self {
            full: ResolutionBuffers::from_rgba8(&full_rgba)?,
            preview: ResolutionBuffers::from_rgba8(&prev_rgba)?,
        })
    }

    pub fn preview_width(&self) -> usize {
        self.preview.rgba_out.width()
    }

    pub fn preview_height(&self) -> usize {
        self.preview.rgba_out.height()
    }
}
```

---

### 3.2 Basic Adjustments: Fused Linear-RGB Kernel

#### Why Linear RGB Matters
If you multiply gamma-encoded `u8` sRGB values directly, hues twist toward yellow/cyan and highlights clip harshly. Operating on Kornia's `LinearRgbf32` buffer applies physically accurate exposure stops:

- **Exposure**: $\mathbf{c}_1 = \mathbf{c}_0 \cdot 2^{\text{EV}}$
- **Shadows & Highlights**: Compute linear Rec. 709 luminance $Y = 0.2126 R + 0.7152 G + 0.0722 B$. Use smooth complement masks $w_{\text{shadow}} = (1 - Y)^2$ and $w_{\text{highlight}} = Y^2$, scaling RGB proportionally by $Y' / Y$ so hue and chroma ratios stay intact.
- **Brightness**: Smooth midtone/global offset prior to gamma encoding.
- **Saturation**: Linearly interpolate each channel against updated luminance $Y'$: $\mathbf{c}_{\text{out}} = Y' + s \cdot (\mathbf{c} - Y')$.

```rust
/// Rec. 709 linear luminance weights
const LUMA_R: f32 = 0.2126;
const LUMA_G: f32 = 0.7152;
const LUMA_B: f32 = 0.0722;
const EPSILON: f32 = 1e-6;

/// Single-pass fused tone & color adjustment over pre-allocated linear RGB buffers.
pub fn apply_basic_adjustments(
    src_linear: &Image<f32, 3>,
    dst_linear: &mut Image<f32, 3>,
    params: EditParams,
) -> Result<(), ImageError> {
    if src_linear.size() != dst_linear.size() {
        return Err(ImageError::InvalidImageSize(
            src_linear.cols(),
            src_linear.rows(),
            dst_linear.cols(),
            dst_linear.rows(),
        ));
    }

    let exposure_gain = 2.0_f32.powf(params.exposure_ev);

    for (src_px, dst_px) in src_linear
        .as_slice()
        .chunks_exact(3)
        .zip(dst_linear.as_slice_mut().chunks_exact_mut(3))
    {
        // 1. Exposure (in linear light)
        let mut r = src_px[0] * exposure_gain;
        let mut g = src_px[1] * exposure_gain;
        let mut b = src_px[2] * exposure_gain;

        // 2. Shadows & Highlights (luminance-masked tonal gain preserving hue)
        let luma = (LUMA_R * r + LUMA_G * g + LUMA_B * b).clamp(0.0, 1.0);
        let shadow_mask = (1.0 - luma) * (1.0 - luma);
        let highlight_mask = luma * luma;

        // Shadow lift scales darks; highlight recovery compresses/boosts brights
        let delta = params.shadows * 0.35 * shadow_mask * (1.0 - luma)
            + params.highlights * 0.35 * highlight_mask * luma;
        let target_luma = (luma + delta).clamp(0.0, 1.0);

        if luma > EPSILON {
            let tone_ratio = target_luma / luma;
            r *= tone_ratio;
            g *= tone_ratio;
            b *= tone_ratio;
        } else if delta > 0.0 {
            r += delta;
            g += delta;
            b += delta;
        }

        // 3. Brightness (global offset)
        r += params.brightness;
        g += params.brightness;
        b += params.brightness;

        // 4. Saturation (lerp from updated Rec. 709 luminance)
        let luma_after = LUMA_R * r + LUMA_G * g + LUMA_B * b;
        r = (luma_after + params.saturation * (r - luma_after)).clamp(0.0, 1.0);
        g = (luma_after + params.saturation * (g - luma_after)).clamp(0.0, 1.0);
        b = (luma_after + params.saturation * (b - luma_after)).clamp(0.0, 1.0);

        dst_px[0] = r;
        dst_px[1] = g;
        dst_px[2] = b;
    }

    Ok(())
}
```

To turn `dst_linear` back into displayable Canvas `RGBA8` bytes using Kornia:

```rust
fn finalize_to_rgba8(bufs: &mut ResolutionBuffers) -> Result<(), ImageError> {
    // Linear RGB -> gamma-encoded sRGB f32 [0.0..1.0]
    rgb_from_linear_rgb(&bufs.linear_work, &mut bufs.srgb_work)?;

    // Quantize sRGB f32 -> u8 [0..255]
    for (&val_f32, out_u8) in bufs
        .srgb_work
        .as_slice()
        .iter()
        .zip(bufs.rgb8_work.as_slice_mut().iter_mut())
    {
        *out_u8 = (val_f32.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    }

    // Pack RGB8 -> RGBA8 (appends opaque 255 alpha)
    rgba_from_rgb(&bufs.rgb8_work, &mut bufs.rgba_out)?;
    Ok(())
}
```

> [!NOTE]
> If you only need simple sRGB brightness adjustment on an isolated pass, Kornia also includes `kornia_imgproc::enhance::adjust_brightness(&src, &mut dst, factor, true)` out of the box.

---

### 3.3 Dithering: Ordered Bayer & Error Diffusion (Floyd–Steinberg / Atkinson)

Dithering quantizes continuous tones into a small palette (1-bit black/white, retro Macintosh 1-bit Atkinson, or $N$-level posterized RGB) while preserving perceived shading through spatial dot density.

#### Option A: Ordered Bayer 4×4 Dithering (Parallel-Friendly, Retro Game Aesthetic)
Adds a periodic threshold matrix offset before quantizing to `levels` per channel:

```rust
const BAYER_4X4: [[f32; 4]; 4] = [
    [ 0.0 / 16.0 - 0.5,  8.0 / 16.0 - 0.5,  2.0 / 16.0 - 0.5, 10.0 / 16.0 - 0.5],
    [12.0 / 16.0 - 0.5,  4.0 / 16.0 - 0.5, 14.0 / 16.0 - 0.5,  6.0 / 16.0 - 0.5],
    [ 3.0 / 16.0 - 0.5, 11.0 / 16.0 - 0.5,  1.0 / 16.0 - 0.5,  9.0 / 16.0 - 0.5],
    [15.0 / 16.0 - 0.5,  7.0 / 16.0 - 0.5, 13.0 / 16.0 - 0.5,  5.0 / 16.0 - 0.5],
];

/// In-place ordered Bayer dithering on sRGB f32 [0.0..1.0].
/// `levels = 2` yields classic 1-bit per channel; `levels = 4..8` yields retro CRT palettes.
pub fn dither_bayer_in_place<const C: usize>(
    img: &mut Image<f32, C>,
    levels: u8,
    spread: f32,
) {
    let width = img.width();
    let max_step = (levels.max(2) - 1) as f32;
    let inv_step = 1.0 / max_step;
    let data = img.as_slice_mut();

    for (y, row) in data.chunks_exact_mut(width * C).enumerate() {
        let bayer_row = &BAYER_4X4[y & 3];
        for (x, px) in row.chunks_exact_mut(C).enumerate() {
            let offset = bayer_row[x & 3] * spread * inv_step;
            for ch in px.iter_mut() {
                let shifted = (*ch + offset).clamp(0.0, 1.0);
                *ch = (shifted * max_step).round() * inv_step;
            }
        }
    }
}
```

#### Option B: Error-Diffusion Dithering (Floyd–Steinberg & Atkinson)
First convert `srgb_work` to grayscale with `kornia_imgproc::color::gray_from_rgb` (or apply per RGB channel), then diffuse quantization error forward:
- **Floyd–Steinberg** distributes $100\%$ of the error ($\frac{7}{16}, \frac{3}{16}, \frac{5}{16}, \frac{1}{16}$) for smooth photographic gradients.
- **Atkinson** distributes $\frac{6}{8} = 75\%$ of the error ($\frac{1}{8}$ to 6 neighbors), producing crisp midtone contrast without muddy shadows (famous from classic HyperCard / Macintosh).

```rust
#[derive(Clone, Copy)]
pub enum DiffusionKernel {
    FloydSteinberg,
    Atkinson,
}

/// 1-bit monochrome error-diffusion dithering over a single-channel f32 [0.0..1.0] Kornia Image.
pub fn dither_error_diffusion_gray(
    gray: &mut Image<f32, 1>,
    kernel: DiffusionKernel,
) {
    let w = gray.width();
    let h = gray.height();
    let buf = gray.as_slice_mut();

    for y in 0..h {
        for x in 0..w {
            let idx = y * w + x;
            let old_val = buf[idx];
            let new_val = if old_val >= 0.5 { 1.0 } else { 0.0 };
            buf[idx] = new_val;
            let err = old_val - new_val;

            match kernel {
                DiffusionKernel::FloydSteinberg => {
                    if x + 1 < w {
                        buf[idx + 1] += err * (7.0 / 16.0);
                    }
                    if y + 1 < h {
                        if x > 0 {
                            buf[idx + w - 1] += err * (3.0 / 16.0);
                        }
                        buf[idx + w] += err * (5.0 / 16.0);
                        if x + 1 < w {
                            buf[idx + w + 1] += err * (1.0 / 16.0);
                        }
                    }
                }
                DiffusionKernel::Atkinson => {
                    let e8 = err * 0.125; // 1/8
                    if x + 1 < w {
                        buf[idx + 1] += e8;
                    }
                    if x + 2 < w {
                        buf[idx + 2] += e8;
                    }
                    if y + 1 < h {
                        if x > 0 {
                            buf[idx + w - 1] += e8;
                        }
                        buf[idx + w] += e8;
                        if x + 1 < w {
                            buf[idx + w + 1] += e8;
                        }
                    }
                    if y + 2 < h {
                        buf[idx + 2 * w] += e8;
                    }
                }
            }
        }
    }
}
```

---

### 3.4 Halftone: Rotated Monochrome & Anti-Moiré CMYK Dot Screens

Print halftone simulates continuous tone using circular ink dots placed on a rotated grid of pitch `cell_size` at angle $\theta$:
1. Rotate pixel coordinate $(x, y)$ into screen space $(u, v)$ by $\theta$.
2. Find the nearest cell center $(u_c, v_c) = (\lfloor u / S + 0.5 \rfloor \cdot S, \lfloor v / S + 0.5 \rfloor \cdot S)$.
3. Sample the image darkness $d = 1 - I \in [0, 1]$ and compare Euclidean distance $r = \sqrt{(u - u_c)^2 + (v - v_c)^2}$ against dot radius $R_{\text{dot}} = S \cdot \sqrt{d / \pi}$ (using a 1-pixel anti-aliased edge for clean browser rendering).

```rust
use kornia_imgproc::color::gray_from_rgb;

/// Monochrome rotated newspaper halftone screen.
/// `cell_size_px`: dot spacing in pixels (e.g., 6.0..16.0)
/// `angle_deg`: classic print screen angle is 45.0 degrees
pub fn halftone_monochrome(
    src_srgb: &Image<f32, 3>,
    gray_scratch: &mut Image<f32, 1>,
    dst_srgb: &mut Image<f32, 3>,
    cell_size_px: f32,
    angle_deg: f32,
) -> Result<(), ImageError> {
    gray_from_rgb(src_srgb, gray_scratch)?;

    let w = gray_scratch.width();
    let h = gray_scratch.height();
    let cell = cell_size_px.max(2.0);
    let rad = angle_deg.to_radians();
    let (sin_a, cos_a) = rad.sin_cos();
    // Max radius sqrt(2)/2 * cell ensures full black coverage at darkness = 1.0
    let max_radius = cell * std::f32::consts::FRAC_1_SQRT_2;

    let gray_slice = gray_scratch.as_slice();
    let dst_slice = dst_srgb.as_slice_mut();

    for y in 0..h {
        let yf = y as f32;
        for x in 0..w {
            let xf = x as f32;

            // Rotate pixel (x, y) into halftone screen grid (u, v)
            let u = xf * cos_a - yf * sin_a;
            let v = xf * sin_a + yf * cos_a;

            // Nearest cell center in rotated grid, then rotate back to image space
            let uc = (u / cell).round() * cell;
            let vc = (v / cell).round() * cell;
            let cx = (uc * cos_a + vc * sin_a).round().clamp(0.0, (w - 1) as f32) as usize;
            let cy = (-uc * sin_a + vc * cos_a).round().clamp(0.0, (h - 1) as f32) as usize;

            let darkness = (1.0 - gray_slice[cy * w + cx]).clamp(0.0, 1.0);
            let dot_radius = darkness.sqrt() * max_radius;
            let dist = ((u - uc).hypot(v - vc));

            // 1px smoothstep anti-aliasing so dots look crisp on screen
            let ink = (dot_radius + 0.5 - dist).clamp(0.0, 1.0);
            let paper = 1.0 - ink;

            let out_idx = (y * w + x) * 3;
            dst_slice[out_idx] = paper;
            dst_slice[out_idx + 1] = paper;
            dst_slice[out_idx + 2] = paper;
        }
    }

    Ok(())
}
```

> [!TIP]
> **Upgrading to Color Comic-Book CMYK Halftone**: Run the exact cell test above 4 times per pixel on subtractive `C, M, Y, K` channels derived from `srgb_work`, using traditional offset lithography screen angles (`Cyan = 15°`, `Magenta = 75°`, `Yellow = 0°`, `Key/Black = 45°`). Those specific angle separations form classic comic-book rosette patterns without moiré interference.

---

## 4. Frontend Integration (Web Worker + Canvas)

### Zero-Copy Output Pointer from WASM
Instead of allocating and cloning a `Vec<u8>` across the JS boundary on every frame, expose a pointer + length to `rgba_out` so the Worker can construct a `Uint8ClampedArray` view directly over WASM linear memory:

```rust
#[wasm_bindgen]
impl PhotoEditorEngine {
    pub fn render_preview(&mut self, params: EditParams) -> Result<(), JsError> {
        apply_basic_adjustments(&self.preview.linear_src, &mut self.preview.linear_work, params)?;
        finalize_to_rgba8(&mut self.preview)?;
        Ok(())
    }

    pub fn preview_rgba_ptr(&self) -> *const u8 {
        self.preview.rgba_out.as_slice().as_ptr()
    }

    pub fn preview_rgba_len(&self) -> usize {
        self.preview.rgba_out.as_slice().len()
    }
}
```

### Worker + `requestAnimationFrame` Slider Coalescing (`worker.ts` & `app.ts`)

```typescript
// editor.worker.ts
import init, { PhotoEditorEngine, EditParams } from "./pkg/editor_wasm.js";

let wasmMemory: WebAssembly.Memory;
let engine: PhotoEditorEngine | null = null;

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;

  if (msg.type === "INIT_IMAGE") {
    const wasm = await init();
    wasmMemory = wasm.memory;
    engine = new PhotoEditorEngine(msg.rgbaBytes, msg.width, msg.height, 1280);
    self.postMessage({
      type: "READY",
      previewWidth: engine.preview_width(),
      previewHeight: engine.preview_height(),
    });
  }

  if (msg.type === "RENDER_PREVIEW" && engine) {
    const p = new EditParams();
    p.brightness = msg.params.brightness;
    p.exposure_ev = msg.params.exposureEv;
    p.saturation = msg.params.saturation;
    p.shadows = msg.params.shadows;
    p.highlights = msg.params.highlights;

    engine.render_preview(p);

    // View directly into WASM linear memory, copy once into transferable ImageBitmap/ImageData
    const ptr = engine.preview_rgba_ptr();
    const len = engine.preview_rgba_len();
    const view = new Uint8ClampedArray(wasmMemory.buffer, ptr, len);
    const frameCopy = new Uint8ClampedArray(view); // safe across future WASM heap growths
    p.free();

    self.postMessage(
      {
        type: "FRAME",
        buffer: frameCopy.buffer,
        width: engine.preview_width(),
        height: engine.preview_height(),
      },
      [frameCopy.buffer] // zero-copy ArrayBuffer transfer back to Main Thread
    );
  }
};
```

On the **Main Thread**, gate slider `input` events with `isWorkerBusy` + `pendingParams`: while the Worker renders frame $N$, slider events simply overwrite `pendingParams`; as soon as `FRAME` arrives and paints via `ctx.putImageData(...)`, dispatch the latest `pendingParams` if non-null. This guarantees **zero input lag** even on low-end laptops.

---

## 5. What Else Can You Build with `kornia-rs`?

Because `kornia-imgproc` ships computer-vision and photographic primitives in pure Rust, you can expand your editor with high-value features without adding external dependencies:

| Editor Feature Idea | `kornia-imgproc` Module & Function | How to Use It in Your Photo Editor |
| :--- | :--- | :--- |
| **Live RGB / Luminance Histogram Widget** | `histogram::compute_histogram` | Pass a `Gray8` or split `R, G, B` `Image<u8, 1>` channels with `num_bins = 256` to render a live Lightroom-style histogram in the sidebar. |
| **"Auto Local Contrast / HDR Pop" Button** | `clahe::clahe(&src, &mut dst, clip_limit, (8, 8))` | Convert RGB → `Labf32` (`lab_from_rgb`), quantize `L` to `u8`, run OpenCV-exact CLAHE, and convert back via `rgb_from_lab` for dramatic local detail recovery. |
| **21 One-Click Stylized Gradient Maps** | `color::apply_colormap` + `ColormapType` | Includes 21 LUT colormaps (`Magma`, `Inferno`, `Plasma`, `Viridis`, `Turbo`, `Twilight`, `Cividis`, `Cool`, `Hot`, etc.) — blend with original RGB via opacity slider for duotone/thermal looks. |
| **Vintage Sepia Filter** | `color::sepia_from_rgb_u8` / `sepia_from_rgb_f32` | Hardware-fast affine color-matrix sepia tone ready out of the box. |
| **Comic-Book / Posterize Pre-Smoothing** | `filter::bilateral_filter` | Edge-preserving smoothing flattens noisy textures while keeping crisp edges. Running `bilateral_filter` **right before Halftone or Dither** eliminates ugly speckle noise! |
| **Ink Outline + Halftone ("Pop Art" Mode)** | `canny::canny` or `filter::laplacian_u8` | Detect crisp dark ink edges and multiply them on top of your CMYK/monochrome halftone dots for an authentic graphic-novel effect. |
| **Clarity & Unsharp Mask (Sharpening)** | `filter::gaussian_blur_u8` / `box_blur` + `enhance::add_weighted` | Blur a copy of the image and call `add_weighted(&orig, 1.5, &blurred, -0.5, 0.0, &mut sharp)` for classic unsharp-mask sharpening. |
| **Crop, Flip, Rotate & Keystone Perspective** | `crop`, `flip`, `warp::warp_affine`, `warp::warp_perspective` | Full geometric toolset: straighten tilted horizons (`warp_affine`) or fix architectural perspective distortion (`warp_perspective`). |
| **Camera Lens Distortion Correction** | `calibration` module | Undistort wide-angle / GoPro barrel distortion using radial/tangential lens parameters. |
| **RAW Bayer Sensor Demosaicing** | `color` (`Bayer8`, `BayerPattern`) | Decode raw mosaic sensor grids directly into RGB images. |

---

## 6. Architectural Tips & Traps to Avoid

### Trap 1: Doing Exposure & Highlights Math in `u8` sRGB
- **What goes wrong**: Multiplying sRGB `[0..255]` bytes directly ignores the $\gamma \approx 2.2$ transfer curve, causing skin tones to shift yellow/orange and highlights to clip abruptly.
- **The fix**: Convert once on load via `kornia_imgproc::color::linear_rgb_from_rgb`, run tonal math in `f32` linear space, and convert back with `rgb_from_linear_rgb`.

### Trap 2: Multi-Pass Pipeline Churn & Per-Frame Allocation
- **What goes wrong**: Calling `Image::from_size_val(...)` inside `render_preview` or running 5 separate loops (`brightness` → `exposure` → `saturation` → `highlights` → `shadows`) reads and writes megabytes of memory 5× per frame and fragments the WASM allocator.
- **The fix**: Pre-allocate `ResolutionBuffers` inside `PhotoEditorEngine` when the photo loads (following Kornia's `(&src, &mut dst)` into-style convention) and fuse per-pixel tonal adjustments into a single pass.

### Trap 3: Pulling Native C / OS Features into `wasm32`
- **What goes wrong**: Enabling `kornia-io` features like `turbojpeg` (requires C/NASM), `v4l` (Linux kernel video), `gstreamer`, or `kornia-imgproc/cuda` will fail compilation on `wasm32-unknown-unknown`.
- **The fix**: Depend directly on `kornia-tensor`, `kornia-image`, and `kornia-imgproc` with default features. Let the browser's `createImageBitmap(file, { imageOrientation: "from-image" })` handle JPEG/PNG/WebP/AVIF decoding and EXIF rotation automatically for free.

### Trap 4: Assuming `rayon` Automatically Spawns Threads in WASM
- **What goes wrong**: `kornia-imgproc` uses `rayon` internally. On `wasm32-unknown-unknown`, `rayon` compiles cleanly **but silently falls back to single-threaded execution** because WASM threads require browser `SharedArrayBuffer` isolation.
- **The fix**: Single-threaded WASM + `-C target-feature=+simd128` in a single Web Worker is already plenty fast (`~2–6 ms` on a `1280px` preview). When you want multi-core speedup for 24 MP full-resolution exports, add `wasm-bindgen-rayon` and configure your web server with:
  ```http
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  ```

### Trap 5: Halftone & Dither Scale Mismatch Between Preview and Export
- **What goes wrong**: Both dithering (1 pixel = 1 dot) and halftoning (`cell_size_px = 8.0`) depend on **pixel resolution**. An `8px` halftone dot on a `1280px` preview looks bold and graphic, but when exported on the `6000px` original at `8px`, the dots shrink by $4.7\times$ and disappear!
- **The fix**:
  - For **Halftone**, store dot pitch as a **fraction of image width** (e.g., `dots_per_row = 160`, computing `cell_size_px = current_width as f32 / dots_per_row`) so preview and full-res export match visually.
  - For **1-px Error-Diffusion Dithering**, either provide a **pixelation / downsample factor** (`dither_scale`) scaled proportionally between preview and full-res, or render a **1:1 zoom loupe** cropped via `kornia_imgproc::crop` from the full-resolution buffer.

### Trap 6: Holding Stale `Uint8ClampedArray` Views Across WASM Allocations
- **What goes wrong**: Any growth of WASM linear memory (`memory.grow`) detaches existing `wasmMemory.buffer` `ArrayBuffer` views in JavaScript, throwing `TypeError: Cannot perform %TypedArray%.prototype.set on a detached ArrayBuffer`.
- **The fix**: Always construct `new Uint8ClampedArray(wasmMemory.buffer, ptr, len)` **immediately after** `engine.render_preview(...)` returns, before copying or calling `putImageData`.
