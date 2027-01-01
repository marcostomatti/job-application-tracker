import { deflateSync } from 'node:zlib'

/**
 * Draws the briefcase from `icons/briefcase.svg` into PNGs, with no image library. The shapes
 * are the SVG's, in its 128-unit box; each pixel is sampled 4×4 times for smooth edges.
 */

type Rgb = readonly [number, number, number]

const DARK: Rgb = [0x1f, 0x3a, 0x56]
const BODY: Rgb = [0x2f, 0x64, 0x96]
const CLASP: Rgb = [0xf2, 0xc1, 0x4e]

const SAMPLES = 4
const UNITS = 128

/** True when (x, y) is inside the rounded rectangle. */
function inRoundedRect(x: number, y: number, left: number, top: number, width: number, height: number, radius: number): boolean {
  if (x < left || x > left + width || y < top || y > top + height) return false
  const cx = Math.min(Math.max(x, left + radius), left + width - radius)
  const cy = Math.min(Math.max(y, top + radius), top + height - radius)
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2
}

/** The colour at a point in the 128-unit box, or `undefined` for transparent. Later shapes paint over earlier ones. */
export function colourAt(x: number, y: number): Rgb | undefined {
  if (inRoundedRect(x, y, 54, 58, 20, 24, 4)) return CLASP
  if (x >= 10 && x <= 118 && y >= 66 && y <= 74) return DARK
  if (inRoundedRect(x, y, 10, 40, 108, 72, 12)) return BODY
  // The handle: a rounded frame from y 18 to 42, open in the middle.
  const inHandle = inRoundedRect(x, y, 42, 18, 44, 34, 10) && y <= 42
  const inHole = x > 52 && x < 76 && y > 30
  if (inHandle && !inHole) return DARK
  return undefined
}

/** RGBA pixels for a square icon of `size` pixels. */
export function rasterise(size: number): Uint8Array {
  const pixels = new Uint8Array(size * size * 4)
  const scale = UNITS / size
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0
      let g = 0
      let b = 0
      let hits = 0
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const colour = colourAt((px + (sx + 0.5) / SAMPLES) * scale, (py + (sy + 0.5) / SAMPLES) * scale)
          if (colour === undefined) continue
          r += colour[0]
          g += colour[1]
          b += colour[2]
          hits++
        }
      }
      const at = (py * size + px) * 4
      if (hits === 0) continue
      pixels[at] = Math.round(r / hits)
      pixels[at + 1] = Math.round(g / hits)
      pixels[at + 2] = Math.round(b / hits)
      pixels[at + 3] = Math.round((255 * hits) / (SAMPLES * SAMPLES))
    }
  }
  return pixels
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

/** A PNG file of RGBA pixels: 8 bits per channel, no filtering. */
export function encodePng(size: number, pixels: Uint8Array): Uint8Array {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, size)
  view.setUint32(4, size)
  header.set([8, 6, 0, 0, 0], 8)
  const rows = new Uint8Array(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) rows.set(pixels.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1)
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', new Uint8Array(deflateSync(rows))),
    chunk('IEND', new Uint8Array()),
  ]
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const file = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    file.set(part, offset)
    offset += part.length
  }
  return file
}

/** The sizes Chrome asks for: toolbar (16, 32), management page (48) and store (128). */
export const ICON_SIZES = [16, 32, 48, 128] as const

/** Writes `briefcase-<size>.png` for each size into `dir`. */
export async function writeIcons(dir: string): Promise<void> {
  for (const size of ICON_SIZES) await Bun.write(`${dir}/briefcase-${size}.png`, encodePng(size, rasterise(size)))
}
