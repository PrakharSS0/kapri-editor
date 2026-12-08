# Kapri Editor

A fast, 100% client-side web photo editor powered by **Rust**, **WebAssembly (`simd128`)**, and **[`kornia-rs`](https://github.com/kornia/kornia-rs)**, paired with a **React + TypeScript + Tailwind CSS** darkroom UI.

---

## Features

- **Browser-Native Image Upload**: Drag & drop or open **JPEG, PNG, WebP, AVIF, BMP, or GIF** photos with automatic EXIF orientation handling (plus a built-in **Load Sample Photo** option for instant testing).
- **Light & Tone (Linear RGB)**:
  - **Exposure** (`-3.00` to `+3.00 EV`) — True photographic stops (`2^EV`) in linear light.
  - **Brightness** (`-100` to `+100`) — Midtone-weighted brightness curve protecting pure blacks and highlights.
  - **Highlights** (`-100` to `+100`) — Perceptual highlight boost & monotonic headroom recovery.
  - **Shadows** (`-100` to `+100`) — Perceptual shadow lift & contrast deepening while preserving chromatic hue ratios.
- **Color & Chroma**:
  - **Vibrance** (`-100` to `+100`) — Selective chroma boost targeting muted/pastel pixels while protecting already-vivid colors and warm skin tones.
  - **Saturation** (`0%` to `200%`) — Uniform Rec. 709 linear-luminance chroma scaling (`0%` = monochrome).
  - **Invert Colors** — Film-negative 8-bit sRGB channel inversion (`New = 255 - Old`) while preserving PNG/WebP transparency.
- **Darkroom Workflow & Full-Res Export**:
  - Hold **`\`** (or press **Compare**) for `0 ms` Before/After preview, **double-click** any slider to reset it, toggle `FIT` / `1:1` zoom, and export at full original resolution in **PNG (Lossless)**, **JPEG**, or **WebP**.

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
| `web/` | `npm run build` | Builds WASM, runs TypeScript check, and outputs production bundle to `web/dist/` |
| `web/` | `npm run preview` | Locally previews the production build in `web/dist/` |
| `root` | `cargo test --workspace` | Runs the Rust tonal, vibrance, and sRGB inversion unit tests |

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

- **Stateful WASM Engine in a Dedicated Web Worker**: Decoded image pixels stay resident inside WASM linear memory so tonal passes never block the 60 FPS main UI thread.
- **Dual-Resolution Pre-Allocated Buffers**: Maintains both a downscaled preview buffer (`<= 1280px`) for `<4 ms` live slider updates and a full-resolution linear buffer for crisp export—with **zero per-frame heap allocations**.
- **Single-Pass Fused Linear-RGB Kernel**: Converts gamma-encoded `sRGB` once on load via `kornia_imgproc::color::linear_rgb_from_rgb` and evaluates Exposure, Highlights, Shadows, Brightness, Vibrance, and Saturation in one fused loop.
- **Frame-Coalesced Worker Bridge**: Rapid slider events coalesce behind an `isPreviewBusy` gate and transfer frames back via zero-copy `ArrayBuffer` transferables.

## Repository Structure

```text
kapri-editor/
├── .cargo/config.toml        # Enables WebAssembly 128-bit SIMD (+simd128)
├── crates/
│   └── kapri-wasm/           # Rust + kornia-rs WASM image processing crate
│       └── src/
│           ├── lib.rs        # wasm_bindgen exports (PhotoEditorEngine)
│           ├── buffers.rs    # Dual-resolution pre-allocated Kornia buffers
│           ├── tone.rs       # Single-pass fused Linear-RGB & Vibrance kernel + tests
│           └── effects/      # Reserved for Dithering, Halftone & LUT filters
└── web/                      # React + TypeScript + Tailwind CSS (Vite) frontend
    └── src/
        ├── worker/           # Dedicated Web Worker hosting kapri-wasm
        ├── engine/           # Browser image decoding, frame coalescing & export
        ├── hooks/            # Editor lifecycle & state management
        └── components/       # Darkroom viewport, adjustment controls & export modal
```

## License

[MIT](./LICENSE)
