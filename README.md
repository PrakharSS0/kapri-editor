# Kapri Editor

A fast, browser-native photo editor powered by **Rust**, **WebAssembly (`simd128`)**, and **[`kornia-rs`](https://github.com/kornia/kornia-rs)**, paired with a **React + TypeScript + Tailwind CSS** darkroom UI.

## Architecture Highlights

- **Stateful WASM Engine in a Dedicated Web Worker**: Decoded image pixels stay resident inside WASM linear memory so heavy tonal passes never block the 60 FPS main UI thread.
- **Dual-Resolution Pre-Allocated Buffers**: Maintains both a downscaled preview buffer (`<= 1280px`) for `<4 ms` live slider updates and a full-resolution linear buffer for lossless export—with **zero per-frame heap allocations**.
- **Fused Linear-RGB Tonal Pipeline**: Converts gamma-encoded `sRGB` once on load via `kornia_imgproc::color::linear_rgb_from_rgb` and executes all 5 adjustments (`Exposure`, `Highlights`, `Shadows`, `Brightness`, `Saturation`) in a single physically accurate linear-light pass.
- **Frame-Coalesced Worker Bridge**: Rapid slider input events coalesce behind an `isWorkerBusy` gate and transfer frames back via zero-copy `ArrayBuffer` transferables.

## Repository Structure

```text
kapri-editor/
├── .cargo/config.toml        # Enables WebAssembly 128-bit SIMD (+simd128)
├── crates/
│   └── kapri-wasm/           # Rust + kornia-rs WASM image processing crate
│       └── src/
│           ├── lib.rs        # wasm_bindgen exports (PhotoEditorEngine)
│           ├── buffers.rs    # Dual-resolution pre-allocated Kornia buffers
│           ├── tone.rs       # Single-pass fused Linear-RGB kernel + tests
│           └── effects/      # Reserved for Dithering, Halftone & LUT filters
└── web/                      # React + TypeScript + Tailwind CSS (Vite) frontend
    └── src/
        ├── worker/           # Dedicated Web Worker hosting kapri-wasm
        ├── engine/           # Browser image decoding, frame coalescing & export
        ├── hooks/            # Editor lifecycle & state management
        └── components/       # Darkroom viewport, adjustment sliders & export modal
```

## Quick Start

### Prerequisites
- **Rust** (`rustup target add wasm32-unknown-unknown`)
- **Node.js** `>= 20`

### Development

```bash
# 1. Run Rust unit tests
cargo test --workspace

# 2. Install frontend & wasm-pack dependencies
cd web
npm install

# 3. Compile Rust + kornia-rs to WebAssembly
npm run build:wasm

# 4. Launch Vite dev server
npm run dev
```

### Production Build

```bash
cd web
npm run build
```
