//! Binary WebAssembly persistence codecs for local browser session storage.
//!
//! Provides two deterministic, CRC32-verified little-endian binary formats executed inside WASM:
//! - `"KPRI"` (`VERSION = 3`, backwards-compatible decoder for `VERSION = 1` & `2`): Compact per-layer
//!   non-destructive edit state packing placement, opacity, blend mode, visibility, `EditParams`,
//!   `CurvesParams`, `TextureParams`, `StylizeParams`, `CropParams`, and freeform polygon vertices.
//! - `"KPIM"` (`VERSION = 1`): Integrity-checked binary image asset container packing a layer's
//!   encoded source image bytes alongside its filename, MIME type, and dimensions.

use crate::effects::{
    blend::{sanitize_blend_mode, BLEND_NORMAL},
    crop::CropParams,
    curves::{is_channel_points_neutral, CurvesParams, MAX_CURVE_POINTS},
    cutout::CutoutParams,
    stylize::StylizeParams,
    texture::TextureParams,
    tone::EditParams,
};
use wasm_bindgen::prelude::*;

const STATE_MAGIC: [u8; 4] = *b"KPRI";
const ASSET_MAGIC: [u8; 4] = *b"KPIM";
const LEGACY_STATE_VERSION_V1: u8 = 1;
const LEGACY_STATE_VERSION_V2: u8 = 2;
const LEGACY_STATE_VERSION_V3: u8 = 3;
const STATE_CODEC_VERSION: u8 = 4;
const ASSET_CODEC_VERSION: u8 = 1;

/// Fixed byte size of a legacy `"KPRI"` v1 record with `0` polygon vertices (including 4-byte CRC32).
const STATE_BASE_LEN_V1: usize = 145;
/// Fixed byte size of a legacy `"KPRI"` v2 record with `0` polygon vertices (including `blend_mode` + 4-byte CRC32).
const STATE_BASE_LEN_V2: usize = 146;
/// Fixed byte size of a legacy `"KPRI"` v3 record with `0` polygon vertices and neutral curves (`4` zero-counts + 4-byte CRC32).
const STATE_BASE_LEN_V3: usize = 150;
/// Fixed byte size of a `"KPRI"` v4 record with `0` polygon vertices, neutral curves, and neutral cutout (`1` zero-marker + 4-byte CRC32).
const STATE_BASE_LEN_V4: usize = 151;
const MAX_POLYGON_VERTICES: usize = 4096;
const MAX_CUTOUT_STROKE_FLOATS: usize = 512 * 1024;
const MAX_METADATA_STR_BYTES: usize = 4096;
const MAX_ASSET_IMAGE_BYTES: usize = 256 * 1024 * 1024; // 256 MiB safety ceiling

const FLAG_VISIBLE: u8 = 1 << 0;
const FLAG_IS_BACKGROUND: u8 = 1 << 1;
const FLAG_EDIT_INVERT: u8 = 1 << 2;
const FLAG_DITHER_MONOCHROME: u8 = 1 << 3;
const FLAG_FREE_CROP_CLOSED: u8 = 1 << 4;
const FLAG_FREE_CROP_INVERT: u8 = 1 << 5;
const FLAG_FREE_CROP_TRIM_BOUNDS: u8 = 1 << 6;

/// Compute standard IEEE 802.3 CRC-32 (`0xEDB88320` reflected polynomial) without lookup-table bloat.
fn crc32_ieee(bytes: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFF_u32;
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn sanitize_finite(val: f32, fallback: f32) -> f32 {
    if val.is_finite() {
        val
    } else {
        fallback
    }
}

struct ByteReader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> ByteReader<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }

    fn read_exact(&mut self, len: usize) -> Result<&'a [u8], &'static str> {
        let end = self
            .pos
            .checked_add(len)
            .ok_or("Buffer read offset overflow.")?;
        let slice = self
            .buf
            .get(self.pos..end)
            .ok_or("Unexpected end of persisted binary buffer.")?;
        self.pos = end;
        Ok(slice)
    }

    fn read_u8(&mut self) -> Result<u8, &'static str> {
        let s = self.read_exact(1)?;
        Ok(s[0])
    }

    fn read_u16_le(&mut self) -> Result<u16, &'static str> {
        let s = self.read_exact(2)?;
        Ok(u16::from_le_bytes([s[0], s[1]]))
    }

    fn read_u32_le(&mut self) -> Result<u32, &'static str> {
        let s = self.read_exact(4)?;
        Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }

    fn read_f32_le(&mut self) -> Result<f32, &'static str> {
        let s = self.read_exact(4)?;
        Ok(f32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
}

/// Unpacked per-layer edit state decoded from a `"KPRI"` WASM binary buffer.
#[wasm_bindgen]
#[derive(Clone, Debug, PartialEq)]
pub struct DecodedLayerState {
    visible: bool,
    is_background: bool,
    opacity: f32,
    blend_mode: u8,
    center_x: f32,
    center_y: f32,
    scale: f32,
    edit: EditParams,
    curves: CurvesParams,
    texture: TextureParams,
    stylize: StylizeParams,
    crop: CropParams,
    cutout: CutoutParams,
    cutout_bounds: Option<[f32; 4]>,
    polygon_points_flat: Vec<f32>,
    free_crop_closed: bool,
    free_crop_invert: bool,
    free_crop_trim_bounds: bool,
}

#[wasm_bindgen]
impl DecodedLayerState {
    pub fn visible(&self) -> bool {
        self.visible
    }

    pub fn is_background(&self) -> bool {
        self.is_background
    }

    pub fn opacity(&self) -> f32 {
        self.opacity
    }

    pub fn blend_mode(&self) -> u8 {
        self.blend_mode
    }

    pub fn center_x(&self) -> f32 {
        self.center_x
    }

    pub fn center_y(&self) -> f32 {
        self.center_y
    }

    pub fn scale(&self) -> f32 {
        self.scale
    }

    pub fn edit_params(&self) -> EditParams {
        self.edit
    }

    pub fn curves_params(&self) -> CurvesParams {
        self.curves.clone()
    }

    pub fn texture_params(&self) -> TextureParams {
        self.texture
    }

    pub fn stylize_params(&self) -> StylizeParams {
        self.stylize
    }

    pub fn crop_params(&self) -> CropParams {
        self.crop.clone()
    }

    pub fn polygon_points_flat(&self) -> Vec<f32> {
        self.polygon_points_flat.clone()
    }

    pub fn free_crop_closed(&self) -> bool {
        self.free_crop_closed
    }

    pub fn free_crop_invert(&self) -> bool {
        self.free_crop_invert
    }

    pub fn free_crop_trim_bounds(&self) -> bool {
        self.free_crop_trim_bounds
    }

    pub fn cutout_params(&self) -> CutoutParams {
        self.cutout.clone()
    }

    pub fn cutout_bounds_flat(&self) -> Vec<f32> {
        match self.cutout_bounds {
            Some([bx, by, bw, bh]) => vec![bx, by, bw, bh],
            None => Vec::new(),
        }
    }
}

const CUTOUT_FLAG_ENABLED: u8 = 1 << 0;
const CUTOUT_FLAG_INVERT: u8 = 1 << 1;
const CUTOUT_FLAG_HAS_SEED: u8 = 1 << 2;
const CUTOUT_FLAG_TRIM_SUBJECT: u8 = 1 << 3;
const CUTOUT_FLAG_HAS_BOUNDS: u8 = 1 << 4;

fn encode_cutout_block(out: &mut Vec<u8>, cutout: &CutoutParams, cutout_bounds_xywh: &[f32]) {
    let c = cutout.clone().sanitized();
    let has_bounds = cutout_bounds_xywh.len() >= 4
        && cutout_bounds_xywh[..4].iter().all(|v| v.is_finite())
        && cutout_bounds_xywh[2] > 0.0
        && cutout_bounds_xywh[3] > 0.0;

    if c == CutoutParams::default() && !has_bounds {
        out.push(0);
        return;
    }

    out.push(1);
    let mut c_flags = 0u8;
    if c.enabled {
        c_flags |= CUTOUT_FLAG_ENABLED;
    }
    if c.invert {
        c_flags |= CUTOUT_FLAG_INVERT;
    }
    if c.has_seed {
        c_flags |= CUTOUT_FLAG_HAS_SEED;
    }
    if c.trim_to_subject {
        c_flags |= CUTOUT_FLAG_TRIM_SUBJECT;
    }
    if has_bounds {
        c_flags |= CUTOUT_FLAG_HAS_BOUNDS;
    }

    out.push(c_flags);
    out.push(c.source_mode);
    out.push(c.view_mode);
    out.extend_from_slice(&c.color_tolerance.to_le_bytes());
    out.extend_from_slice(&c.color_softness.to_le_bytes());
    out.extend_from_slice(&c.edge_stop.to_le_bytes());
    out.extend_from_slice(&c.seed_x.to_le_bytes());
    out.extend_from_slice(&c.seed_y.to_le_bytes());
    out.extend_from_slice(&c.edge_shift.to_le_bytes());
    out.extend_from_slice(&c.feather.to_le_bytes());
    out.extend_from_slice(&c.defringe.to_le_bytes());

    if has_bounds {
        let bx = cutout_bounds_xywh[0].clamp(0.0, 1.0);
        let by = cutout_bounds_xywh[1].clamp(0.0, 1.0);
        let bw = cutout_bounds_xywh[2].clamp(0.01, 1.0 - bx.min(0.99));
        let bh = cutout_bounds_xywh[3].clamp(0.01, 1.0 - by.min(0.99));
        out.extend_from_slice(&bx.to_le_bytes());
        out.extend_from_slice(&by.to_le_bytes());
        out.extend_from_slice(&bw.to_le_bytes());
        out.extend_from_slice(&bh.to_le_bytes());
    }

    let strokes_flat = c.brush_strokes_flat();
    let count = strokes_flat.len().min(MAX_CUTOUT_STROKE_FLOATS);
    out.extend_from_slice(&(count as u32).to_le_bytes());
    for &val in &strokes_flat[..count] {
        out.extend_from_slice(&sanitize_finite(val, 0.0).to_le_bytes());
    }
}

fn decode_cutout_block(
    r: &mut ByteReader<'_>,
) -> Result<(CutoutParams, Option<[f32; 4]>), &'static str> {
    let present = r.read_u8()?;
    if present == 0 {
        return Ok((CutoutParams::neutral(), None));
    }
    if present != 1 {
        return Err("Invalid persisted cutout block marker in KPRI v4.");
    }

    let c_flags = r.read_u8()?;
    let source_mode = r.read_u8()?;
    let view_mode = r.read_u8()?;
    let color_tolerance = r.read_f32_le()?;
    let color_softness = r.read_f32_le()?;
    let edge_stop = r.read_f32_le()?;
    let seed_x = r.read_f32_le()?;
    let seed_y = r.read_f32_le()?;
    let edge_shift = r.read_f32_le()?;
    let feather = r.read_f32_le()?;
    let defringe = r.read_f32_le()?;

    let bounds = if (c_flags & CUTOUT_FLAG_HAS_BOUNDS) != 0 {
        let bx = sanitize_finite(r.read_f32_le()?, 0.0).clamp(0.0, 0.99);
        let by = sanitize_finite(r.read_f32_le()?, 0.0).clamp(0.0, 0.99);
        let bw = sanitize_finite(r.read_f32_le()?, 1.0).clamp(0.01, 1.0 - bx);
        let bh = sanitize_finite(r.read_f32_le()?, 1.0).clamp(0.01, 1.0 - by);
        Some([bx, by, bw, bh])
    } else {
        None
    };

    let stroke_float_len = r.read_u32_le()? as usize;
    if stroke_float_len > MAX_CUTOUT_STROKE_FLOATS {
        return Err("Persisted cutout brush stroke buffer exceeds safety limit.");
    }
    let bytes_needed = stroke_float_len
        .checked_mul(4)
        .ok_or("Cutout brush stroke byte size overflow.")?;
    if r.remaining() < bytes_needed {
        return Err("Persisted cutout brush stroke buffer is truncated.");
    }

    let mut strokes_flat = Vec::with_capacity(stroke_float_len);
    for _ in 0..stroke_float_len {
        strokes_flat.push(sanitize_finite(r.read_f32_le()?, 0.0));
    }

    let mut params = CutoutParams::new(
        (c_flags & CUTOUT_FLAG_ENABLED) != 0,
        source_mode,
        (c_flags & CUTOUT_FLAG_INVERT) != 0,
        color_tolerance,
        color_softness,
        edge_stop,
        seed_x,
        seed_y,
        (c_flags & CUTOUT_FLAG_HAS_SEED) != 0,
        edge_shift,
        feather,
        defringe,
        (c_flags & CUTOUT_FLAG_TRIM_SUBJECT) != 0,
        view_mode,
    );
    if !strokes_flat.is_empty() {
        params.set_brush_strokes(&strokes_flat);
    }

    Ok((params, bounds))
}

fn encode_curve_channel(out: &mut Vec<u8>, pts: &[[f32; 2]]) {
    if is_channel_points_neutral(pts) {
        out.push(0);
        return;
    }
    let count = pts.len().min(MAX_CURVE_POINTS);
    out.push(count as u8);
    for &[x, y] in &pts[..count] {
        out.extend_from_slice(&sanitize_finite(x, 0.0).clamp(0.0, 1.0).to_le_bytes());
        out.extend_from_slice(&sanitize_finite(y, 0.0).clamp(0.0, 1.0).to_le_bytes());
    }
}

fn decode_curve_channel(r: &mut ByteReader<'_>) -> Result<Vec<f32>, &'static str> {
    let count = usize::from(r.read_u8()?);
    if count == 0 {
        return Ok(vec![0.0, 0.0, 1.0, 1.0]);
    }
    if count > MAX_CURVE_POINTS {
        return Err("Persisted curve control-point count exceeds safety limit.");
    }
    let mut flat = Vec::with_capacity(count * 2);
    for _ in 0..count {
        let px = sanitize_finite(r.read_f32_le()?, 0.0).clamp(0.0, 1.0);
        let py = sanitize_finite(r.read_f32_le()?, 0.0).clamp(0.0, 1.0);
        flat.push(px);
        flat.push(py);
    }
    Ok(flat)
}

/// Pack all non-destructive editing parameters and placement state of a single layer
/// into a compact, CRC32-verified `"KPRI"` binary buffer.
#[allow(clippy::too_many_arguments)]
#[wasm_bindgen]
pub fn encode_layer_state(
    visible: bool,
    is_background: bool,
    opacity: f32,
    blend_mode: u8,
    center_x: f32,
    center_y: f32,
    scale: f32,
    edit: &EditParams,
    curves: &CurvesParams,
    texture: &TextureParams,
    stylize: &StylizeParams,
    crop: &CropParams,
    raw_polygon_xy: &[f32],
    free_crop_closed: bool,
    free_crop_invert: bool,
    free_crop_trim_bounds: bool,
    cutout: &CutoutParams,
    cutout_bounds_xywh: &[f32],
) -> Vec<u8> {
    let e = edit.sanitized();
    let t = texture.sanitized();
    let s = stylize.sanitized();
    let c = crop.clone().sanitized();

    let mut clean_vertices: Vec<[f32; 2]> = Vec::new();
    for &[px, py] in raw_polygon_xy.as_chunks::<2>().0 {
        if clean_vertices.len() >= MAX_POLYGON_VERTICES {
            break;
        }
        if px.is_finite() && py.is_finite() {
            clean_vertices.push([px.clamp(0.0, 1.0), py.clamp(0.0, 1.0)]);
        }
    }

    let mut flags = 0u8;
    if visible {
        flags |= FLAG_VISIBLE;
    }
    if is_background {
        flags |= FLAG_IS_BACKGROUND;
    }
    if e.invert {
        flags |= FLAG_EDIT_INVERT;
    }
    if s.dither_monochrome {
        flags |= FLAG_DITHER_MONOCHROME;
    }
    if free_crop_closed && clean_vertices.len() >= 3 {
        flags |= FLAG_FREE_CROP_CLOSED;
    }
    if free_crop_invert {
        flags |= FLAG_FREE_CROP_INVERT;
    }
    if free_crop_trim_bounds {
        flags |= FLAG_FREE_CROP_TRIM_BOUNDS;
    }

    let safe_opacity = sanitize_finite(opacity, 1.0).clamp(0.0, 1.0);
    let safe_blend_mode = sanitize_blend_mode(blend_mode);
    let safe_cx = sanitize_finite(center_x, 0.5).clamp(-4.0, 5.0);
    let safe_cy = sanitize_finite(center_y, 0.5).clamp(-4.0, 5.0);
    let safe_scale = sanitize_finite(scale, 1.0).clamp(0.01, 20.0);

    let vertex_count = clean_vertices.len() as u16;
    let total_len = STATE_BASE_LEN_V4 + clean_vertices.len() * 8;
    let mut out = Vec::with_capacity(total_len);

    // Header (7 bytes in v2)
    out.extend_from_slice(&STATE_MAGIC);
    out.push(STATE_CODEC_VERSION);
    out.push(flags);
    out.push(safe_blend_mode);

    // Layer placement & opacity (16 bytes)
    out.extend_from_slice(&safe_opacity.to_le_bytes());
    out.extend_from_slice(&safe_cx.to_le_bytes());
    out.extend_from_slice(&safe_cy.to_le_bytes());
    out.extend_from_slice(&safe_scale.to_le_bytes());

    // EditParams (32 bytes)
    out.extend_from_slice(&e.brightness.to_le_bytes());
    out.extend_from_slice(&e.exposure_ev.to_le_bytes());
    out.extend_from_slice(&e.saturation.to_le_bytes());
    out.extend_from_slice(&e.vibrance.to_le_bytes());
    out.extend_from_slice(&e.shadows.to_le_bytes());
    out.extend_from_slice(&e.highlights.to_le_bytes());
    out.extend_from_slice(&e.whites.to_le_bytes());
    out.extend_from_slice(&e.blacks.to_le_bytes());

    // TextureParams (36 bytes)
    out.extend_from_slice(&t.sharpness.to_le_bytes());
    out.extend_from_slice(&t.sharpen_radius.to_le_bytes());
    out.extend_from_slice(&t.sharpen_detail.to_le_bytes());
    out.extend_from_slice(&t.sharpen_masking.to_le_bytes());
    out.extend_from_slice(&t.clarity.to_le_bytes());
    out.extend_from_slice(&t.vignette_amount.to_le_bytes());
    out.extend_from_slice(&t.vignette_midpoint.to_le_bytes());
    out.extend_from_slice(&t.vignette_feather.to_le_bytes());
    out.extend_from_slice(&t.vignette_roundness.to_le_bytes());

    // StylizeParams (17 bytes)
    out.push(s.dither_mode);
    out.push(s.color_selection);
    out.push(s.num_colors);
    out.push(s.pixel_scale);
    out.push(s.halftone_mode);
    out.extend_from_slice(&s.dither_spread.to_le_bytes());
    out.extend_from_slice(&s.halftone_cell_size.to_le_bytes());
    out.extend_from_slice(&s.halftone_angle.to_le_bytes());

    // CropParams geometric floats (32 bytes)
    out.extend_from_slice(&c.crop_x.to_le_bytes());
    out.extend_from_slice(&c.crop_y.to_le_bytes());
    out.extend_from_slice(&c.crop_w.to_le_bytes());
    out.extend_from_slice(&c.crop_h.to_le_bytes());
    out.extend_from_slice(&c.rotation_deg.to_le_bytes());
    out.extend_from_slice(&c.translate_x.to_le_bytes());
    out.extend_from_slice(&c.translate_y.to_le_bytes());
    out.extend_from_slice(&c.translate_z.to_le_bytes());

    // Freeform polygon vertices (2 + 8*N bytes)
    out.extend_from_slice(&vertex_count.to_le_bytes());
    for [px, py] in clean_vertices {
        out.extend_from_slice(&px.to_le_bytes());
        out.extend_from_slice(&py.to_le_bytes());
    }

    // 4-channel sRGB Tone Curves (`Master`, `R`, `G`, `B`) — 4 bytes when neutral
    encode_curve_channel(&mut out, curves.master_points());
    encode_curve_channel(&mut out, curves.red_points());
    encode_curve_channel(&mut out, curves.green_points());
    encode_curve_channel(&mut out, curves.blue_points());

    // Cutout state + optional brush strokes (1 byte when neutral)
    encode_cutout_block(&mut out, cutout, cutout_bounds_xywh);

    // Trailing IEEE CRC-32 (4 bytes)
    let crc = crc32_ieee(&out);
    out.extend_from_slice(&crc.to_le_bytes());
    out
}

fn decode_layer_state_inner(bytes: &[u8]) -> Result<DecodedLayerState, &'static str> {
    if bytes.len() < STATE_BASE_LEN_V1 {
        return Err("Persisted layer state buffer is shorter than minimum KPRI header.");
    }

    let payload_len = bytes.len() - 4;
    let payload = bytes
        .get(..payload_len)
        .ok_or("Invalid KPRI payload bounds.")?;
    let crc_slice = bytes
        .get(payload_len..)
        .ok_or("Missing KPRI CRC32 trailer.")?;
    let expected_crc = u32::from_le_bytes([crc_slice[0], crc_slice[1], crc_slice[2], crc_slice[3]]);
    if crc32_ieee(payload) != expected_crc {
        return Err("Persisted layer state CRC32 checksum mismatch.");
    }

    let mut r = ByteReader::new(payload);
    let magic = r.read_exact(4)?;
    if magic != STATE_MAGIC {
        return Err("Invalid KPRI magic bytes.");
    }

    let version = r.read_u8()?;
    if version != LEGACY_STATE_VERSION_V1
        && version != LEGACY_STATE_VERSION_V2
        && version != LEGACY_STATE_VERSION_V3
        && version != STATE_CODEC_VERSION
    {
        return Err("Unsupported KPRI binary format version.");
    }
    if version == LEGACY_STATE_VERSION_V2 && bytes.len() < STATE_BASE_LEN_V2 {
        return Err("Persisted KPRI v2 layer state buffer is truncated.");
    }
    if version == LEGACY_STATE_VERSION_V3 && bytes.len() < STATE_BASE_LEN_V3 {
        return Err("Persisted KPRI v3 layer state buffer is truncated.");
    }
    if version == STATE_CODEC_VERSION && bytes.len() < STATE_BASE_LEN_V4 {
        return Err("Persisted KPRI v4 layer state buffer is truncated.");
    }

    let flags = r.read_u8()?;
    let blend_mode = if version >= LEGACY_STATE_VERSION_V2 {
        sanitize_blend_mode(r.read_u8()?)
    } else {
        BLEND_NORMAL
    };
    let visible = (flags & FLAG_VISIBLE) != 0;
    let is_background = (flags & FLAG_IS_BACKGROUND) != 0;
    let edit_invert = (flags & FLAG_EDIT_INVERT) != 0;
    let dither_monochrome = (flags & FLAG_DITHER_MONOCHROME) != 0;
    let raw_closed = (flags & FLAG_FREE_CROP_CLOSED) != 0;
    let free_crop_invert = (flags & FLAG_FREE_CROP_INVERT) != 0;
    let free_crop_trim_bounds = (flags & FLAG_FREE_CROP_TRIM_BOUNDS) != 0;

    let opacity = sanitize_finite(r.read_f32_le()?, 1.0).clamp(0.0, 1.0);
    let center_x = sanitize_finite(r.read_f32_le()?, 0.5).clamp(-4.0, 5.0);
    let center_y = sanitize_finite(r.read_f32_le()?, 0.5).clamp(-4.0, 5.0);
    let scale = sanitize_finite(r.read_f32_le()?, 1.0).clamp(0.01, 20.0);

    let edit = EditParams::new(
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        edit_invert,
    );

    let texture = TextureParams::new(
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
    );

    let dither_mode = r.read_u8()?;
    let color_selection = r.read_u8()?;
    let num_colors = r.read_u8()?;
    let pixel_scale = r.read_u8()?;
    let halftone_mode = r.read_u8()?;
    let dither_spread = r.read_f32_le()?;
    let halftone_cell_size = r.read_f32_le()?;
    let halftone_angle = r.read_f32_le()?;

    let stylize = StylizeParams::new(
        dither_mode,
        color_selection,
        dither_monochrome,
        num_colors,
        dither_spread,
        pixel_scale,
        halftone_mode,
        halftone_cell_size,
        halftone_angle,
    );

    let mut crop = CropParams::new(
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
        r.read_f32_le()?,
    );

    let vertex_count = usize::from(r.read_u16_le()?);
    if vertex_count > MAX_POLYGON_VERTICES {
        return Err("Persisted polygon vertex count exceeds safety limit.");
    }
    let expected_vertex_bytes = vertex_count
        .checked_mul(8)
        .ok_or("Polygon byte size overflow.")?;
    if version < LEGACY_STATE_VERSION_V3 {
        if r.remaining() != expected_vertex_bytes {
            return Err("Persisted KPRI buffer trailing byte length does not match vertex count.");
        }
    } else if version == LEGACY_STATE_VERSION_V3 {
        if r.remaining() < expected_vertex_bytes + 4 {
            return Err("Persisted KPRI v3 buffer missing trailing curve channels.");
        }
    } else if r.remaining() < expected_vertex_bytes + 5 {
        return Err("Persisted KPRI v4 buffer missing trailing curve or cutout sections.");
    }

    let mut polygon_points_flat = Vec::with_capacity(vertex_count * 2);
    for _ in 0..vertex_count {
        let px = sanitize_finite(r.read_f32_le()?, 0.0).clamp(0.0, 1.0);
        let py = sanitize_finite(r.read_f32_le()?, 0.0).clamp(0.0, 1.0);
        polygon_points_flat.push(px);
        polygon_points_flat.push(py);
    }

    let curves = if version >= LEGACY_STATE_VERSION_V3 {
        let m_flat = decode_curve_channel(&mut r)?;
        let r_flat = decode_curve_channel(&mut r)?;
        let g_flat = decode_curve_channel(&mut r)?;
        let b_flat = decode_curve_channel(&mut r)?;
        if version == LEGACY_STATE_VERSION_V3 && r.remaining() != 0 {
            return Err("Persisted KPRI v3 buffer contains unexpected trailing bytes.");
        }
        CurvesParams::new(&m_flat, &r_flat, &g_flat, &b_flat)
    } else {
        CurvesParams::neutral()
    };

    let (cutout, cutout_bounds) = if version >= STATE_CODEC_VERSION {
        let res = decode_cutout_block(&mut r)?;
        if r.remaining() != 0 {
            return Err("Persisted KPRI v4 buffer contains unexpected trailing bytes.");
        }
        res
    } else {
        (CutoutParams::neutral(), None)
    };

    let free_crop_closed = raw_closed && vertex_count >= 3;
    if free_crop_closed {
        crop.set_free_crop_polygon(
            &polygon_points_flat,
            free_crop_invert,
            free_crop_trim_bounds,
        );
    }

    Ok(DecodedLayerState {
        visible,
        is_background,
        opacity,
        blend_mode,
        center_x,
        center_y,
        scale,
        edit,
        curves,
        texture,
        stylize,
        crop,
        cutout,
        cutout_bounds,
        polygon_points_flat,
        free_crop_closed,
        free_crop_invert,
        free_crop_trim_bounds,
    })
}

/// Decode and validate a `"KPRI"` binary buffer back into sanitized WASM parameters.
#[wasm_bindgen]
pub fn decode_layer_state(bytes: &[u8]) -> Result<DecodedLayerState, JsError> {
    decode_layer_state_inner(bytes).map_err(JsError::new)
}

/// Unpacked image asset decoded from a `"KPIM"` WASM binary container.
#[wasm_bindgen]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UnpackedImageAsset {
    file_name: String,
    mime_type: String,
    full_width: u32,
    full_height: u32,
    image_bytes: Vec<u8>,
}

#[wasm_bindgen]
impl UnpackedImageAsset {
    pub fn file_name(&self) -> String {
        self.file_name.clone()
    }

    pub fn mime_type(&self) -> String {
        self.mime_type.clone()
    }

    pub fn full_width(&self) -> u32 {
        self.full_width
    }

    pub fn full_height(&self) -> u32 {
        self.full_height
    }

    pub fn byte_size(&self) -> usize {
        self.image_bytes.len()
    }

    /// Moves the verified image bytes out of WASM linear memory without an extra Rust clone.
    pub fn take_image_bytes(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.image_bytes)
    }
}

fn pack_image_asset_inner(
    file_name: &str,
    mime_type: &str,
    full_width: u32,
    full_height: u32,
    encoded_image_bytes: &[u8],
) -> Result<Vec<u8>, &'static str> {
    if full_width == 0 || full_height == 0 {
        return Err("Image asset dimensions must be non-zero.");
    }
    if encoded_image_bytes.is_empty() {
        return Err("Image asset byte buffer cannot be empty.");
    }
    if encoded_image_bytes.len() > MAX_ASSET_IMAGE_BYTES {
        return Err("Image asset exceeds maximum 256 MiB container limit.");
    }

    let safe_name = if file_name.len() <= MAX_METADATA_STR_BYTES {
        file_name.as_bytes()
    } else {
        &file_name.as_bytes()[..MAX_METADATA_STR_BYTES]
    };
    let safe_mime = if mime_type.len() <= MAX_METADATA_STR_BYTES {
        mime_type.as_bytes()
    } else {
        &mime_type.as_bytes()[..MAX_METADATA_STR_BYTES]
    };

    // Header: magic(4) + version(1) + width(4) + height(4) + name_len(2) + mime_len(2) + data_len(4) + strings + data + crc(4)
    let total_len = 25usize
        .checked_add(safe_name.len())
        .and_then(|n| n.checked_add(safe_mime.len()))
        .and_then(|n| n.checked_add(encoded_image_bytes.len()))
        .ok_or("Image asset container size overflow.")?;

    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(&ASSET_MAGIC);
    out.push(ASSET_CODEC_VERSION);
    out.extend_from_slice(&full_width.to_le_bytes());
    out.extend_from_slice(&full_height.to_le_bytes());
    out.extend_from_slice(&(safe_name.len() as u16).to_le_bytes());
    out.extend_from_slice(&(safe_mime.len() as u16).to_le_bytes());
    out.extend_from_slice(&(encoded_image_bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(safe_name);
    out.extend_from_slice(safe_mime);
    out.extend_from_slice(encoded_image_bytes);

    let crc = crc32_ieee(&out);
    out.extend_from_slice(&crc.to_le_bytes());
    Ok(out)
}

/// Pack a layer's source image bytes and metadata into a CRC32-protected `"KPIM"` WASM binary container.
#[wasm_bindgen]
pub fn pack_image_asset(
    file_name: &str,
    mime_type: &str,
    full_width: u32,
    full_height: u32,
    encoded_image_bytes: &[u8],
) -> Result<Vec<u8>, JsError> {
    pack_image_asset_inner(
        file_name,
        mime_type,
        full_width,
        full_height,
        encoded_image_bytes,
    )
    .map_err(JsError::new)
}

fn unpack_image_asset_inner(container_bytes: &[u8]) -> Result<UnpackedImageAsset, &'static str> {
    if container_bytes.len() < 25 {
        return Err("Persisted KPIM container is shorter than minimum header.");
    }

    let payload_len = container_bytes.len() - 4;
    let payload = container_bytes
        .get(..payload_len)
        .ok_or("Invalid KPIM payload bounds.")?;
    let crc_slice = container_bytes
        .get(payload_len..)
        .ok_or("Missing KPIM CRC32 trailer.")?;
    let expected_crc = u32::from_le_bytes([crc_slice[0], crc_slice[1], crc_slice[2], crc_slice[3]]);
    if crc32_ieee(payload) != expected_crc {
        return Err("Persisted KPIM image container CRC32 checksum mismatch.");
    }

    let mut r = ByteReader::new(payload);
    let magic = r.read_exact(4)?;
    if magic != ASSET_MAGIC {
        return Err("Invalid KPIM magic bytes.");
    }
    let version = r.read_u8()?;
    if version != ASSET_CODEC_VERSION {
        return Err("Unsupported KPIM binary container version.");
    }

    let full_width = r.read_u32_le()?;
    let full_height = r.read_u32_le()?;
    if full_width == 0 || full_height == 0 {
        return Err("Persisted KPIM image dimensions are zero.");
    }

    let name_len = usize::from(r.read_u16_le()?);
    let mime_len = usize::from(r.read_u16_le()?);
    let data_len = r.read_u32_le()? as usize;

    if name_len > MAX_METADATA_STR_BYTES || mime_len > MAX_METADATA_STR_BYTES {
        return Err("Persisted KPIM metadata length exceeds limit.");
    }
    if data_len == 0 || data_len > MAX_ASSET_IMAGE_BYTES {
        return Err("Persisted KPIM image data length is out of bounds.");
    }

    let name_bytes = r.read_exact(name_len)?;
    let mime_bytes = r.read_exact(mime_len)?;
    if r.remaining() != data_len {
        return Err("Persisted KPIM payload size mismatch.");
    }
    let image_slice = r.read_exact(data_len)?;

    let file_name = String::from_utf8_lossy(name_bytes).into_owned();
    let mime_type = String::from_utf8_lossy(mime_bytes).into_owned();

    Ok(UnpackedImageAsset {
        file_name,
        mime_type,
        full_width,
        full_height,
        image_bytes: image_slice.to_vec(),
    })
}

/// Verify and unpack a `"KPIM"` WASM binary image container.
#[wasm_bindgen]
pub fn unpack_image_asset(container_bytes: &[u8]) -> Result<UnpackedImageAsset, JsError> {
    unpack_image_asset_inner(container_bytes).map_err(JsError::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_layer_state_preserves_all_params_curves_and_closed_polygon() {
        let edit = EditParams::new(0.08, -0.75, 1.35, 0.4, 0.25, -0.3, 0.2, -0.15, true);
        let curves = CurvesParams::new(
            &[0.0, 0.06, 0.25, 0.18, 0.75, 0.84, 1.0, 0.94],
            &[0.0, 0.0, 0.5, 0.62, 1.0, 1.0],
            &[0.0, 0.0, 1.0, 1.0], // neutral green -> compact 1-byte zero marker
            &[0.0, 0.0, 0.5, 0.38, 1.0, 1.0],
        );
        let texture = TextureParams::new(0.65, 1.8, 0.5, 0.3, 0.45, -0.6, 0.4, 0.7, 0.25);
        let stylize = StylizeParams::new(4, 1, true, 16, 1.25, 3, 2, 10.0, 30.0);
        let poly_flat = [0.15_f32, 0.2, 0.85, 0.25, 0.75, 0.9, 0.2, 0.8];
        let mut crop = CropParams::new(0.1, 0.05, 0.8, 0.85, 12.5, -0.15, 0.2, 0.35);
        crop.set_free_crop_polygon(&poly_flat, true, false);

        let mut cutout = CutoutParams::new(
            true, 2, true, 28.0, 10.0, 0.55, 0.22, 0.34, true, -0.15, 0.12, 0.75, true, 0,
        );
        let stroke_flat = [1.0_f32, 0.04, 0.65, 2.0, 0.3, 0.4, 0.5, 0.6];
        cutout.set_brush_strokes(&stroke_flat);
        let bounds = [0.12_f32, 0.15, 0.70, 0.74];

        let encoded = encode_layer_state(
            false, false, 0.72, 13, 0.35, 0.65, 0.55, &edit, &curves, &texture, &stylize, &crop,
            &poly_flat, true, true, false, &cutout, &bounds,
        );

        let decoded = decode_layer_state_inner(&encoded).expect("valid KPRI state should decode");
        assert!(!decoded.visible());
        assert!(!decoded.is_background());
        assert!((decoded.opacity() - 0.72).abs() < 1e-6);
        assert_eq!(decoded.blend_mode(), 13);
        assert!((decoded.center_x() - 0.35).abs() < 1e-6);
        assert!((decoded.center_y() - 0.65).abs() < 1e-6);
        assert!((decoded.scale() - 0.55).abs() < 1e-6);
        assert_eq!(decoded.edit_params(), edit);
        assert_eq!(decoded.curves_params(), curves);
        assert_eq!(decoded.texture_params(), texture);
        assert_eq!(decoded.stylize_params(), stylize);
        assert_eq!(decoded.crop_params(), crop);
        assert_eq!(decoded.cutout_params(), cutout);
        assert_eq!(decoded.cutout_bounds_flat(), bounds);
        assert_eq!(decoded.polygon_points_flat(), poly_flat);
        assert!(decoded.free_crop_closed());
        assert!(decoded.free_crop_invert());
        assert!(!decoded.free_crop_trim_bounds());
    }

    #[test]
    fn roundtrip_layer_state_preserves_unclosed_in_progress_polygon_draft() {
        let edit = EditParams::default();
        let curves = CurvesParams::neutral();
        let texture = TextureParams::neutral();
        let stylize = StylizeParams::neutral();
        let crop = CropParams::neutral();
        let cutout = CutoutParams::neutral();
        let draft_pts = [0.25_f32, 0.3, 0.7, 0.6]; // 2 vertices, not yet closed

        let encoded = encode_layer_state(
            true,
            true,
            1.0,
            0,
            0.5,
            0.5,
            1.0,
            &edit,
            &curves,
            &texture,
            &stylize,
            &crop,
            &draft_pts,
            false,
            false,
            true,
            &cutout,
            &[],
        );
        let decoded = decode_layer_state_inner(&encoded).expect("draft polygon state must decode");
        assert!(decoded.visible());
        assert!(decoded.is_background());
        assert!(!decoded.free_crop_closed());
        assert!(decoded.free_crop_trim_bounds());
        assert_eq!(decoded.polygon_points_flat(), draft_pts);
        assert!(decoded.curves_params().is_neutral());
        assert!(decoded.cutout_params().is_neutral());
        // Unclosed 2-point draft must not activate engine polygon mask
        assert!(!decoded.crop_params().has_polygon_mask());
    }

    #[test]
    fn corrupted_or_truncated_layer_state_returns_err_without_panicking() {
        let encoded = encode_layer_state(
            true,
            true,
            1.0,
            2,
            0.5,
            0.5,
            1.0,
            &EditParams::default(),
            &CurvesParams::neutral(),
            &TextureParams::neutral(),
            &StylizeParams::neutral(),
            &CropParams::neutral(),
            &[],
            false,
            false,
            true,
            &CutoutParams::neutral(),
            &[],
        );
        assert_eq!(encoded.len(), STATE_BASE_LEN_V4);

        // Bit-flip corruption must trip CRC32
        let mut flipped = encoded.clone();
        flipped[20] ^= 0x40;
        assert!(decode_layer_state_inner(&flipped).is_err());

        // Truncated buffer must fail cleanly
        assert!(decode_layer_state_inner(&encoded[..encoded.len() - 1]).is_err());
        assert!(decode_layer_state_inner(&encoded[..10]).is_err());
        assert!(decode_layer_state_inner(&[]).is_err());
    }

    #[test]
    fn legacy_kpri_v1_v2_and_v3_buffers_decode_seamlessly() {
        let v4_neutral = encode_layer_state(
            true,
            false,
            0.85,
            13,
            0.4,
            0.6,
            0.75,
            &EditParams::default(),
            &CurvesParams::neutral(),
            &TextureParams::neutral(),
            &StylizeParams::neutral(),
            &CropParams::neutral(),
            &[],
            false,
            false,
            true,
            &CutoutParams::neutral(),
            &[],
        );

        // Reconstruct a v3 buffer by stripping the 1-byte zero-cutout marker + v4 crc
        let mut v3_payload = Vec::with_capacity(STATE_BASE_LEN_V3);
        v3_payload.extend_from_slice(&v4_neutral[0..4]); // "KPRI"
        v3_payload.push(LEGACY_STATE_VERSION_V3);
        v3_payload.extend_from_slice(&v4_neutral[5..v4_neutral.len() - 5]);
        let crc_v3 = crc32_ieee(&v3_payload);
        v3_payload.extend_from_slice(&crc_v3.to_le_bytes());
        assert_eq!(v3_payload.len(), STATE_BASE_LEN_V3);

        let decoded_v3 =
            decode_layer_state_inner(&v3_payload).expect("legacy KPRI v3 record should decode");
        assert!(decoded_v3.cutout_params().is_neutral());
        assert!(decoded_v3.curves_params().is_neutral());

        // Reconstruct a v2 buffer by stripping the 4 trailing zero-curve bytes + v3 crc
        let mut v2_payload = Vec::with_capacity(STATE_BASE_LEN_V2);
        v2_payload.extend_from_slice(&v3_payload[0..4]); // "KPRI"
        v2_payload.push(LEGACY_STATE_VERSION_V2);
        v2_payload.extend_from_slice(&v3_payload[5..v3_payload.len() - 8]);
        let crc_v2 = crc32_ieee(&v2_payload);
        v2_payload.extend_from_slice(&crc_v2.to_le_bytes());
        assert_eq!(v2_payload.len(), STATE_BASE_LEN_V2);

        let decoded_v2 =
            decode_layer_state_inner(&v2_payload).expect("legacy KPRI v2 record should decode");
        assert_eq!(decoded_v2.blend_mode(), 13);
        assert!(decoded_v2.curves_params().is_neutral());
        assert!((decoded_v2.opacity() - 0.85).abs() < 1e-6);

        // Strip byte 6 (`blend_mode`) from v2 and downgrade version byte 4 to `1`, recomputing CRC32
        let mut v1_payload = Vec::with_capacity(STATE_BASE_LEN_V1);
        v1_payload.extend_from_slice(&v2_payload[0..4]); // "KPRI"
        v1_payload.push(LEGACY_STATE_VERSION_V1);
        v1_payload.push(v2_payload[5]); // flags
        v1_payload.extend_from_slice(&v2_payload[7..v2_payload.len() - 4]); // body without blend_mode or old crc
        let crc_v1 = crc32_ieee(&v1_payload);
        v1_payload.extend_from_slice(&crc_v1.to_le_bytes());
        assert_eq!(v1_payload.len(), STATE_BASE_LEN_V1);

        let decoded_v1 =
            decode_layer_state_inner(&v1_payload).expect("legacy KPRI v1 record should decode");
        assert_eq!(decoded_v1.blend_mode(), BLEND_NORMAL);
        assert!(decoded_v1.curves_params().is_neutral());
        assert!((decoded_v1.opacity() - 0.85).abs() < 1e-6);
        assert!((decoded_v1.center_x() - 0.4).abs() < 1e-6);
    }

    #[test]
    fn roundtrip_and_tamper_detection_for_image_asset_container() {
        let fake_png = vec![137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5];
        let packed = pack_image_asset_inner("portrait.png", "image/png", 4000, 3000, &fake_png)
            .expect("packing valid asset should succeed");

        let mut unpacked =
            unpack_image_asset_inner(&packed).expect("unpacking valid KPIM container must succeed");
        assert_eq!(unpacked.file_name(), "portrait.png");
        assert_eq!(unpacked.mime_type(), "image/png");
        assert_eq!(unpacked.full_width(), 4000);
        assert_eq!(unpacked.full_height(), 3000);
        assert_eq!(unpacked.byte_size(), fake_png.len());
        assert_eq!(unpacked.take_image_bytes(), fake_png);

        let mut tampered = packed.clone();
        tampered[28] ^= 0xFF;
        assert!(unpack_image_asset_inner(&tampered).is_err());
        assert!(pack_image_asset_inner("empty.png", "image/png", 100, 100, &[]).is_err());
        assert!(pack_image_asset_inner("zero.png", "image/png", 0, 100, &fake_png).is_err());
    }
}
