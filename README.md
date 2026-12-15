# Kapri Editor

A fast, 100% client-side multi-layer web photo editor powered by **Rust**, **WebAssembly (`simd128`)**, and **[`kornia-rs`](https://github.com/kornia/kornia-rs)**, paired with a **React + TypeScript + Tailwind CSS** darkroom UI.

---

## Features

### 1. Browser-Native Image & Multi-Layer Workflow
- **Zero-Upload Local Decoding**: Drag & drop or open **JPEG, PNG, WebP, AVIF, BMP, or GIF** images with automatic EXIF orientation handling — processed entirely inside browser memory.
- **Multi-Layer Canvas Overlays**: Stack unlimited overlay images on top of a base document via the **Add Image** button at the top of the left **Layers** sidebar (the single place for adding overlays, keeping the top toolbar uncluttered) or by dropping files directly onto the canvas.
- **Interactive On-Canvas Transforms**: Click to select layers, drag to translate freely, drag **4-corner handles** for proportional resizing, toggle layer visibility, reorder Z-depth (`Move Up` / `Move Down`), or reset layer placement in one click.
- **Hold-Shift Magnetic Alignment**: Layers move freely by default. Hold **`Shift`** while dragging to enable **magnetic margin & center-line snap guides** — the base image snaps relative to the canvas, and overlays snap relative to the base image. Pressing or releasing `Shift` mid-drag takes effect immediately (it is a temporary modifier, not a toggle), and the state resets automatically if the window loses focus or the tab is hidden.
- **Contextual Shift Hint**: While you drag a layer, a compact hint in the bottom-left of the viewport reads **"Press Shift for Margins and Alignment"**, switching to **"Margins and Alignment Enabled"** while `Shift` is held. It never intercepts pointer events and disappears when the drag ends.
- **Keyboard Delete for Overlays**: Press **`Backspace`** to delete the selected overlay layer, whether it was selected on the canvas or in the Layers sidebar. The base image is never deleted by the shortcut, and `Backspace` is ignored while typing in inputs, text areas, or editable fields, while an image is loading or exporting, or while the export dialog is open.
- **Per-Layer Non-Destructive Pipeline**: Every layer maintains its own independent Crop, Pen Mask, Tone, Color, Texture, Stylize, Opacity, and Blending Mode state.

### 2. Layer Blending & Alpha Compositing (`Layers` Tab)
- **Universal Alpha Blending (`Opacity`)**: Smooth `0%`–`100%` opacity control across both base and overlay layers.
- **28 Clip Studio Paint Layer Blending Modes**: Categorized dropdown on the left **Layers** sidebar featuring **live canvas hover preview**, `<` / `>` quick-step arrows, keyboard arrow navigation, mode descriptions, and one-click reset to `Normal`:
  - **Standard**: `Normal`
  - **Darken & Shadow**: `Darken`, `Multiply`, `Color Burn`, `Linear Burn`, `Subtract`
  - **Lighten & Glow**: `Lighten`, `Screen`, `Color Dodge`, `Glow Dodge`, `Add`, `Add (Glow)` *(includes Clip Studio's translucent luminescence boost for `Glow Dodge` and `Add (Glow)`)*
  - **Contrast & Lighting**: `Overlay`, `Soft Light`, `Hard Light`, `Vivid Light`, `Linear Light`, `Pin Light`, `Hard Mix`
  - **Comparative**: `Difference`, `Exclusion`, `Darker Color`, `Lighter Color`, `Divide`
  - **Color Component**: `Hue`, `Saturation`, `Color`, `Brightness`
- **Halo-Free Premultiplied WASM Resampling**: Separable area/bilinear premultiplied-alpha resampling inside Rust WebAssembly eliminates dark fringes around transparent PNG cutouts, rotated bounds, and freeform polygon masks.

### 3. Adjustments — Light & Tone, Color & Chroma, and Texture (`Adjustments` Tab)
- **Light & Tone (Physically Linear RGB)**:
  - **Exposure** (`-3.00` to `+3.00 EV`) — Photographic stops (`2^EV`) evaluated in linear light.
  - **Brightness** (`-100` to `+100`) — Midtone-weighted brightness shift protecting black and white endpoints.
  - **Highlights** (`-100` to `+100`) — Perceptual highlight boost and monotonic headroom recovery.
  - **Shadows** (`-100` to `+100`) — Perceptual shadow lift and contrast deepening while preserving chromatic hue ratios.
  - **Whites** (`-100` to `+100`) — Upper tonal white-point endpoint control.
  - **Blacks** (`-100` to `+100`) — Lower tonal black-point floor control.
- **Color & Chroma**:
  - **Vibrance** (`-100` to `+100`) — Selective chroma boost targeting muted/pastel tones while protecting already-vivid colors and warm skin tones.
  - **Saturation** (`0%` to `200%`) — Uniform Rec. 709 linear-luminance chroma scaling (`0%` = monochrome).
  - **Invert Colors** — Film-negative 8-bit sRGB channel inversion (`New = 255 - Old`) preserving alpha transparency.
- **Texture**:
  - **Sharpness** (`0` to `100`) — Luminance unsharp mask with collapsible **Radius** (`0.5–3.0 px`), **Detail** (`0–100`), and edge-gradient **Masking** (`0–100`).
  - **Clarity** (`-100` to `+100`) — Midtone local contrast (`+` punchy micro-contrast, `-` soft mist diffusion).
  - **Vignette** (`-1.00` White to `+1.00` Black) — Dual-polarity lens edge fade with collapsible **Midpoint**, **Feather**, and **Roundness** (`-100` rectangular, `0` oval, `+100` circular).

### 4. Stylize Effects & Compression Optimizer (`Effects` Tab)
- **7 Spatial Dithering Modes**: `Bayer 4×4`, `Bayer-ordered (8×8)`, `Knoll`, `Floyd–Steinberg`, `Atkinson`, `Jarvis–Judice–Ninke`, and `Dizzy` (with ordered pattern **Spread** `0%–200%`).
- **Palette Quantization (`2`–`64` Colors)**: Quantize onto evenly spaced **Monochrome** shades or a **Picked Palette** extracted via **K-means**, **Median cut**, or **Popularity**.
- **Pixel Scale (`1×`–`16×`)**: Box-downsampled, crisp nearest-neighbor pixelation that composes cleanly with palette dithering.
- **Print Halftone**: **Monochrome** newspaper dot screen and anti-moiré **CMYK Comic** rosettes (`C 15° · M 75° · Y 0° · K 45°`) with adjustable **Dot Size** (`2.0–32.0 px`) and **Screen Angle** (`0°–90°`).
- **Live Space-Saved HUD & Indexed PNG Encoder**: Real-time bottom-right viewport HUD estimates full-resolution byte savings when stylize effects are active, and lossless PNG export automatically writes compact ISO Type-3 Indexed-Palette (`1/2/4/8-bit PLTE` + `tRNS`) or `Sub`-filtered `8-bit Grayscale` PNGs.

### 5. Crop, Freeform Pen Cutout & 3D Transform (`Crop` Tab)
- **Box Crop & Aspect Ratio Presets**: Interactive handles with `Free`, `1:1`, `16:9`, `9:16`, `5:4`, `4:5`, `2:3`, `IMAX (1.43:1)`, arbitrary **Custom Ratio** input (e.g., `1:2`, `21:9`, `2.39:1`), and **Preview Isolated Crop** toggle.
- **Free Crop · Pen Tool**: Draw custom multi-vertex polygon cutouts on any layer; drag points to refine, click edges to insert vertices, or right-click to delete. Supports **Original (Inside)** vs **Inverted (Outside)** hole-punching and **Crop to Shape** (tight bounding-box trim) vs **Mask in Place** (full-frame alpha mask).
- **Central Rotation**: Continuous `-180.0°` to `+180.0°` rotation around the image center plus quick `-90°` / `+90°` step buttons.
- **Planar & Z-Axis Translation**: **Horizontal (X)** (`-100%` to `+100%`), **Vertical (Y)** (`-100%` to `+100%`), and **Zoom (Z-Axis)** (`0.50×` to `2.00×`).

### 6. Local WASM Session Persistence & Full-Res Export
- **Offline Auto-Save (`IndexedDB` + WASM Binary Codecs)**: Active multi-layer sessions automatically persist and restore across browser reloads via CRC32-verified Rust WASM binary records (`"KPRI"` v2 layer edit state with v1 backward compatibility + `"KPIM"` v1 packed source image containers).
- **Darkroom Controls & Full-Res Export**: Hold **`\`** (or press **Compare**) for instant Before/After preview, hold **`Shift`** while dragging a layer for magnetic alignment, press **`Backspace`** to delete the selected overlay, **double-click** any slider to reset to neutral, step zoom (`25%`–`300%`, `FIT`, `1:1`), inspect live WASM kernel execution time (`ms`), and export the full-resolution WASM-composited document to **PNG (Lossless / Indexed-Optimized)**, **JPEG**, or **WebP**.

---

## Getting Started (First-Time Setup)

> **Do I need to download or install `kornia-rs` separately?**
> **No.** `kornia-rs` (`kornia-tensor`, `kornia-image`, `kornia-imgproc`) is automatically downloaded from [crates.io](https://crates.io) by Cargo, and `wasm-pack` is automatically installed locally by `npm install`.

### 1. Prerequisites

Install these two tools once on your machine:

1. **Node.js `>= 20`** (includes `npm`) — [Download Node.js](https://nodejs.org/)
2. **Rust (`rustup` + `cargo`)** — [Install Rust](https://rustup.rs/)

After installing Rust, add the WebAssembly compilation target (one-time command):

```bash
rustup target add wasm32-unknown-unknown
```

### 2. Clone & Run Locally

```bash
# 1. Clone the repository
git clone https://github.com/PrakharSS0/kapri-editor.git
cd kapri-editor/web

# 2. Install frontend packages and local wasm-pack CLI
npm install

# 3. Compile the Rust + kornia-rs engine to WebAssembly
#    (First run downloads crates from crates.io and generates src/wasm/pkg/)
npm run build:wasm

# 4. Start the local development server
npm run dev
```

Open the URL printed in your terminal (typically **http://localhost:5173**) in Chrome, Edge, Firefox, or Safari.

---

## Common Commands

Run frontend commands from the `web/` directory and Cargo commands from the repository root:

| Directory | Command | What It Does |
| :--- | :--- | :--- |
| `web/` | `npm run build:wasm` | Compiles `crates/kapri-wasm` to optimized WASM (`web/src/wasm/pkg/`) |
| `web/` | `npm run dev` | Starts the Vite hot-reload dev server |
| `web/` | `npm run typecheck` | Runs strict TypeScript project type-checking (`tsc -b`) |
| `web/` | `npm run build` | Builds WASM, runs TypeScript check, and outputs production bundle to `web/dist/` |
| `web/` | `npm run preview` | Locally previews the production build in `web/dist/` |
| `root` | `cargo test --workspace` | Runs the 52 Rust unit tests across tone, texture, crop, dithering, halftone, layer blending, and WASM session codecs |

---

## Troubleshooting

- **`Cannot find module '../wasm/pkg/kapri_wasm.js'`**
  The WASM package (`web/src/wasm/pkg/`) is generated from Rust and ignored by Git. Run `npm run build:wasm` inside `web/` before starting `npm run dev`.
- **`error[E0463]: can't find crate for 'core'` / `target 'wasm32-unknown-unknown' may not be installed`**
  Run `rustup target add wasm32-unknown-unknown` in your terminal, then re-run `npm run build:wasm`.
- **Edited Rust code in `crates/kapri-wasm/src/` isn't reflected in the browser**
  Vite hot-reloads React/TypeScript automatically, while Rust changes require re-running `npm run build:wasm` and refreshing the browser tab.

---

## Architecture Highlights

- **Multi-Engine WASM Worker + Synchronous WASM Layer Compositor**: Per-layer image pipelines (`PhotoEditorEngine`) execute inside a dedicated Web Worker, while `LayerCompositor` runs exact Porter-Duff + 28-mode Clip Studio blending in Rust WASM for both 60–120 Hz interactive viewport previews and off-thread full-resolution composite exports.
- **Dual-Resolution Pre-Allocated Buffers**: Each layer maintains a downscaled preview tier (`<= 1280px`) and a full-resolution tier in WASM linear memory, reusing pre-allocated scratch buffers across slider drags for zero per-frame heap churn.
- **Modular Linear-RGB & sRGB Pipeline**: Geometric crop/rotation/translation and polygon alpha masking feed into fused Linear-RGB tone & chroma (`tone.rs`, `color.rs`), spatial luminance filtering (`clarity.rs`, `sharpen.rs`, `vignette.rs`), and gamma-encoded sRGB stylization (`halftone.rs`, `pixelate.rs`, `palette.rs`, `dither.rs`).
- **CRC32-Verified WASM Binary Persistence**: `session.rs` serializes compact `"KPRI"` layer-state buffers and `"KPIM"` image asset containers with IEEE 802.3 CRC-32 checksums directly inside WebAssembly before storing to IndexedDB.

## Repository Structure

```text
kapri-editor/
├── .cargo/config.toml            # Enables WebAssembly 128-bit SIMD (+simd128)
├── crates/
│   └── kapri-wasm/               # Rust + kornia-rs WASM image processing & compositing crate
│       └── src/
│           ├── lib.rs            # wasm_bindgen exports (PhotoEditorEngine, LayerCompositor, codecs)
│           ├── buffers.rs        # Dual-resolution pre-allocated Kornia buffers & scratch
│           ├── session.rs        # CRC32-verified "KPRI" v2 & "KPIM" v1 binary persistence codecs
│           └── effects/
│               ├── blend.rs      # 28 Clip Studio blend modes, Porter-Duff & premultiplied resampler
│               ├── clarity.rs    # Multi-scale midtone local contrast
│               ├── color.rs      # Skin-aware Vibrance, Saturation & 8-bit sRGB Invert
│               ├── crop.rs       # Box crop, Freeform Pen polygon mask, rotation & X/Y/Z zoom
│               ├── dither.rs     # Bayer 4×4/8×8, Knoll, Floyd–Steinberg, Atkinson, JJN & Dizzy
│               ├── halftone.rs   # Monochrome & anti-moiré CMYK Comic print halftone screens
│               ├── palette.rs    # K-means, Median cut & Popularity palette extraction
│               ├── pixelate.rs   # Box-downsample & crisp nearest-neighbor pixel scale
│               ├── sharpen.rs    # Edge-masked luminance unsharp mask
│               ├── stylize.rs    # sRGB Halftone -> Pixel Scale -> Palette Dither orchestrator
│               ├── texture.rs    # Linear-RGB Clarity -> Sharpness -> Vignette orchestrator
│               ├── tone.rs       # Single-pass fused Exposure, Brightness, Highlights/Shadows & Whites/Blacks
│               └── vignette.rs   # Dual-polarity white/black lens vignette with roundness geometry
└── web/                          # React 19 + TypeScript + Tailwind CSS v4 (Vite) frontend
    └── src/
        ├── components/           # LayersSidebar, CanvasViewport, Crop/Pen overlays, Adjustments, Effects & Export UI
        ├── engine/               # Worker RPC client, WASM preview compositor, PNG optimizer, IndexedDB & export
        ├── hooks/                # Multi-layer editor lifecycle & auto-saved session orchestration
        ├── types/                # Typed schemas & WASM enum codecs (blend, crop, editor, layers, stylize, texture)
        └── worker/               # Dedicated Web Worker hosting kapri-wasm engines & full-res compositor
```

## License

[MIT](./LICENSE)