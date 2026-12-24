// plugins/vc-fix/skills/qa-report/lib/image-size.mjs — the pixel size of a screenshot, read from its own header.
//
// Why: a tracker comment embeds a screenshot at a width. A fixed `|width=700!` caps a 1920px viewport shot at a
// readable size, but it also UPSCALES a 289px element shot to 700px — blurry, and a long one becomes a strip
// thousands of pixels high. The embed width is the image's own width, capped at MAX_IMAGE_WIDTH (GOLDEN RULE:
// the value comes from the file, never a transcribed constant). PNG, GIF and JPEG only; anything else is null.
import { openSync, readSync, closeSync } from "node:fs";

/** The widest a screenshot is shown in a tracker comment, in pixels. A narrower image is shown at its own width. */
export const MAX_IMAGE_WIDTH = 700;

/** A shot this many times taller than wide is unreadable once scaled into a comment: crop it. */
export const TALL_RATIO = 3;

const HEAD = 64 * 1024; // a JPEG's SOF segment sits after EXIF/ICC data, usually within the first few KB

function readHead(path) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(HEAD);
    const n = readSync(fd, buf, 0, HEAD, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    // SOF0..SOF15 carry the frame size, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    }
    i += 2 + len;
  }
  return null;
}

/** `{ width, height }` of a PNG, GIF or JPEG file, or null when the file is missing, unreadable or another format. */
export function imageSize(path) {
  let b;
  try { b = readHead(path); } catch { return null; }
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length >= 10 && b.toString("ascii", 0, 3) === "GIF") {
    return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return jpegSize(b);
  return null;
}

/** The width a comment embeds this image at: its own width up to MAX_IMAGE_WIDTH; MAX_IMAGE_WIDTH when unknown. */
export function embedWidth(size) {
  return size?.width > 0 ? Math.min(size.width, MAX_IMAGE_WIDTH) : MAX_IMAGE_WIDTH;
}
