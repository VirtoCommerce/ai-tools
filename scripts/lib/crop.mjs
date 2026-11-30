#!/usr/bin/env node
/**
 * crop — crop a screenshot to the region a step names and paint over anything that must not be shown
 * (a third-party trademark, a customer datum). Dependency-free. Boxes are [x,y,w,h] in the SOURCE image's
 * pixels; masks are given in source pixels too and are applied BEFORE the crop, so a mask can never be
 * cropped away by accident.
 *
 *   npm run crop -- --in frame.png --out step.png [--crop x,y,w,h] [--mask x,y,w,h]... [--color 208,208,208] [--fill solid|edge]
 *   --fill edge: each masked row takes the colour of the pixel left of the box (a bar keeps its colour)
 */
import "./sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import { readFileSync, writeFileSync } from "node:fs";
import { decodePng } from "./make-gif.mjs";
import { encodePng } from "./contact-sheet.mjs";

// Boxes come from getBoundingClientRect, so they are fractional. Snap each to whole pixels OUTWARD (floor the
// near edge, ceil the far one): a mask only ever grows, never shrinks off the thing it hides, and every pixel
// index stays an integer — a fractional index into a Uint8Array is a silent no-op, so an unsnapped mask paints nothing.
const snap = ([x, y, w, h]) => { const x0 = Math.floor(x), y0 = Math.floor(y); return [x0, y0, Math.ceil(x + w) - x0, Math.ceil(y + h) - y0]; };

export function cropMask(img, { crop, masks = [], color = [208, 208, 208], fill = "solid" } = {}) {
  const rgb = Uint8Array.from(img.rgb);
  for (const [mx, my, mw, mh] of masks.map(snap)) {
    for (let y = Math.max(0, my); y < Math.min(img.height, my + mh); y++) {
      // edge: each row takes the colour of the pixel just left of the box (right of it at the image edge), so a bar keeps its colour
      const ex = mx > 0 ? mx - 1 : Math.min(img.width - 1, mx + mw), e = (y * img.width + ex) * 3;
      const c = fill === "edge" ? [img.rgb[e], img.rgb[e + 1], img.rgb[e + 2]] : color;
      for (let x = Math.max(0, mx); x < Math.min(img.width, mx + mw); x++) { const i = (y * img.width + x) * 3; rgb[i] = c[0]; rgb[i + 1] = c[1]; rgb[i + 2] = c[2]; }
    }
  }
  const raw = crop || [0, 0, img.width, img.height];
  if (raw[0] < 0 || raw[1] < 0 || raw[0] + raw[2] > img.width || raw[1] + raw[3] > img.height) throw new Error(`crop ${raw.join(",")} is outside ${img.width}x${img.height}`);
  const [cx, cy, cw, ch] = snap(raw); // checked before snapping; the image size is whole, so the snapped box stays inside
  const out = new Uint8Array(cw * ch * 3);
  for (let y = 0; y < ch; y++) rgb.subarray(((cy + y) * img.width + cx) * 3, ((cy + y) * img.width + cx + cw) * 3).forEach((v, k) => { out[y * cw * 3 + k] = v; });
  return { width: cw, height: ch, rgb: out };
}

if (process.argv[1]?.endsWith("crop.mjs")) {
  try {
    const a = process.argv.slice(2); let inp, out, crop, color, fill; const masks = [];
    const box = (s) => { const b = s.split(",").map(Number); if (b.length !== 4 || b.some(Number.isNaN)) throw new Error(`bad box ${s}`); return b; };
    for (let i = 0; i < a.length; i++) { if (a[i] === "--in") inp = a[++i]; else if (a[i] === "--out") out = a[++i]; else if (a[i] === "--crop") crop = box(a[++i]); else if (a[i] === "--mask") masks.push(box(a[++i])); else if (a[i] === "--color") color = a[++i].split(",").map(Number); else if (a[i] === "--fill") { fill = a[++i]; if (fill !== "solid" && fill !== "edge") throw new Error("--fill must be solid|edge"); } else throw new Error(`unknown arg ${a[i]}`); }
    if (!inp || !out) throw new Error("usage: --in frame.png --out step.png [--crop x,y,w,h] [--mask x,y,w,h]...");
    const r = cropMask(decodePng(readFileSync(inp)), { crop, masks, color, fill });
    writeFileSync(out, encodePng(r.width, r.height, r.rgb));
    console.log(`[crop] ${out} — ${r.width}x${r.height}, ${masks.length} mask(s)`);
  } catch (e) { console.error(`[crop] ${e.message}`); process.exit(1); }
}
