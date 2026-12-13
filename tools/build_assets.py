"""Zero-dependency Text-to-2D Scene & Character Socket Rig asset compiler for EmberCraft."""

from __future__ import annotations

import copy
import hashlib
import json
import math
import random
import struct
import sys
import zlib
from collections import deque
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent.parent
CONFIG_DIR = ROOT / "configs"
OUT_DIR = ROOT / "assets" / "generated"


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


# -------------------- Minimal Pure-Python PNG Encoder --------------------


class PixelCanvas:
    """In-memory RGBA pixel buffer supporting crisp pixel art drawing."""

    def __init__(self, width: int, height: int, bg: tuple[int, int, int, int] = (0, 0, 0, 0)) -> None:
        self.width = width
        self.height = height
        self.buf = bytearray(bg * (width * height))

    def set_px(self, x: int, y: int, rgba: tuple[int, int, int, int]) -> None:
        if 0 <= x < self.width and 0 <= y < self.height:
            idx = (y * self.width + x) * 4
            self.buf[idx : idx + 4] = bytes(rgba)

    def rect(self, x: int, y: int, w: int, h: int, rgba: tuple[int, int, int, int]) -> None:
        for py in range(y, y + h):
            for px in range(x, x + w):
                self.set_px(px, py, rgba)

    def circle(self, cx: int, cy: int, r: float, rgba: tuple[int, int, int, int]) -> None:
        r2 = r * r
        for py in range(int(cy - r) - 1, int(cy + r) + 2):
            for px in range(int(cx - r) - 1, int(cx + r) + 2):
                if (px - cx) ** 2 + (py - cy) ** 2 <= r2:
                    self.set_px(px, py, rgba)

    def line(self, x0: int, y0: int, x1: int, y1: int, rgba: tuple[int, int, int, int]) -> None:
        steps = max(abs(x1 - x0), abs(y1 - y0), 1)
        for i in range(steps + 1):
            t = i / steps
            self.set_px(round(x0 + (x1 - x0) * t), round(y0 + (y1 - y0) * t), rgba)

    def blit(self, other: "PixelCanvas", dx: int, dy: int) -> None:
        for py in range(other.height):
            for px in range(other.width):
                idx = (py * other.width + px) * 4
                a = other.buf[idx + 3]
                if a > 0:
                    self.set_px(dx + px, dy + py, tuple(other.buf[idx : idx + 4]))  # type: ignore[arg-type]

    def to_png_bytes(self) -> bytes:
        def chunk(tag: bytes, data: bytes) -> bytes:
            crc = zlib.crc32(tag + data) & 0xFFFFFFFF
            return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

        raw = bytearray()
        row_bytes = self.width * 4
        for y in range(self.height):
            raw.append(0)
            start = y * row_bytes
            raw.extend(self.buf[start : start + row_bytes])

        ihdr = struct.pack("!IIBBBBB", self.width, self.height, 8, 6, 0, 0, 0)
        idat = zlib.compress(bytes(raw), level=9)
        return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")

    def write_png(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(self.to_png_bytes())


def decode_png_to_canvas(path: Path) -> PixelCanvas:
    """Decode an 8-bit RGB or RGBA PNG file into a PixelCanvas using stdlib only."""
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"Not a PNG file: {path}")

    pos = 8
    idat = bytearray()
    width = height = bit_depth = color_type = 0
    while pos < len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        tag = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", chunk)
            if interlace != 0:
                raise ValueError(f"Interlaced PNG not supported: {path}")
        elif tag == b"IDAT":
            idat.extend(chunk)
        elif tag == b"IEND":
            break

    if bit_depth != 8 or color_type not in (2, 6):
        raise ValueError(f"Unsupported PNG format (bit_depth={bit_depth}, color_type={color_type}) in {path}")

    bpp = 4 if color_type == 6 else 3
    raw = zlib.decompress(bytes(idat))
    stride = width * bpp
    expected = height * (stride + 1)
    if len(raw) != expected:
        raise ValueError(f"Corrupt PNG scanlines in {path}: got {len(raw)} expected {expected}")

    unfiltered = bytearray(height * stride)
    for y in range(height):
        row_start = y * (stride + 1)
        ftype = raw[row_start]
        src = raw[row_start + 1 : row_start + 1 + stride]
        dst_off = y * stride
        for i in range(stride):
            a = unfiltered[dst_off + i - bpp] if i >= bpp else 0
            b = unfiltered[dst_off - stride + i] if y > 0 else 0
            c = unfiltered[dst_off - stride + i - bpp] if (y > 0 and i >= bpp) else 0
            val = src[i]
            if ftype == 0:
                unfiltered[dst_off + i] = val
            elif ftype == 1:
                unfiltered[dst_off + i] = (val + a) & 0xFF
            elif ftype == 2:
                unfiltered[dst_off + i] = (val + b) & 0xFF
            elif ftype == 3:
                unfiltered[dst_off + i] = (val + ((a + b) >> 1)) & 0xFF
            elif ftype == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                unfiltered[dst_off + i] = (val + pr) & 0xFF
            else:
                raise ValueError(f"Unsupported PNG filter {ftype} in {path}")

    canvas = PixelCanvas(width, height)
    if color_type == 6:
        canvas.buf[:] = unfiltered
    else:
        for i in range(width * height):
            si = i * 3
            di = i * 4
            canvas.buf[di : di + 3] = unfiltered[si : si + 3]
            canvas.buf[di + 3] = 255
    return canvas


def slice_horizontal_strip(canvas: PixelCanvas, frame_count: int, path: Path) -> list[PixelCanvas]:
    """Slice a horizontal sprite strip PNG into `frame_count` equal-width PixelCanvas frames."""
    if frame_count <= 0 or canvas.width % frame_count != 0:
        raise ValueError(f"Strip width {canvas.width} not divisible by frame_count={frame_count} in {path}")
    fw = canvas.width // frame_count
    fh = canvas.height
    frames: list[PixelCanvas] = []
    for idx in range(frame_count):
        fr = PixelCanvas(fw, fh)
        x_off = idx * fw
        for y in range(fh):
            src_row = (y * canvas.width + x_off) * 4
            dst_row = y * fw * 4
            fr.buf[dst_row : dst_row + fw * 4] = canvas.buf[src_row : src_row + fw * 4]
        frames.append(fr)
    return frames


def downsample_pixel_art(src: PixelCanvas, target_w: int, target_h: int) -> PixelCanvas:
    """Crisp alpha-threshold pixel-art downsampler preserving dark outlines and hard edges."""
    out = PixelCanvas(target_w, target_h)
    for oy in range(target_h):
        sy0 = int(oy * src.height / target_h)
        sy1 = max(sy0 + 1, int((oy + 1) * src.height / target_h))
        for ox in range(target_w):
            sx0 = int(ox * src.width / target_w)
            sx1 = max(sx0 + 1, int((ox + 1) * src.width / target_w))
            total = (sx1 - sx0) * (sy1 - sy0)
            opaque: list[tuple[int, int, int]] = []
            dark: list[tuple[int, int, int]] = []
            for sy in range(sy0, sy1):
                for sx in range(sx0, sx1):
                    idx = (sy * src.width + sx) * 4
                    a = src.buf[idx + 3]
                    if a >= 128:
                        rgb = (src.buf[idx], src.buf[idx + 1], src.buf[idx + 2])
                        opaque.append(rgb)
                        if rgb[0] < 48 and rgb[1] < 48 and rgb[2] < 48:
                            dark.append(rgb)
            if len(opaque) / total < 0.28:
                continue
            if len(dark) / len(opaque) >= 0.42:
                pool = dark
            else:
                non_dark = [c for c in opaque if not (c[0] < 48 and c[1] < 48 and c[2] < 48)]
                pool = non_dark if non_dark else opaque
            r = round(sum(c[0] for c in pool) / len(pool))
            g = round(sum(c[1] for c in pool) / len(pool))
            b = round(sum(c[2] for c in pool) / len(pool))
            out.set_px(ox, oy, (r, g, b, 255))
    return out


def remove_white_background(canvas: PixelCanvas) -> PixelCanvas:
    """Remove opaque near-white exterior background via 4-edge BFS flood-fill (preserving bright interior details)."""
    w, h = canvas.width, canvas.height
    out = PixelCanvas(w, h)
    out.buf[:] = canvas.buf
    visited = bytearray(w * h)
    removed = bytearray(w * h)

    def is_bg_candidate(x: int, y: int) -> bool:
        idx = (y * w + x) * 4
        r, g, b, a = out.buf[idx], out.buf[idx + 1], out.buf[idx + 2], out.buf[idx + 3]
        if a < 128:
            return True
        hi = max(r, g, b)
        lo = min(r, g, b)
        return r >= 224 and g >= 224 and b >= 224 and (hi - lo) <= 24

    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        for y in (0, h - 1):
            p = y * w + x
            if not visited[p] and is_bg_candidate(x, y):
                visited[p] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            p = y * w + x
            if not visited[p] and is_bg_candidate(x, y):
                visited[p] = 1
                q.append((x, y))

    while q:
        cx, cy = q.popleft()
        p = cy * w + cx
        removed[p] = 1
        out.buf[p * 4 : p * 4 + 4] = b"\x00\x00\x00\x00"
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                np = ny * w + nx
                if not visited[np] and is_bg_candidate(nx, ny):
                    visited[np] = 1
                    q.append((nx, ny))

    # 1px pale-fringe cleanup adjacent to removed exterior pixels
    for y in range(h):
        for x in range(w):
            p = y * w + x
            if removed[p]:
                continue
            idx = p * 4
            a = out.buf[idx + 3]
            if a == 0:
                continue
            r, g, b = out.buf[idx], out.buf[idx + 1], out.buf[idx + 2]
            if r >= 205 and g >= 205 and b >= 205 and (max(r, g, b) - min(r, g, b)) <= 22:
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if 0 <= nx < w and 0 <= ny < h and removed[ny * w + nx]:
                        out.buf[idx : idx + 4] = b"\x00\x00\x00\x00"
                        break
    return out


def crop_to_alpha_bbox(canvas: PixelCanvas) -> PixelCanvas:
    """Crop a PixelCanvas tightly around its non-transparent bounding box."""
    x0, y0, x1, y1 = canvas.width, canvas.height, -1, -1
    for y in range(canvas.height):
        for x in range(canvas.width):
            if canvas.buf[(y * canvas.width + x) * 4 + 3] > 0:
                x0 = min(x0, x)
                y0 = min(y0, y)
                x1 = max(x1, x)
                y1 = max(y1, y)
    if x1 < x0:
        return PixelCanvas(1, 1)
    cw, ch = x1 - x0 + 1, y1 - y0 + 1
    out = PixelCanvas(cw, ch)
    for y in range(ch):
        src_off = ((y0 + y) * canvas.width + x0) * 4
        dst_off = y * cw * 4
        out.buf[dst_off : dst_off + cw * 4] = canvas.buf[src_off : src_off + cw * 4]
    return out


def downsample_prop_fit(path: Path, max_dim: int) -> PixelCanvas:
    """Load white-bg PixelLab prop, flood-remove bg, crop tightly, and downsample preserving aspect ratio."""
    raw = decode_png_to_canvas(path)
    clean = crop_to_alpha_bbox(remove_white_background(raw))
    scale = max_dim / max(clean.width, clean.height)
    tw = max(1, round(clean.width * scale))
    th = max(1, round(clean.height * scale))
    return downsample_pixel_art(clean, tw, th)


# -------------------- Validation Gate --------------------


def validate_scene_spec(spec: dict[str, Any]) -> list[str]:
    errs: list[str] = []
    ws = spec.get("world_size", 0)
    ts = spec.get("tile_size", 0)
    if not isinstance(ws, int) or ws <= 0 or ws % 16 != 0:
        errs.append("scene_spec.world_size must be a positive multiple of 16")
    if not isinstance(ts, int) or ts <= 0:
        errs.append("scene_spec.tile_size must be a positive integer")

    cf = spec.get("campfire", {})
    cx, cy = cf.get("x", -1), cf.get("y", -1)
    keepout = cf.get("keepout_radius", 0)
    if not (0 < cx < ws and 0 < cy < ws):
        errs.append("scene_spec.campfire coordinates out of world_size")
    if keepout <= 0:
        errs.append("scene_spec.campfire.keepout_radius must be > 0")

    fp = spec.get("fog_progression", {})
    shrink = fp.get("night_shrink_ratio", 0)
    if not (0.5 <= float(shrink) <= 1.0):
        errs.append("scene_spec.fog_progression.night_shrink_ratio must be in [0.5, 1.0]")

    rings = fp.get("rings", [])
    if len(rings) < 3:
        errs.append("scene_spec.fog_progression.rings must define at least 3 days")
    prev_r = keepout
    for idx, ring in enumerate(rings, 1):
        r = ring.get("radius", 0)
        if not isinstance(r, (int, float)) or r <= prev_r:
            errs.append(f"ring[{idx}].radius={r} must be strictly greater than previous radius {prev_r}")
        if r * 2 > ws:
            errs.append(f"ring[{idx}].radius={r} exceeds world half-width {ws / 2}")
        prev_r = r
        spawns = ring.get("spawns", {})
        for kind, count in spawns.items():
            if not isinstance(count, int) or count < 0:
                errs.append(f"ring[{idx}].spawns.{kind} must be non-negative int")

    lighting = spec.get("lighting", {})
    for phase in ("day", "dusk", "night"):
        if phase not in lighting:
            errs.append(f"scene_spec.lighting missing '{phase}'")

    pcs = spec.get("prop_cell_size", 64)
    if not isinstance(pcs, int) or pcs < 24:
        errs.append(f"scene_spec.prop_cell_size={pcs} must be int >= 24")
    for pkey, pinfo in spec.get("prop_sources", {}).items():
        psrc = pinfo.get("source")
        tsz = pinfo.get("target_size", 0)
        if not psrc or not (ROOT / psrc).is_file():
            errs.append(f"scene_spec.prop_sources.{pkey}.source missing on disk: {psrc}")
        if not isinstance(tsz, int) or not (8 <= tsz <= pcs):
            errs.append(f"scene_spec.prop_sources.{pkey}.target_size={tsz} must be int in 8..{pcs}")
        if "frames" in pinfo and (not isinstance(pinfo["frames"], int) or pinfo["frames"] <= 0):
            errs.append(f"scene_spec.prop_sources.{pkey}.frames must be positive int")
        if "fps" in pinfo and (not isinstance(pinfo["fps"], (int, float)) or pinfo["fps"] <= 0):
            errs.append(f"scene_spec.prop_sources.{pkey}.fps must be > 0")
    return errs


def validate_rig_spec(spec: dict[str, Any]) -> list[str]:
    errs: list[str] = []
    fw = spec.get("frame_width", 0)
    fh = spec.get("frame_height", 0)
    if not (isinstance(fw, int) and fw > 0 and isinstance(fh, int) and fh > 0):
        errs.append("character_rig frame_width/frame_height must be positive integers")
        return errs

    expected_dirs = ["south", "north", "east", "west"]
    dirs = spec.get("directions", [])
    if dirs != expected_dirs:
        errs.append(f"character_rig.directions must be {expected_dirs}, got {dirs}")

    hero_sources = spec.get("hero_sources", {})
    seen_rows: set[int] = set()
    idle_slots = 1
    max_walk = 0
    max_attack = 0
    max_ranged = 0
    for d in expected_dirs:
        if d not in hero_sources:
            errs.append(f"character_rig.hero_sources missing direction '{d}'")
            continue
        ds = hero_sources[d]
        row = ds.get("row", -1)
        if not isinstance(row, int) or not (0 <= row < len(expected_dirs)):
            errs.append(f"character_rig.hero_sources.{d}.row={row} must be in 0..{len(expected_dirs) - 1}")
        elif row in seen_rows:
            errs.append(f"character_rig.hero_sources.{d}.row={row} is duplicated")
        else:
            seen_rows.add(row)

        idle_sheet = ds.get("idle_sheet")
        if idle_sheet is not None:
            sheet_rel = idle_sheet.get("path")
            sheet_frames = idle_sheet.get("frames", 0)
            if not sheet_rel or not (ROOT / sheet_rel).is_file():
                errs.append(f"character_rig.hero_sources.{d}.idle_sheet.path missing on disk: {sheet_rel}")
            if not isinstance(sheet_frames, int) or sheet_frames <= 0:
                errs.append(f"character_rig.hero_sources.{d}.idle_sheet.frames must be > 0")
            else:
                idle_slots = max(idle_slots, sheet_frames)
        else:
            idle_rel = ds.get("idle")
            if not idle_rel or not (ROOT / idle_rel).is_file():
                errs.append(f"character_rig.hero_sources.{d}.idle missing on disk: {idle_rel}")

        walk_list = ds.get("walk", [])
        if not isinstance(walk_list, list) or not walk_list:
            errs.append(f"character_rig.hero_sources.{d}.walk must be a non-empty list")
        else:
            max_walk = max(max_walk, len(walk_list))
            for idx, w_rel in enumerate(walk_list):
                if not w_rel or not (ROOT / w_rel).is_file():
                    errs.append(f"character_rig.hero_sources.{d}.walk[{idx}] missing on disk: {w_rel}")

        atk_list = ds.get("attack", [])
        if atk_list:
            max_attack = max(max_attack, len(atk_list))
            for idx, a_rel in enumerate(atk_list):
                if not a_rel or not (ROOT / a_rel).is_file():
                    errs.append(f"character_rig.hero_sources.{d}.attack[{idx}] missing on disk: {a_rel}")
            asocks = ds.get("attack_sockets", [])
            if len(asocks) != len(atk_list):
                errs.append(f"character_rig.hero_sources.{d}.attack_sockets len={len(asocks)} != attack len={len(atk_list)}")
            for idx, sk in enumerate(asocks):
                ax, ay = sk.get("x", -1), sk.get("y", -1)
                if not (isinstance(ax, int) and isinstance(ay, int) and 0 <= ax <= fw and 0 <= ay <= fh):
                    errs.append(f"character_rig.hero_sources.{d}.attack_sockets[{idx}]=({ax},{ay}) out of bounds {fw}x{fh}")

        ranged_list = ds.get("ranged", [])
        if ranged_list:
            max_ranged = max(max_ranged, len(ranged_list))
            for idx, r_rel in enumerate(ranged_list):
                if not r_rel or not (ROOT / r_rel).is_file():
                    errs.append(f"character_rig.hero_sources.{d}.ranged[{idx}] missing on disk: {r_rel}")
            rsocks = ds.get("ranged_sockets", [])
            if len(rsocks) != len(ranged_list):
                errs.append(f"character_rig.hero_sources.{d}.ranged_sockets len={len(rsocks)} != ranged len={len(ranged_list)}")
            for idx, sk in enumerate(rsocks):
                rx, ry = sk.get("x", -1), sk.get("y", -1)
                if not (isinstance(rx, int) and isinstance(ry, int) and 0 <= rx <= fw and 0 <= ry <= fh):
                    errs.append(f"character_rig.hero_sources.{d}.ranged_sockets[{idx}]=({rx},{ry}) out of bounds {fw}x{fh}")

        for sock_key in ("hand_socket", "hand_socket_left", "shoulder_socket", "shoulder_socket_left", "ranged_socket", "ranged_socket_left"):
            if sock_key.endswith("_left") and sock_key not in ds:
                continue
            sock = ds.get(sock_key, {})
            sx, sy = sock.get("x", -1), sock.get("y", -1)
            if not (isinstance(sx, int) and isinstance(sy, int) and 0 <= sx <= fw and 0 <= sy <= fh):
                errs.append(f"character_rig.hero_sources.{d}.{sock_key}=({sx},{sy}) out of bounds {fw}x{fh}")

    max_cols = idle_slots + max_walk + max_attack + max_ranged
    states = spec.get("states", {})
    for req in ("idle", "walk", "attack", "attack_ranged", "hurt"):
        if req not in states:
            errs.append(f"character_rig.states missing required state '{req}'")

    for name, st in states.items():
        frames = st.get("frames", [])
        if not frames:
            errs.append(f"character_rig.states.{name} must have >= 1 frame")
        if st.get("fps", 0) <= 0:
            errs.append(f"character_rig.states.{name}.fps must be > 0")
        for i, fr in enumerate(frames):
            col = fr.get("col", -1)
            if not isinstance(col, int) or not (0 <= col < max_cols):
                errs.append(f"character_rig.states.{name}.frames[{i}].col={col} out of bounds 0..{max_cols - 1}")

    weapons = spec.get("weapons", {})
    if not weapons:
        errs.append("character_rig.weapons must not be empty")
    for wid, w in weapons.items():
        ss = w.get("source_size", w.get("cell_size", 0))
        cs_out = w.get("compiled_size", 0)
        if not isinstance(cs_out, int) or not (8 <= cs_out <= ss):
            errs.append(f"character_rig.weapons.{wid}.compiled_size={cs_out} must be int in 8..{ss}")
        piv = w.get("pivot", {})
        px, py = piv.get("x", -1), piv.get("y", -1)
        if ss <= 0 or not (0 <= px <= ss and 0 <= py <= ss):
            errs.append(f"character_rig.weapons.{wid}.pivot=({px},{py}) out of source_size={ss}")
        muz = w.get("muzzle", {})
        mx, my = muz.get("x", -1), muz.get("y", -1)
        if not (0 <= mx <= ss and 0 <= my <= ss):
            errs.append(f"character_rig.weapons.{wid}.muzzle=({mx},{my}) out of source_size={ss}")
        ctype = w.get("consume_type")
        if ctype not in ("durability", "ammo"):
            errs.append(f"character_rig.weapons.{wid}.consume_type='{ctype}' must be 'durability' or 'ammo'")
        if w.get("consume_on") not in ("hit", "fire"):
            errs.append(f"character_rig.weapons.{wid}.consume_on='{w.get('consume_on')}' must be 'hit' or 'fire'")
        if ctype == "durability" and w.get("max_durability", 0) <= 0:
            errs.append(f"character_rig.weapons.{wid}.max_durability must be > 0")
        if ctype == "ammo" and w.get("initial_ammo", 0) <= 0:
            errs.append(f"character_rig.weapons.{wid}.initial_ammo must be > 0")
        src_rel = w.get("pixellab_source")
        if not src_rel or not (ROOT / src_rel).is_file():
            errs.append(f"character_rig.weapons.{wid}.pixellab_source missing on disk: {src_rel}")

    for tid, tinfo in spec.get("harvest_tools", {}).items():
        csz = tinfo.get("cell_size", 0)
        piv = tinfo.get("pivot", {})
        px, py = piv.get("x", -1), piv.get("y", -1)
        if not isinstance(csz, int) or csz <= 0 or not (0 <= px <= csz and 0 <= py <= csz):
            errs.append(f"character_rig.harvest_tools.{tid}.pivot=({px},{py}) out of cell_size={csz}")
    return errs


# -------------------- Deterministic Scene Layout Generator --------------------


def compile_scene(spec: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    rng = random.Random(spec["seed"])
    cx = spec["campfire"]["x"]
    cy = spec["campfire"]["y"]
    keepout = spec["campfire"]["keepout_radius"]
    rings = spec["fog_progression"]["rings"]

    nodes: list[dict[str, Any]] = []
    errors: list[str] = []
    inner_min = keepout + 18

    for ring in rings:
        day = ring["day"]
        outer_max = ring["radius"] - 18
        spacing = ring.get("min_spacing", 38)
        spawns = ring["spawns"]

        order: list[str] = []
        for kind in ("tree", "stone", "rich_ore"):
            order.extend([kind] * spawns.get(kind, 0))

        for kind in order:
            placed = False
            for _attempt in range(250):
                angle = rng.uniform(0.0, math.tau)
                u = rng.random()
                dist = math.sqrt(inner_min * inner_min + u * (outer_max * outer_max - inner_min * inner_min))
                nx = round(cx + math.cos(angle) * dist)
                ny = round(cy + math.sin(angle) * dist)
                if all((nx - existing["x"]) ** 2 + (ny - existing["y"]) ** 2 >= spacing * spacing for existing in nodes):
                    nodes.append(
                        {
                            "id": f"node_{len(nodes) + 1}",
                            "kind": kind,
                            "unlock_day": day,
                            "x": nx,
                            "y": ny,
                        }
                    )
                    placed = True
                    break
            if not placed:
                errors.append(f"Failed to place {kind} in day={day} ring within min_spacing={spacing}")

        inner_min = ring["radius"] + 16

    # Generate deterministic tile grid tags for visual richness
    grid_w = spec["world_size"] // spec["tile_size"]
    ts = spec["tile_size"]
    clear_r2 = spec["campfire"]["clearing_radius"] ** 2
    day2_r2 = rings[1]["radius"] ** 2
    tile_rows: list[list[int]] = []
    for ty in range(grid_w):
        row: list[int] = []
        py = ty * ts + ts // 2
        for tx in range(grid_w):
            px = tx * ts + ts // 2
            d2 = (px - cx) ** 2 + (py - cy) ** 2
            if d2 <= clear_r2:
                tile_id = 2  # warm clearing dirt
            elif d2 > day2_r2 and rng.random() < 0.72:
                tile_id = 3  # misty outer dark grass
            elif rng.random() < 0.18:
                tile_id = 1  # wildflower grass
            else:
                tile_id = 0  # lush grass
            row.append(tile_id)
        tile_rows.append(row)

    cf_info = spec.get("prop_sources", {}).get("campfire", {})
    cf_frames = cf_info.get("frames", 8)
    compiled = {
        "schema_version": 3,
        "world_size": spec["world_size"],
        "tile_size": ts,
        "prop_cell_size": spec.get("prop_cell_size", 64),
        "prop_cells": {
            "campfire_start": 0,
            "campfire_frames": cf_frames,
            "tree": cf_frames,
            "stone": cf_frames + 1,
            "rich_ore": cf_frames + 2,
            "workbench": cf_frames + 3,
            "wall": cf_frames + 4,
            "turret": cf_frames + 5,
            "brazier": cf_frames + 6,
            "anvil": cf_frames + 7,
        },
        "campfire": spec["campfire"],
        "workbench": spec.get("workbench", {"x": cx - 44, "y": cy - 12}),
        "campfire_anim": {
            "start_cell": 0,
            "frames": cf_frames,
            "fps": cf_info.get("fps", 10),
            "mode": spec.get("campfire_mode", "always_bright"),
        },
        "fog_progression": spec["fog_progression"],
        "lighting": spec["lighting"],
        "tile_rows": tile_rows,
        "nodes": nodes,
    }
    return compiled, errors


# -------------------- Pixel Art Generators --------------------


def build_tileset(tile_size: int) -> PixelCanvas:
    sheet = PixelCanvas(tile_size * 4, tile_size)
    rng = random.Random(101)

    # Tile 0: lush grass
    t0 = PixelCanvas(tile_size, tile_size, (45, 92, 54, 255))
    for y in range(tile_size):
        for x in range(tile_size):
            r = rng.random()
            if r < 0.14:
                t0.set_px(x, y, (58, 114, 66, 255))
            elif r < 0.24:
                t0.set_px(x, y, (36, 76, 44, 255))
    sheet.blit(t0, 0, 0)

    # Tile 1: wildflower grass
    t1 = PixelCanvas(tile_size, tile_size, (45, 92, 54, 255))
    t1.blit(t0, 0, 0)
    for fx, fy, col in [(4, 5, (250, 204, 21, 255)), (11, 10, (248, 250, 252, 255)), (7, 13, (251, 146, 60, 255))]:
        t1.set_px(fx, fy, col)
        t1.set_px(fx + 1, fy, col)
        t1.set_px(fx, fy + 1, (34, 139, 58, 255))
    sheet.blit(t1, tile_size, 0)

    # Tile 2: warm clearing dirt around campfire
    t2 = PixelCanvas(tile_size, tile_size, (92, 71, 52, 255))
    for y in range(tile_size):
        for x in range(tile_size):
            r = rng.random()
            if r < 0.18:
                t2.set_px(x, y, (108, 84, 62, 255))
            elif r < 0.28:
                t2.set_px(x, y, (78, 59, 43, 255))
    sheet.blit(t2, tile_size * 2, 0)

    # Tile 3: outer misty dark grass
    t3 = PixelCanvas(tile_size, tile_size, (30, 58, 46, 255))
    for y in range(tile_size):
        for x in range(tile_size):
            r = rng.random()
            if r < 0.16:
                t3.set_px(x, y, (23, 46, 37, 255))
            elif r < 0.26:
                t3.set_px(x, y, (42, 74, 58, 255))
    sheet.blit(t3, tile_size * 3, 0)
    return sheet


def _blit_bottom_centered(sheet: PixelCanvas, cell_idx: int, cs: int, item: PixelCanvas, foot_y: int = 61) -> None:
    dx = cell_idx * cs + (cs - item.width) // 2
    dy = foot_y - item.height
    sheet.blit(item, dx, dy)


def build_wall_sprite() -> PixelCanvas:
    """一段可横向重复的木石围墙（48x42）。

    造型与配色取自 PixelLab 新围墙素材的 16 张碎片：石基座 + 四块尖顶木板 +
    横向铁条压边 + 两端带铁箍的木柱，左上受光、1px 深色描边。
    """
    outline = (26, 23, 20, 255)
    wood_d = (92, 58, 28, 255)
    wood_m = (139, 90, 43, 255)
    wood_l = (176, 128, 80, 255)
    stone_d = (58, 65, 80, 255)
    stone_m = (90, 100, 114, 255)
    stone_l = (140, 151, 166, 255)
    iron_d = (38, 36, 34, 255)
    iron_m = (70, 66, 62, 255)
    iron_l = (104, 100, 94, 255)
    nail = (214, 214, 214, 255)

    c = PixelCanvas(48, 42)

    # ---- 底部石基：两排错缝石块 ----
    c.rect(0, 28, 48, 14, outline)
    c.rect(1, 29, 46, 12, stone_m)
    for row_y, row_h in ((29, 6), (35, 6)):
        c.rect(1, row_y, 46, 1, stone_d)  # 顶部灰浆线
        shift = 0 if row_y == 29 else 4
        x = 1 + shift
        while x < 47:
            c.rect(x, row_y + 1, 1, row_h - 1, stone_d)  # 竖缝
            c.rect(x + 1, row_y + 1, 6, 1, stone_l)      # 石块高光
            c.rect(x + 1, row_y + row_h - 1, 6, 1, stone_d)
            x += 8
    c.rect(2, 36, 10, 1, stone_l)
    c.rect(28, 30, 9, 1, stone_l)

    # ---- 四块木板（平顶 + 亮边，48px 下比三角尖顶更干净） ----
    c.rect(7, 4, 34, 26, outline)
    for i, px in enumerate((8, 16, 24, 32)):
        c.rect(px, 5, 8, 24, wood_m)
        c.rect(px, 5, 8, 2, wood_l if i % 2 == 0 else wood_m)  # 板头受光
        c.rect(px, 7, 1, 22, wood_l)        # 左侧受光
        c.rect(px + 7, 5, 1, 24, wood_d)    # 板缝
        c.rect(px + 3, 10, 1, 14, wood_d)   # 木纹
        c.set_px(px + 2, 24, wood_d)        # 钉孔
        c.set_px(px + 5, 27, wood_d)

    # ---- 横向铁条（压住木板） ----
    c.rect(7, 13, 34, 4, outline)
    c.rect(8, 14, 32, 2, iron_m)
    c.rect(8, 14, 32, 1, iron_l)
    for x in (12, 22, 32):
        c.set_px(x, 15, iron_d)

    # ---- 两端木柱（斜切顶 + 铁钉 + 两道铁箍） ----
    for px in (1, 41):
        c.rect(px, 4, 6, 38, outline)
        c.rect(px + 1, 5, 4, 36, wood_m)
        c.rect(px + 1, 5, 1, 36, wood_l)
        c.rect(px + 4, 5, 1, 36, wood_d)
        c.rect(px + 1, 5, 3, 2, wood_l)
        c.set_px(px + 3, 6, nail)
        for by in (16, 26):
            c.rect(px, by, 6, 3, outline)
            c.rect(px + 1, by, 4, 2, iron_m)
            c.rect(px + 1, by, 4, 1, iron_l)
            c.set_px(px + 2, by + 1, iron_d)

    return c

def build_props(scene_spec: dict[str, Any]) -> PixelCanvas:
    cs = scene_spec.get("prop_cell_size", 64)
    psrc = scene_spec["prop_sources"]
    cf_info = psrc["campfire"]
    cf_count = cf_info.get("frames", 8)
    sheet = PixelCanvas(cs * (cf_count + 8), cs)

    # Cells 0..7: Real 8-frame transparent campfire burning strip with shared union bbox alignment
    cf_path = ROOT / cf_info["source"]
    cf_frames = slice_horizontal_strip(decode_png_to_canvas(cf_path), cf_count, cf_path)
    ux0, uy0, ux1, uy1 = cf_frames[0].width, cf_frames[0].height, -1, -1
    for fr in cf_frames:
        for y in range(fr.height):
            for x in range(fr.width):
                if fr.buf[(y * fr.width + x) * 4 + 3] > 16:
                    if x < ux0: ux0 = x
                    if y < uy0: uy0 = y
                    if x > ux1: ux1 = x
                    if y > uy1: uy1 = y
    uw, uh = ux1 - ux0 + 1, uy1 - uy0 + 1
    cf_scale = cf_info["target_size"] / max(uw, uh)
    ctw, cth = max(1, round(uw * cf_scale)), max(1, round(uh * cf_scale))
    for fidx, fr in enumerate(cf_frames):
        cropped = PixelCanvas(uw, uh)
        for y in range(uh):
            s_off = ((uy0 + y) * fr.width + ux0) * 4
            d_off = y * uw * 4
            cropped.buf[d_off : d_off + uw * 4] = fr.buf[s_off : s_off + uw * 4]
        _blit_bottom_centered(sheet, fidx, cs, downsample_pixel_art(cropped, ctw, cth))

    # Cells 8..11: Pine Tree, Stone Ore, Rich Iron/Ember Ore, Workbench
    for cell_idx, key in [
        (cf_count, "pine_tree"),
        (cf_count + 1, "stone_ore"),
        (cf_count + 2, "rich_ore"),
        (cf_count + 3, "workbench"),
    ]:
        info = psrc[key]
        sprite = downsample_prop_fit(ROOT / info["source"], info["target_size"])
        _blit_bottom_centered(sheet, cell_idx, cs, sprite)

    # Cell 12: Wall — 木石围墙（48x42），造型与配色取自 PixelLab 新围墙素材的碎片
    _blit_bottom_centered(sheet, cf_count + 4, cs, build_wall_sprite())
    # Cell 13: Turret (production asset from assets/pixellab/props/turret.png, transparent bg)
    turret_info = psrc["turret"]
    turret_sprite = downsample_prop_fit(ROOT / turret_info["source"], turret_info["target_size"])
    _blit_bottom_centered(sheet, cf_count + 5, cs, turret_sprite)

    # Cell 14: Warmth Brazier (from assets/pixellab/props/brazier.png)
    bra_info = psrc["brazier"]
    bra_sprite = downsample_prop_fit(ROOT / bra_info["source"], bra_info["target_size"])
    _blit_bottom_centered(sheet, cf_count + 6, cs, bra_sprite)
    # Cell 15: Anvil (production asset from assets/pixellab/props/anvil.png, transparent bg)
    anvil_info = psrc["anvil"]
    anvil_sprite = downsample_prop_fit(ROOT / anvil_info["source"], anvil_info["target_size"])
    _blit_bottom_centered(sheet, cf_count + 7, cs, anvil_sprite)

    return sheet


def build_hero_spritesheet(rig: dict[str, Any]) -> PixelCanvas:
    """Pack PixelLab 4-direction idle (0..7), walk (8..15), melee swing (16..24), and ranged aiming (25..29)."""
    fw, fh = rig["frame_width"], rig["frame_height"]
    dirs = rig["directions"]
    hero_sources = rig["hero_sources"]
    idle_slots = max(hero_sources[d].get("idle_sheet", {}).get("frames", 1) for d in dirs)
    max_walk = max(len(hero_sources[d]["walk"]) for d in dirs)
    max_attack = max(len(hero_sources[d].get("attack", [])) for d in dirs)
    max_ranged = max(len(hero_sources[d].get("ranged", [])) for d in dirs)
    sheet = PixelCanvas(fw * (idle_slots + max_walk + max_attack + max_ranged), fh * len(dirs))

    for d in dirs:
        dspec = hero_sources[d]
        row = dspec["row"]

        idle_sheet = dspec.get("idle_sheet")
        if idle_sheet:
            strip_path = ROOT / idle_sheet["path"]
            strip_canvas = decode_png_to_canvas(strip_path)
            idle_frames = slice_horizontal_strip(strip_canvas, idle_sheet["frames"], strip_path)
        else:
            idle_frames = [decode_png_to_canvas(ROOT / dspec["idle"])]

        for col_idx in range(idle_slots):
            fr = idle_frames[col_idx % len(idle_frames)]
            sheet.blit(
                fr,
                col_idx * fw + (fw - fr.width) // 2,
                row * fh + (fh - fr.height) // 2,
            )

        for idx, walk_rel in enumerate(dspec["walk"]):
            col_idx = idle_slots + idx
            w_img = decode_png_to_canvas(ROOT / walk_rel)
            sheet.blit(
                w_img,
                col_idx * fw + (fw - w_img.width) // 2,
                row * fh + (fh - w_img.height) // 2,
            )

        for idx, atk_rel in enumerate(dspec.get("attack", [])):
            col_idx = idle_slots + max_walk + idx
            a_img = decode_png_to_canvas(ROOT / atk_rel)
            sheet.blit(
                a_img,
                col_idx * fw + (fw - a_img.width) // 2,
                row * fh + (fh - a_img.height) // 2,
            )

        for idx, rng_rel in enumerate(dspec.get("ranged", [])):
            col_idx = idle_slots + max_walk + max_attack + idx
            r_img = decode_png_to_canvas(ROOT / rng_rel)
            sheet.blit(
                r_img,
                col_idx * fw + (fw - r_img.width) // 2,
                row * fh + (fh - r_img.height) // 2,
            )
    return sheet


def build_vfx_slash() -> PixelCanvas:
    """3-frame 32x32 crisp white-silver crescent blade slash VFX."""
    cs = 32
    sheet = PixelCanvas(cs * 3, cs)
    angles_per_frame = [
        (-1.15, -0.10, (226, 232, 240, 220), (255, 255, 255, 255)),
        (-0.85,  0.75, (203, 213, 225, 235), (255, 255, 255, 255)),
        ( 0.05,  1.15, (148, 163, 184, 190), (241, 245, 249, 235)),
    ]
    cx, cy = 8, 16
    for idx, (a0, a1, outer_col, inner_col) in enumerate(angles_per_frame):
        f = PixelCanvas(cs, cs)
        steps = 64
        for s in range(steps + 1):
            t = s / steps
            ang = a0 + (a1 - a0) * t
            thickness = 3.2 if idx == 1 else 2.4
            for r_off in (-thickness, -1.2, 0.0, 1.2):
                rad = 18.0 + r_off
                px = round(cx + math.cos(ang) * rad)
                py = round(cy + math.sin(ang) * rad)
                col = inner_col if abs(r_off) < 1.3 and 0.15 < t < 0.92 else outer_col
                f.set_px(px, py, col)
        # Steel glint sparks along arc
        mid_ang = (a0 + a1) * 0.5
        sx = round(cx + math.cos(mid_ang) * 21)
        sy = round(cy + math.sin(mid_ang) * 21)
        f.set_px(sx, sy, (255, 255, 255, 255))
        f.set_px(sx + 1, sy - 1, (186, 230, 253, 220))
        sheet.blit(f, idx * cs, 0)
    return sheet


def build_projectiles() -> PixelCanvas:
    """4 projectile cells (16x16 each): 0=cyan bolt, 1=ember shell, 2=turret arrow, 3=enemy dark orb."""
    cs = 16
    sheet = PixelCanvas(cs * 4, cs)

    # Cell 0: Crisp Cyan Lightning Bolt (for Lv.2 Crossbow, 1:1 hero pixel scale)
    p0 = PixelCanvas(cs, cs)
    p0.rect(2, 7, 9, 2, (14, 165, 233, 255))
    p0.rect(4, 7, 8, 2, (103, 232, 249, 255))
    p0.rect(11, 6, 3, 4, (224, 242, 254, 255))
    p0.rect(12, 7, 3, 2, (255, 255, 255, 255))
    p0.line(1, 5, 3, 7, (56, 189, 248, 255))
    p0.line(1, 10, 3, 8, (56, 189, 248, 255))
    sheet.blit(p0, 0, 0)

    # Cell 1: Crisp Ember Fire Shell (for Lv.3 Sun Cannon)
    p1 = PixelCanvas(cs, cs)
    p1.circle(9, 8, 3.8, (234, 88, 12, 255))
    p1.circle(10, 8, 2.6, (249, 115, 22, 255))
    p1.circle(11, 8, 1.4, (254, 240, 138, 255))
    p1.rect(2, 7, 4, 2, (251, 146, 60, 220))
    p1.set_px(1, 6, (253, 224, 71, 210))
    p1.set_px(2, 9, (253, 224, 71, 210))
    sheet.blit(p1, cs, 0)

    # Cell 2: Wooden Turret Arrow
    p2 = PixelCanvas(cs, cs)
    p2.rect(3, 7, 8, 2, (161, 98, 7, 255))
    p2.rect(11, 6, 3, 4, (226, 232, 240, 255))
    p2.set_px(14, 7, (255, 255, 255, 255))
    p2.set_px(14, 8, (255, 255, 255, 255))
    p2.rect(2, 5, 2, 2, (239, 68, 68, 255))
    p2.rect(2, 9, 2, 2, (239, 68, 68, 255))
    sheet.blit(p2, cs * 2, 0)

    # Cell 3: Enemy Dark-Violet Venom/Sonic Orb (for Bat & Boss ranged attacks)
    p3 = PixelCanvas(cs, cs)
    p3.circle(8, 8, 4.4, (88, 28, 135, 255))
    p3.circle(8, 8, 3.2, (168, 85, 247, 255))
    p3.circle(8, 8, 1.6, (245, 208, 254, 255))
    p3.set_px(3, 8, (192, 132, 252, 220))
    p3.set_px(4, 6, (192, 132, 252, 200))
    p3.set_px(4, 10, (192, 132, 252, 200))
    sheet.blit(p3, cs * 3, 0)
    return sheet


def build_vfx_hit() -> PixelCanvas:
    """3 impact burst cells (24x24): 0=cyan electric, 1=ember explosion, 2=steel blade spark."""
    cs = 24
    sheet = PixelCanvas(cs * 3, cs)

    palettes = [
        ((56, 189, 248, 240), (224, 242, 254, 255)),   # 0: cyan bolt impact
        ((234, 88, 12, 240), (254, 240, 138, 255)),    # 1: ember blast
        ((203, 213, 225, 235), (255, 255, 255, 255)),  # 2: white steel hit
    ]
    for idx, (outer, core) in enumerate(palettes):
        c = PixelCanvas(cs, cs)
        c.circle(12, 12, 5.5, outer)
        c.circle(12, 12, 2.8, core)
        for dx, dy in [(-8, -6), (8, -6), (-8, 6), (8, 6), (0, -9), (0, 9), (-9, 0), (9, 0)]:
            c.line(12 + dx // 2, 12 + dy // 2, 12 + dx, 12 + dy, outer)
            c.set_px(12 + dx, 12 + dy, core)
        sheet.blit(c, idx * cs, 0)
    return sheet


def build_enemies() -> PixelCanvas:
    """Pack 4 enemy rows (24x24 cells, 5 cols): 0=Slime, 1=Stalker, 2=Boss, 3=Bat (5 frames from Bat.png)."""
    cs = 24
    sheet = PixelCanvas(cs * 5, cs * 4)

    # Row 0: Night Slime / Row 1: Shadow Wolf — 5-frame strips from art (24x24 each, A/B/A/B/A)
    # (row, file, scale_x, scale_y) —— 统一按 5 帧联合包围盒缩放，保住帧间高度差
    # 史莱姆：整体缩小 + 横向多收一点 → 更圆；影狼：整体缩小 + 横向收窄 → 更瘦
    enemy_art = (
        (0, "slime.png", 0.55, 0.72),
        (1, "wolf.png", 0.58, 0.75),
    )
    for row_idx, fname, sx, sy in enemy_art:
        p_strip = ROOT / "assets" / "pixellab" / "enemies" / fname
        frames = slice_horizontal_strip(decode_png_to_canvas(p_strip), 5, p_strip)
        ux0, uy0, ux1, uy1 = frames[0].width, frames[0].height, -1, -1
        for fr in frames:
            for y in range(fr.height):
                for x in range(fr.width):
                    if fr.buf[(y * fr.width + x) * 4 + 3] > 16:
                        if x < ux0: ux0 = x
                        if y < uy0: uy0 = y
                        if x > ux1: ux1 = x
                        if y > uy1: uy1 = y
        uw, uh = ux1 - ux0 + 1, uy1 - uy0 + 1
        tw, th = max(1, round(uw * sx)), max(1, round(uh * sy))
        for col, fr in enumerate(frames):
            cropped = PixelCanvas(uw, uh)
            for y in range(uh):
                s_off = ((uy0 + y) * fr.width + ux0) * 4
                d_off = y * uw * 4
                cropped.buf[d_off : d_off + uw * 4] = fr.buf[s_off : s_off + uw * 4]
            scaled = downsample_pixel_art(cropped, tw, th)
            # 水平居中、底部对齐（脚底站在 y 轴上）
            sheet.blit(scaled, col * cs + (cs - tw) // 2, cs * row_idx + (cs - th))
    # Row 2: Elite Night Boss (2-frame loop tiled across 5 cols)
    for col in range(5):
        c = PixelCanvas(cs, cs)
        dy = -1 if (col % 2) == 1 else 0
        c.rect(6, 7 + dy, 12, 13, (30, 27, 75, 255))
        c.rect(8, 3 + dy, 2, 4, (249, 115, 22, 255))
        c.rect(14, 3 + dy, 2, 4, (249, 115, 22, 255))
        c.circle(12, 13 + dy, 3.0, (249, 115, 22, 255))
        c.set_px(9, 9 + dy, (254, 240, 138, 255))
        c.set_px(15, 9 + dy, (254, 240, 138, 255))
        sheet.blit(c, col * cs, cs * 2)

    # Row 3: Flying Night Bat (5 frames from assets/pixellab/enemies/bat.png, 16x24 centered in 24x24)
    bat_path = ROOT / "assets" / "pixellab" / "enemies" / "bat.png"
    bat_frames = slice_horizontal_strip(decode_png_to_canvas(bat_path), 5, bat_path)
    for col, bf in enumerate(bat_frames):
        sheet.blit(bf, col * cs + (cs - bf.width) // 2, cs * 3 + (cs - bf.height) // 2)

    return sheet


def build_harvest_tools() -> PixelCanvas:
    """2 harvest tools (28x28 each, horizontal right-facing, grip pivot (6,15)): 0=axe, 1=pickaxe."""
    cs = 28
    sheet = PixelCanvas(cs * 2, cs)
    outline = (28, 20, 18, 255)
    wood_dark = (96, 58, 30, 255)
    wood_mid = (138, 86, 46, 255)
    wood_hi = (176, 118, 66, 255)
    iron_dark = (71, 85, 105, 255)
    iron_mid = (148, 163, 184, 255)
    iron_hi = (226, 232, 240, 255)

    # Cell 0: Pixel Lumberjack Axe (tapered bearded crescent blade)
    axe = PixelCanvas(cs, cs)
    axe.rect(3, 13, 20, 5, outline)
    axe.rect(4, 14, 18, 3, wood_mid)
    axe.rect(5, 14, 16, 1, wood_hi)
    axe.rect(4, 16, 18, 1, wood_dark)
    axe.rect(3, 13, 2, 5, iron_dark)
    axe.rect(17, 11, 5, 6, iron_dark)
    axe.rect(17, 7, 7, 5, outline)
    axe.rect(18, 6, 5, 2, outline)
    axe.rect(20, 12, 4, 6, outline)
    axe.rect(18, 7, 4, 5, iron_mid)
    axe.rect(21, 11, 2, 5, iron_mid)
    axe.rect(22, 8, 1, 9, iron_hi)
    axe.set_px(23, 8, outline)
    axe.set_px(23, 17, outline)
    sheet.blit(axe, 0, 0)

    # Cell 1: Pixel Mining Pickaxe (smooth curved crescent head)
    pick = PixelCanvas(cs, cs)
    pick.rect(3, 13, 20, 5, outline)
    pick.rect(4, 14, 18, 3, wood_mid)
    pick.rect(5, 14, 16, 1, wood_hi)
    pick.rect(4, 16, 18, 1, wood_dark)
    pick.rect(3, 13, 2, 5, iron_dark)
    pick.rect(19, 12, 4, 7, outline)
    pick.rect(20, 13, 2, 5, iron_dark)
    pick.rect(19, 8, 3, 5, outline)
    pick.rect(18, 6, 3, 4, outline)
    pick.rect(16, 5, 3, 3, outline)
    pick.rect(20, 8, 1, 4, iron_mid)
    pick.rect(19, 7, 1, 3, iron_mid)
    pick.rect(17, 6, 2, 1, iron_hi)
    pick.set_px(15, 6, iron_hi)
    pick.rect(19, 18, 3, 5, outline)
    pick.rect(18, 21, 3, 4, outline)
    pick.rect(16, 23, 3, 3, outline)
    pick.rect(20, 19, 1, 4, iron_mid)
    pick.rect(19, 21, 1, 3, iron_mid)
    pick.rect(17, 24, 2, 1, iron_hi)
    pick.set_px(15, 24, iron_hi)
    sheet.blit(pick, cs, 0)
    return sheet


def build_hud_clock_bezel() -> PixelCanvas:
    """Load forged-iron & ember clock/minimap bezel (128x128 RGBA)."""
    src = decode_png_to_canvas(ROOT / "assets" / "pixellab" / "ui" / "clock_bezel.png")
    if src.width != 128 or src.height != 128:
        return downsample_pixel_art(src, 128, 128)
    return src


def build_hud_clock_icons() -> PixelCanvas:
    """3x 64x64 HUD clock phase icons: 0=day, 1=dusk, 2=night."""
    sheet = PixelCanvas(64 * 3, 64)
    names = ("clock_day.png", "clock_dusk.png", "clock_night.png")
    for idx, fname in enumerate(names):
        icon = decode_png_to_canvas(ROOT / "assets" / "pixellab" / "ui" / fname)
        if icon.width != 64 or icon.height != 64:
            icon = downsample_pixel_art(icon, 64, 64)
        sheet.blit(icon, idx * 64, 0)
    return sheet


def build_icons() -> PixelCanvas:
    """7 unified 16x16 UI & drop icons: wood, stone, rich_ore, bolt, ember_shell, heart, durability."""
    cs = 16
    sheet = PixelCanvas(cs * 7, cs)
    ol = (24, 20, 20, 255)

    # 0: Wood logs
    w = PixelCanvas(cs, cs)
    w.rect(2, 6, 11, 6, ol)
    w.rect(3, 7, 9, 4, (138, 86, 46, 255))
    w.rect(4, 7, 7, 1, (176, 118, 66, 255))
    w.rect(10, 7, 2, 4, (228, 188, 132, 255))
    w.rect(4, 3, 10, 5, ol)
    w.rect(5, 4, 8, 3, (156, 100, 54, 255))
    w.rect(11, 4, 2, 3, (238, 204, 152, 255))
    sheet.blit(w, 0, 0)

    # 1: Stone chunk
    s = PixelCanvas(cs, cs)
    s.circle(8, 9, 5.5, ol)
    s.circle(8, 9, 4.3, (100, 116, 139, 255))
    s.circle(7, 7, 2.8, (148, 163, 184, 255))
    s.rect(6, 6, 3, 1, (203, 213, 225, 255))
    s.rect(5, 11, 3, 2, (77, 124, 15, 255))
    sheet.blit(s, cs, 0)

    # 2: Rich Ember Ore
    ro = PixelCanvas(cs, cs)
    ro.circle(8, 8, 5.8, ol)
    ro.circle(8, 8, 4.5, (30, 41, 59, 255))
    ro.circle(7, 7, 2.8, (51, 65, 85, 255))
    for px, py in [(6, 7), (7, 8), (8, 8), (9, 6), (9, 9), (10, 10)]:
        ro.set_px(px, py, (249, 115, 22, 255))
    ro.set_px(7, 8, (253, 224, 71, 255))
    ro.set_px(9, 6, (253, 224, 71, 255))
    sheet.blit(ro, cs * 2, 0)

    # 3: Cyan Lightning Bolt icon
    b = PixelCanvas(cs, cs)
    b.line(3, 12, 12, 3, ol)
    b.line(4, 13, 13, 4, ol)
    b.line(3, 12, 11, 4, (14, 165, 233, 255))
    b.line(4, 11, 12, 3, (103, 232, 249, 255))
    b.rect(10, 3, 3, 3, (224, 242, 254, 255))
    b.set_px(12, 3, (255, 255, 255, 255))
    sheet.blit(b, cs * 3, 0)

    # 4: Ember Shell icon
    es = PixelCanvas(cs, cs)
    es.circle(9, 7, 4.8, ol)
    es.circle(9, 7, 3.6, (234, 88, 12, 255))
    es.circle(9, 7, 2.2, (249, 115, 22, 255))
    es.circle(10, 6, 1.2, (254, 240, 138, 255))
    es.rect(3, 9, 4, 4, ol)
    es.rect(4, 10, 2, 2, (202, 138, 4, 255))
    sheet.blit(es, cs * 4, 0)

    # 5: Heart icon
    ht = PixelCanvas(cs, cs)
    ht.circle(5, 6, 3.2, ol)
    ht.circle(10, 6, 3.2, ol)
    ht.rect(4, 6, 8, 4, ol)
    ht.rect(5, 9, 6, 3, ol)
    ht.rect(6, 11, 4, 2, ol)
    ht.circle(5, 6, 2.2, (220, 38, 38, 255))
    ht.circle(10, 6, 2.2, (220, 38, 38, 255))
    ht.rect(4, 6, 8, 3, (239, 68, 68, 255))
    ht.rect(5, 9, 6, 2, (239, 68, 68, 255))
    ht.rect(7, 11, 2, 1, (220, 38, 38, 255))
    ht.set_px(4, 5, (254, 226, 226, 255))
    sheet.blit(ht, cs * 5, 0)

    # 6: Anvil / Durability icon
    du = PixelCanvas(cs, cs)
    du.rect(2, 4, 12, 4, ol)
    du.rect(3, 5, 10, 2, (148, 163, 184, 255))
    du.rect(4, 5, 6, 1, (226, 232, 240, 255))
    du.rect(5, 8, 6, 3, ol)
    du.rect(6, 8, 4, 3, (100, 116, 139, 255))
    du.rect(3, 11, 10, 3, ol)
    du.rect(4, 12, 8, 1, (148, 163, 184, 255))
    sheet.blit(du, cs * 6, 0)

    return sheet


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build_all() -> int:
    configure_stdio()
    scene_path = CONFIG_DIR / "scene_spec.json"
    rig_path = CONFIG_DIR / "character_rig.json"

    scene_spec = json.loads(scene_path.read_text(encoding="utf-8"))
    rig_spec = json.loads(rig_path.read_text(encoding="utf-8"))

    errors = validate_scene_spec(scene_spec) + validate_rig_spec(rig_spec)
    compiled_scene, placement_errors = compile_scene(scene_spec)
    errors.extend(placement_errors)

    if errors:
        for err in errors:
            print(f"[VALIDATION ERROR] {err}")
        return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    hero_sheet = build_hero_spritesheet(rig_spec)
    png_targets = {
        "tileset.png": build_tileset(scene_spec["tile_size"]),
        "props.png": build_props(scene_spec),
        "hero_spritesheet.png": hero_sheet,
        "enemies.png": build_enemies(),
        "vfx_slash.png": build_vfx_slash(),
        "projectiles.png": build_projectiles(),
        "vfx_hit.png": build_vfx_hit(),
        "tools_harvest.png": build_harvest_tools(),
        "icons.png": build_icons(),
        "hud_clock_bezel.png": build_hud_clock_bezel(),
        "hud_clock_icons.png": build_hud_clock_icons(),
    }
    generated_files = list(png_targets.keys())
    for fname, canvas in png_targets.items():
        canvas.write_png(OUT_DIR / fname)

    # Downsample PixelLab 256x256 weapons to 1:1 hero pixel resolution deterministically
    compiled_rig = copy.deepcopy(rig_spec)

    def _scale_pt(pt: dict[str, int], src_sz: int, dst_sz: int) -> dict[str, int]:
        return {
            "x": max(0, min(dst_sz - 1, round(pt["x"] * dst_sz / src_sz))),
            "y": max(0, min(dst_sz - 1, round(pt["y"] * dst_sz / src_sz))),
        }

    for wid, w in compiled_rig["weapons"].items():
        src = ROOT / w["pixellab_source"]
        dst_name = w["source_file"]
        src_sz = w["source_size"]
        dst_sz = w["compiled_size"]
        src_canvas = decode_png_to_canvas(src)
        down_canvas = downsample_pixel_art(src_canvas, dst_sz, dst_sz)
        down_canvas.write_png(OUT_DIR / dst_name)
        generated_files.append(dst_name)

        w["compiled_pivot"] = _scale_pt(w["pivot"], src_sz, dst_sz)
        w["compiled_muzzle"] = _scale_pt(w["muzzle"], src_sz, dst_sz)
        w["compiled_grip_hands"] = [_scale_pt(pt, src_sz, dst_sz) for pt in w.get("grip_hands", [w["pivot"]])]

    scene_out = OUT_DIR / "scene_compiled.json"
    rig_out = OUT_DIR / "rig_compiled.json"
    scene_out.write_text(json.dumps(compiled_scene, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    rig_out.write_text(json.dumps(compiled_rig, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")

    dirs = rig_spec["directions"]
    hero_sources = rig_spec["hero_sources"]
    idle_slots = max(hero_sources[d].get("idle_sheet", {}).get("frames", 1) for d in dirs)
    max_walk = max(len(hero_sources[d]["walk"]) for d in dirs)
    max_attack = max(len(hero_sources[d].get("attack", [])) for d in dirs)
    max_ranged = max(len(hero_sources[d].get("ranged", [])) for d in dirs)
    hero_frames = sum(
        hero_sources[d].get("idle_sheet", {}).get("frames", 1)
        + len(hero_sources[d]["walk"])
        + len(hero_sources[d].get("attack", []))
        + len(hero_sources[d].get("ranged", []))
        for d in dirs
    )
    atlas_cells = len(dirs) * (idle_slots + max_walk + max_attack + max_ranged)
    manifest = {
        "schema_version": 3,
        "counts": {
            "rings": len(compiled_scene["fog_progression"]["rings"]),
            "nodes": len(compiled_scene["nodes"]),
            "directions": len(dirs),
            "hero_frames": hero_frames,
            "atlas_cells": atlas_cells,
            "animation_states": len(rig_spec["states"]),
            "weapons": len(rig_spec["weapons"]),
        },
        "source_sha256": {
            "scene_spec.json": _sha256(scene_path),
            "character_rig.json": _sha256(rig_path),
        },
        "asset_sha256": {fname: _sha256(OUT_DIR / fname) for fname in sorted(set(generated_files))},
    }
    manifest_out = OUT_DIR / "manifest.json"
    manifest_out.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")

    # Also write JS bundle so file:// double-click previews work without fetch() CORS blocks
    bundle = {"scene": compiled_scene, "rig": compiled_rig, "manifest": manifest}
    js_bundle = "window.EMBERCRAFT_ASSETS = " + json.dumps(bundle, ensure_ascii=False, indent=2) + ";\n"
    (OUT_DIR / "compiled_data.js").write_text(js_bundle, encoding="utf-8", newline="\n")

    print(
        f"[BUILD OK] Compiled {len(compiled_scene['nodes'])} scene nodes across "
        f"{len(compiled_scene['fog_progression']['rings'])} day rings, "
        f"{hero_frames} 4-dir hero frames, {len(rig_spec['weapons'])} weapons -> assets/generated/"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(build_all())
