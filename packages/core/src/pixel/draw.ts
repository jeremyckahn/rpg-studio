/* eslint-disable functional/immutable-data --
   A rasteriser fills a freshly allocated pixel buffer; nothing is shared or
   observable until the drawing is returned. */
import { z } from 'zod'

import { createRng } from '../math/rng.ts'
import { type RgbaImage, parseHexColor } from './matrix.ts'

/**
 * Pixel art as a short list of drawing steps, small enough for a language model (or a
 * person) to write: rows of palette characters for detail, shapes for everything else.
 */

export const MAX_FRAME_SIZE = 512
export const MAX_FRAMES = 64

const Coordinate = z.int().min(-MAX_FRAME_SIZE).max(MAX_FRAME_SIZE)
const Extent = z.int().min(1).max(MAX_FRAME_SIZE)

/** `#rrggbb`, `#rrggbbaa`, or a one-character key of the drawing's palette. */
export const DrawColorSchema = z
  .string()
  .regex(/^(?:.|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8})$/u, {
    error: 'Expected a one-character palette key or a #rrggbb / #rrggbbaa colour',
  })
  .describe('A palette key (one character) or #rrggbb / #rrggbbaa')

const box = { x: Coordinate, y: Coordinate, w: Extent, h: Extent }

export const DrawOpSchema = z.discriminatedUnion('op', [
  z
    .strictObject({
      op: z.literal('pixels'),
      x: Coordinate.default(0),
      y: Coordinate.default(0),
      rows: z.array(z.string().max(MAX_FRAME_SIZE)).min(1).max(MAX_FRAME_SIZE),
    })
    .describe('One string per row, one palette character per pixel. "." and space leave a pixel'),
  z.strictObject({ op: z.literal('fill'), color: DrawColorSchema }).describe('The whole frame'),
  z.strictObject({
    op: z.literal('rect'),
    ...box,
    color: DrawColorSchema,
    outline: z.boolean().default(false).describe('Only the 1px border'),
  }),
  z.strictObject({
    op: z.literal('ellipse'),
    ...box,
    color: DrawColorSchema,
    outline: z.boolean().default(false),
  }),
  z.strictObject({
    op: z.literal('line'),
    x1: Coordinate,
    y1: Coordinate,
    x2: Coordinate,
    y2: Coordinate,
    color: DrawColorSchema,
  }),
  z.strictObject({
    op: z.literal('polygon'),
    points: z
      .array(z.array(Coordinate).length(2))
      .min(3)
      .max(64)
      .describe('Corners as [x, y] pairs'),
    color: DrawColorSchema,
  }),
  z
    .strictObject({
      op: z.literal('gradient'),
      ...box,
      from: DrawColorSchema,
      to: DrawColorSchema,
      direction: z.enum(['down', 'right']).default('down'),
      steps: z.int().min(2).max(64).default(6),
    })
    .describe('Bands of colour between two colours'),
  z
    .strictObject({
      op: z.literal('noise'),
      ...box,
      color: DrawColorSchema,
      density: z.number().min(0).max(1).default(0.2),
      seed: z.int().min(0).default(1),
    })
    .describe('Scatters single pixels: texture for grass, stone, sand'),
  z
    .strictObject({
      op: z.literal('flood'),
      x: Coordinate,
      y: Coordinate,
      color: DrawColorSchema,
    })
    .describe('Fills the connected area of one colour'),
  z
    .strictObject({ op: z.literal('replace'), from: DrawColorSchema, to: DrawColorSchema })
    .describe('Swaps one colour for another everywhere'),
  z.strictObject({ op: z.literal('erase'), ...box }).describe('Makes the area transparent'),
  z
    .strictObject({ op: z.literal('outline'), color: DrawColorSchema })
    .describe('A 1px outline around everything drawn so far'),
  z
    .strictObject({ op: z.literal('mirror'), axis: z.enum(['x', 'y']).default('x') })
    .describe('x: flips the frame left to right. y: top to bottom'),
  z
    .strictObject({ op: z.literal('symmetry'), axis: z.enum(['x', 'y']).default('x') })
    .describe('x: copies the left half, mirrored, onto the right half. y: top onto bottom'),
  z.strictObject({ op: z.literal('shift'), dx: Coordinate, dy: Coordinate }),
  z
    .strictObject({
      op: z.literal('copyFrame'),
      frame: z
        .int()
        .min(0)
        .max(MAX_FRAMES - 1),
    })
    .describe('Starts from an earlier frame of this drawing'),
])
export type DrawOp = z.infer<typeof DrawOpSchema>

export const DrawPaletteSchema = z
  .record(
    z.string().regex(/^[^. ]$/u, { error: 'A palette key is one character, not "." or space' }),
    z
      .string()
      .regex(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, { error: 'Expected #rrggbb or #rrggbbaa' }),
  )
  .describe('One-character keys to colours, e.g. {"k":"#1a1c2c","s":"#f4b41b"}')
export type DrawPalette = z.infer<typeof DrawPaletteSchema>

type Rgba = readonly [number, number, number, number]

const TRANSPARENT: Rgba = [0, 0, 0, 0]

/** Thrown for a drawing that is well-formed but cannot be drawn, such as an unknown palette key. */
export class DrawError extends Error {
  override readonly name = 'DrawError'
}

/** Draws one frame. `base` is what the frame starts as; transparent when absent. */
const drawFrame = (
  size: { readonly width: number; readonly height: number },
  palette: DrawPalette,
  ops: readonly DrawOp[],
  earlier: readonly RgbaImage[],
  base: RgbaImage | undefined,
): RgbaImage => {
  const { width, height } = size
  let data = base ? Uint8Array.from(base.data) : new Uint8Array(width * height * 4)

  const colorOf = (color: string): Rgba => {
    if (color.length > 2 && color.startsWith('#')) return parseHexColor(color)
    const hex = palette[color]
    if (hex === undefined) {
      const known = Object.keys(palette).join(' ')
      throw new DrawError(`"${color}" is not in the palette (it has: ${known || 'nothing'})`)
    }
    return parseHexColor(hex)
  }
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height
  const get = (x: number, y: number): Rgba => {
    if (!inside(x, y)) return TRANSPARENT
    const at = (y * width + x) * 4
    return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0, data[at + 3] ?? 0]
  }
  const put = (x: number, y: number, color: Rgba): void => {
    if (inside(x, y)) data.set(color, (y * width + x) * 4)
  }
  const same = (a: Rgba, b: Rgba): boolean => a.every((channel, index) => channel === b[index])
  /** Redraws every pixel from a picture of the frame as it was. */
  const remap = (source: (x: number, y: number) => readonly [number, number]): void => {
    const next = new Uint8Array(data.length)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) next.set(get(...source(x, y)), (y * width + x) * 4)
    }
    data = next
  }
  const eachIn = (
    area: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    visit: (x: number, y: number) => void,
  ): void => {
    for (let y = Math.max(0, area.y); y < Math.min(height, area.y + area.h); y++) {
      for (let x = Math.max(0, area.x); x < Math.min(width, area.x + area.w); x++) visit(x, y)
    }
  }
  const line = (x1: number, y1: number, x2: number, y2: number, color: Rgba): void => {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 1)
    for (let i = 0; i <= steps; i++) {
      put(Math.round(x1 + ((x2 - x1) * i) / steps), Math.round(y1 + ((y2 - y1) * i) / steps), color)
    }
  }

  const run = (op: DrawOp): void => {
    switch (op.op) {
      case 'pixels':
        op.rows.forEach((row, dy) => {
          ;[...row].forEach((char, dx) => {
            if (char !== '.' && char !== ' ') put(op.x + dx, op.y + dy, colorOf(char))
          })
        })
        return
      case 'fill': {
        const color = colorOf(op.color)
        eachIn({ x: 0, y: 0, w: width, h: height }, (x, y) => {
          put(x, y, color)
        })
        return
      }
      case 'rect': {
        const color = colorOf(op.color)
        eachIn(op, (x, y) => {
          const edge = x === op.x || y === op.y || x === op.x + op.w - 1 || y === op.y + op.h - 1
          if (!op.outline || edge) put(x, y, color)
        })
        return
      }
      case 'ellipse': {
        const color = colorOf(op.color)
        const [rx, ry] = [op.w / 2, op.h / 2]
        const covers = (x: number, y: number): boolean =>
          ((x + 0.5 - op.x - rx) / rx) ** 2 + ((y + 0.5 - op.y - ry) / ry) ** 2 <= 1
        eachIn(op, (x, y) => {
          if (!covers(x, y)) return
          const edge = !(
            covers(x - 1, y) &&
            covers(x + 1, y) &&
            covers(x, y - 1) &&
            covers(x, y + 1)
          )
          if (!op.outline || edge) put(x, y, color)
        })
        return
      }
      case 'line':
        line(op.x1, op.y1, op.x2, op.y2, colorOf(op.color))
        return
      case 'polygon': {
        const color = colorOf(op.color)
        // Pairs, not tuples, in the schema: many model servers reject JSON Schema's `prefixItems`.
        const corners = op.points.map(([x = 0, y = 0]) => [x, y] as const)
        const edges = corners.map(
          (point, index) => [point, corners[(index + 1) % corners.length] ?? point] as const,
        )
        eachIn({ x: 0, y: 0, w: width, h: height }, (x, y) => {
          // Even-odd rule at the pixel's centre.
          const crossings = edges.filter(([[ax, ay], [bx, by]]) => {
            const cy = y + 0.5
            return ay > cy !== by > cy && x + 0.5 < ((bx - ax) * (cy - ay)) / (by - ay) + ax
          })
          if (crossings.length % 2 === 1) put(x, y, color)
        })
        edges.forEach(([[ax, ay], [bx, by]]) => {
          line(ax, ay, bx, by, color)
        })
        return
      }
      case 'gradient': {
        const [from, to] = [colorOf(op.from), colorOf(op.to)]
        const length = op.direction === 'down' ? op.h : op.w
        eachIn(op, (x, y) => {
          const along = op.direction === 'down' ? y - op.y : x - op.x
          const band = Math.min(op.steps - 1, Math.floor((along * op.steps) / length))
          const mix = band / (op.steps - 1)
          const channel = (index: 0 | 1 | 2 | 3): number =>
            Math.round(from[index] + (to[index] - from[index]) * mix)
          put(x, y, [channel(0), channel(1), channel(2), channel(3)])
        })
        return
      }
      case 'noise': {
        const color = colorOf(op.color)
        const rng = createRng(op.seed)
        eachIn(op, (x, y) => {
          if (rng.next() < op.density) put(x, y, color)
        })
        return
      }
      case 'flood': {
        const color = colorOf(op.color)
        const target = get(op.x, op.y)
        if (!inside(op.x, op.y) || same(target, color)) return
        const pending: [number, number][] = [[op.x, op.y]]
        for (let next = pending.pop(); next; next = pending.pop()) {
          const [x, y] = next
          if (!inside(x, y) || !same(get(x, y), target)) continue
          put(x, y, color)
          pending.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1])
        }
        return
      }
      case 'replace': {
        const [from, to] = [colorOf(op.from), colorOf(op.to)]
        eachIn({ x: 0, y: 0, w: width, h: height }, (x, y) => {
          if (same(get(x, y), from)) put(x, y, to)
        })
        return
      }
      case 'erase':
        eachIn(op, (x, y) => {
          put(x, y, TRANSPARENT)
        })
        return
      case 'outline': {
        const color = colorOf(op.color)
        const solid = (x: number, y: number): boolean => get(x, y)[3] > 0
        const border: (readonly [number, number])[] = []
        eachIn({ x: 0, y: 0, w: width, h: height }, (x, y) => {
          const touches = solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)
          if (!solid(x, y) && touches) border.push([x, y])
        })
        border.forEach(([x, y]) => {
          put(x, y, color)
        })
        return
      }
      case 'mirror':
        remap((x, y) => (op.axis === 'x' ? [width - 1 - x, y] : [x, height - 1 - y]))
        return
      case 'symmetry':
        remap((x, y) =>
          op.axis === 'x' ? [Math.min(x, width - 1 - x), y] : [x, Math.min(y, height - 1 - y)],
        )
        return
      case 'shift':
        remap((x, y) => [x - op.dx, y - op.dy])
        return
      case 'copyFrame': {
        const source = earlier[op.frame]
        if (!source) throw new DrawError(`Frame ${op.frame} does not come before this frame`)
        data = Uint8Array.from(source.data)
        return
      }
    }
  }
  ops.forEach(run)
  return { width, height, data }
}

export interface Drawing {
  readonly width: number
  readonly height: number
  readonly palette: DrawPalette
  /** Drawing steps of each frame. */
  readonly frames: readonly (readonly DrawOp[])[]
  /** What each frame starts as, to change existing art instead of drawing it again. */
  readonly base?: readonly (RgbaImage | undefined)[]
}

/** Rasterises a drawing, one image per frame. Throws `DrawError` when a step makes no sense. */
export const renderDrawing = ({
  width,
  height,
  palette,
  frames,
  base = [],
}: Drawing): readonly RgbaImage[] =>
  frames.reduce<readonly RgbaImage[]>(
    (done, ops, index) => [...done, drawFrame({ width, height }, palette, ops, done, base[index])],
    [],
  )

/** The part of `image` in the given rectangle; anything outside the image is transparent. */
export const cropImage = (
  image: RgbaImage,
  x: number,
  y: number,
  width: number,
  height: number,
): RgbaImage => {
  const out = { width, height, data: new Uint8Array(width * height * 4) }
  return pasteImage(out, image, -x, -y)
}

/** A copy of `target` with `source` written over it at (`x`, `y`), transparent pixels included. */
export const pasteImage = (
  target: RgbaImage,
  source: RgbaImage,
  x: number,
  y: number,
): RgbaImage => {
  const data = Uint8Array.from(target.data)
  const from = Math.max(0, -x)
  const to = Math.min(source.width, target.width - x)
  if (to > from) {
    for (let row = Math.max(0, -y); row < Math.min(source.height, target.height - y); row++) {
      data.set(
        source.data.subarray((row * source.width + from) * 4, (row * source.width + to) * 4),
        ((y + row) * target.width + x + from) * 4,
      )
    }
  }
  return { ...target, data }
}

/** Splits a sheet into its frames, left to right and top to bottom. */
export const sliceSheet = (
  sheet: RgbaImage,
  frameWidth: number,
  frameHeight: number,
): readonly RgbaImage[] => {
  const columns = Math.floor(sheet.width / frameWidth)
  const rows = Math.floor(sheet.height / frameHeight)
  return Array.from({ length: columns * rows }, (_, index) =>
    cropImage(
      sheet,
      (index % columns) * frameWidth,
      Math.floor(index / columns) * frameHeight,
      frameWidth,
      frameHeight,
    ),
  )
}

/** Enlarges by a whole factor, keeping hard pixel edges. */
export const scaleImage = (image: RgbaImage, factor: number): RgbaImage => {
  if (factor <= 1) return image
  const width = image.width * factor
  const height = image.height * factor
  const source = new Uint32Array(Uint8Array.from(image.data).buffer)
  const data = new Uint32Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y / factor) * image.width
    for (let x = 0; x < width; x++) data[y * width + x] = source[row + Math.floor(x / factor)] ?? 0
  }
  return { width, height, data: new Uint8Array(data.buffer) }
}
