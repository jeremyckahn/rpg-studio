/* eslint-disable functional/immutable-data --
   A software renderer composites into a freshly allocated pixel buffer; nothing is
   shared or observable until the picture is returned. */
import { type Point } from '../schemas/common.ts'
import { type EventGraphic } from '../schemas/event.ts'
import { CollisionFlags, type Tilemap } from '../schemas/tilemap.ts'
import { type RgbaImage } from './matrix.ts'

export interface MapImageOptions {
  /** Looks up a decoded image by project path; undefined when it is missing. */
  readonly image: (path: string) => RgbaImage | undefined
  /** The part of the map to draw, in tiles. Defaults to the whole map. */
  readonly region?: {
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
  }
  /** Marks solid cells and event positions, and numbers the rows and columns. */
  readonly annotate?: boolean
  /** The player's starting cell, if it is on this map. */
  readonly start?: Point
}

type Rgb = readonly [number, number, number]

const BACKGROUND: Rgb = [0, 0, 0]
const MISSING: Rgb = [255, 0, 200]
const SOLID_MARK: Rgb = [230, 50, 50]
const EVENT_MARK: Rgb = [255, 220, 40]
const START_MARK: Rgb = [70, 220, 255]
const INK: Rgb = [235, 235, 235]

/** 3x5 digits, one string of 15 cells each, for the row and column numbers. */
const DIGITS = [
  '111101101101111',
  '010110010010111',
  '111001111100111',
  '111001111001111',
  '101101111001001',
  '111100111001111',
  '111100111101111',
  '111001010010010',
  '111101111101111',
  '111101111001111',
] as const

/** Room for three digits and a gap. */
const GUTTER = 14

/**
 * Draws a map as the player would see it, without a GPU: layers, event graphics, and
 * optionally the things a player does not see (solid cells, events, coordinates). This is
 * what lets the AI assistant look at a map it is building.
 */
export const renderMapImage = (
  map: Tilemap,
  { image, region, annotate = false, start }: MapImageOptions,
): RgbaImage => {
  const size = map.tileSize
  const area = region ?? { x: 0, y: 0, width: map.width, height: map.height }
  const gutter = annotate ? GUTTER : 0
  const width = area.width * size + gutter
  const height = area.height * size + gutter
  const data = new Uint8Array(width * height * 4)

  /** Source-over blending onto an opaque picture. */
  const blend = (x: number, y: number, [r, g, b]: Rgb, alpha: number): void => {
    if (alpha === 0 || x < gutter || y < gutter || x >= width || y >= height) return
    const at = (y * width + x) * 4
    const mix = (value: number, offset: number): void => {
      data[at + offset] = Math.round(
        (value * alpha + (data[at + offset] ?? 0) * (255 - alpha)) / 255,
      )
    }
    mix(r, 0)
    mix(g, 1)
    mix(b, 2)
  }
  const box = (x: number, y: number, w: number, h: number, color: Rgb, alpha = 255): void => {
    for (let py = y; py < y + h; py++)
      for (let px = x; px < x + w; px++) blend(px, py, color, alpha)
  }
  const frame = (x: number, y: number, color: Rgb): void => {
    box(x, y, size, 1, color)
    box(x, y + size - 1, size, 1, color)
    box(x, y, 1, size, color)
    box(x + size - 1, y, 1, size, color)
  }
  /** Copies a rectangle of `source` so that its top-left lands on (`x`, `y`). */
  const stamp = (
    source: RgbaImage,
    sx: number,
    sy: number,
    w: number,
    h: number,
    x: number,
    y: number,
  ): void => {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (sx + dx >= source.width || sy + dy >= source.height) continue
        const at = ((sy + dy) * source.width + sx + dx) * 4
        blend(
          x + dx,
          y + dy,
          [source.data[at] ?? 0, source.data[at + 1] ?? 0, source.data[at + 2] ?? 0],
          source.data[at + 3] ?? 0,
        )
      }
    }
  }
  const number = (value: number, x: number, y: number): void => {
    ;[...String(value)].forEach((digit, index) => {
      ;[...(DIGITS[Number(digit)] ?? '')].forEach((cell, bit) => {
        if (cell !== '1') return
        const at = ((y + Math.floor(bit / 3)) * width + x + index * 4 + (bit % 3)) * 4
        data.set([...INK, 255], at)
      })
    })
  }
  const left = (x: number): number => (x - area.x) * size + gutter
  const top = (y: number): number => (y - area.y) * size + gutter

  for (let i = 0; i < width * height; i++) data.set([...BACKGROUND, 255], i * 4)

  const tileset = image(map.tileset)
  const columns = tileset ? Math.max(1, Math.floor(tileset.width / size)) : 1
  const drawLayers = (above: boolean): void => {
    for (const layer of map.layers) {
      if (!layer.visible || layer.above !== above) continue
      for (let y = area.y; y < area.y + area.height; y++) {
        for (let x = area.x; x < area.x + area.width; x++) {
          const tile = layer.data[y * map.width + x] ?? 0
          if (tile === 0) continue
          if (!tileset) {
            box(left(x), top(y), size, size, MISSING)
            continue
          }
          const [u, v] = [((tile - 1) % columns) * size, Math.floor((tile - 1) / columns) * size]
          stamp(tileset, u, v, size, size, left(x), top(y))
        }
      }
    }
  }

  const drawGraphic = (graphic: EventGraphic, cell: Point): void => {
    const sheet = image(graphic.sheet)
    if (!sheet) {
      box(left(cell.x) + 2, top(cell.y) + 2, size - 4, size - 4, MISSING)
      return
    }
    const { frameWidth, frameHeight } = graphic
    const across = Math.max(1, Math.floor(sheet.width / frameWidth))
    const down = Math.floor(sheet.height / frameHeight)
    // A walking sheet stands facing down in its second frame, as the engine draws it.
    const index = graphic.frame === 0 && across >= 3 && down >= 4 ? 1 : graphic.frame
    // Bottom-centre anchored on the tile, like the engine's sprites.
    stamp(
      sheet,
      (index % across) * frameWidth,
      Math.floor(index / across) * frameHeight,
      frameWidth,
      frameHeight,
      left(cell.x) + Math.round((size - frameWidth) / 2),
      top(cell.y) + size - frameHeight,
    )
  }

  drawLayers(false)
  map.events
    .toSorted((a, b) => a.y - b.y)
    .forEach((event) => {
      const graphic = event.pages[0]?.graphic
      if (graphic) drawGraphic(graphic, event)
    })
  drawLayers(true)

  if (annotate) {
    for (let y = area.y; y < area.y + area.height; y++) {
      for (let x = area.x; x < area.x + area.width; x++) {
        const solid = ((map.collision[y * map.width + x] ?? 0) & CollisionFlags.SOLID) !== 0
        if (solid) box(left(x), top(y), size, size, SOLID_MARK, 90)
      }
    }
    map.events.forEach((event) => {
      frame(left(event.x), top(event.y), EVENT_MARK)
    })
    if (start) frame(left(start.x), top(start.y), START_MARK)
    // Three digits are 11px wide, so on small tiles only every other column fits.
    const every = size >= 24 || area.x + area.width <= 100 ? 1 : 2
    for (let x = area.x; x < area.x + area.width; x++) {
      if (x % every === 0) number(x, left(x) + 2, 5)
    }
    for (let y = area.y; y < area.y + area.height; y++) {
      number(y, 1, top(y) + Math.floor((size - 5) / 2))
    }
  }
  return { width, height, data }
}
