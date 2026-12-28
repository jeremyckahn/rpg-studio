import {
  DrawOpSchema,
  DrawPaletteSchema,
  MAX_FRAMES,
  MAX_FRAME_SIZE,
  type RgbaImage,
  type TileSize,
  TileSizeSchema,
  composeSpriteSheet,
  createEmptyMap,
  cropImage,
  encodePng,
  renderDrawing,
  renderMapImage,
  scaleImage,
  serializePiskel,
  sliceSheet,
} from '@rpgstudio/core'
import { type Tool, ToolError, defineTool } from '@rpgstudio/harness'
import { z } from 'zod'

import { readImageSize } from '../images.ts'
import { type ToolHost } from '../toolHost.ts'

/** Assets a tool may write: pictures and sound. Plugin code has a tool of its own that always asks. */
const ART_PATH = /^img\/(?:[\w-]+\/)*[\w.-]+\.png$/
const ASSET_PATH = /^(?:img|audio)\/.+\.(?:png|jpe?g|gif|webp|ogg|mp3|m4a|wav|piskel)$/i

const ArtPath = z
  .string()
  .max(200)
  .regex(ART_PATH, { error: 'Expected a path such as img/characters/hero.png' })
  .describe(
    'img/tilesets/, img/characters/ or img/pictures/, a name in lower-case-with-dashes, .png',
  )
const FrameSide = z.int().min(1).max(MAX_FRAME_SIZE)

/** The largest sheet that is still sensible to hold, load and look at. */
const MAX_SHEET_SIDE = 4_096

const sourceOf = (path: string): string => path.replace(/\.png$/i, '.piskel')

/** Where the project mentions an asset, in words, so that it is not deleted from under it. */
const usesOf = (host: ToolHost, path: string): readonly string[] => {
  const { maps, database } = host.project()
  const name = path.replace(/^audio\/\w+\//, '').replace(/\.\w+$/, '')
  const needle = JSON.stringify(path.startsWith('audio/') ? name : path)
  const mentions = (value: unknown): boolean => JSON.stringify(value).includes(needle)
  return [
    ...maps
      .filter(({ events, tileset, bgm, bgs }) => mentions([events, tileset, bgm?.name, bgs?.name]))
      .map((map) => `map ${map.id} "${map.name}"`),
    ...(path.startsWith('img/') && mentions(database) ? ['the database'] : []),
  ]
}

/** Text a model without eyes can work from: the pixels of small art, the colours of any. */
const describePixels = (image: RgbaImage): string => {
  const pixels = Array.from({ length: image.width * image.height }, (_, index) => {
    const [r = 0, g = 0, b = 0, a = 0] = image.data.subarray(index * 4, index * 4 + 4)
    return a === 0 ? '' : `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`
  })
  const counts = Map.groupBy(
    pixels.filter((color) => color !== ''),
    (color) => color,
  )
  const colors = [...counts].toSorted(([, a], [, b]) => b.length - a.length).map(([color]) => color)
  const keys = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  if (colors.length > keys.length || image.width > 96 || image.height > 96) {
    return `Most common colours: ${colors.slice(0, 16).join(' ')}`
  }
  const keyOf = new Map(colors.map((color, index) => [color, keys.charAt(index)]))
  const rows = Array.from({ length: image.height }, (_, y) =>
    pixels
      .slice(y * image.width, (y + 1) * image.width)
      .map((color) => keyOf.get(color) ?? '.')
      .join(''),
  )
  return `Palette: ${colors.map((color, index) => `${keys.charAt(index)}=${color}`).join(' ')}\n${rows.join('\n')}`
}

/** A tileset laid out as a map of itself, so its rows and columns are numbered. */
const numberTiles = (path: string, sheet: RgbaImage, tileSize: TileSize): RgbaImage => {
  const width = Math.max(1, Math.floor(sheet.width / tileSize))
  const height = Math.max(1, Math.floor(sheet.height / tileSize))
  const map = createEmptyMap({ id: 1, name: 'Tiles', width, height, tileSize, tileset: path })
  const [ground] = map.layers
  return renderMapImage(
    {
      ...map,
      layers: ground
        ? [{ ...ground, data: Array.from({ length: width * height }, (_, index) => index + 1) }]
        : [],
    },
    { image: () => sheet, annotate: true },
  )
}

/** Nearest-neighbour, so pixel art keeps hard edges whichever way it is resized. */
const resizeTo = (image: RgbaImage, width: number): RgbaImage => {
  if (width % image.width === 0) return scaleImage(image, width / image.width)
  const height = Math.max(1, Math.round((image.height * width) / image.width))
  const source = new Uint32Array(Uint8Array.from(image.data).buffer)
  const data = Uint32Array.from({ length: width * height }, (_, index) => {
    const x = Math.floor((((index % width) + 0.5) * image.width) / width)
    const y = Math.floor(((Math.floor(index / width) + 0.5) * image.height) / height)
    return source[y * image.width + x] ?? 0
  })
  return { width, height, data: new Uint8Array(data.buffer) }
}

export const artTools = (host: ToolHost): readonly Tool[] => {
  const { assets } = host

  /**
   * Stores a sheet and its `.piskel` source for the sprite editor. That editor always saves its
   * frames in one row, so a sheet with several rows (a tileset, a walking character) becomes a
   * single large frame there; anything else would come back from it with its layout destroyed.
   */
  const store = (path: string, sheet: RgbaImage, frames: readonly RgbaImage[]): void => {
    const [first] = frames
    const oneRow = first !== undefined && first.height === sheet.height
    const cels = oneRow ? frames : [sheet]
    const { width, height } = oneRow ? first : sheet
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.png$/i, '')
    // The source first: whoever reacts to the new picture may open it at once.
    assets.write(sourceOf(path), serializePiskel({ name, fps: 8, width, height, frames: cels }))
    assets.write(path, encodePng(sheet))
  }

  return [
    defineTool({
      name: 'list_assets',
      description: 'The files of the project: images with their size, sounds, plugin code.',
      kind: 'read',
      parameters: z.strictObject({
        folder: z.string().optional().describe('For example img/characters or audio/bgm'),
      }),
      execute: ({ folder = '' }) =>
        assets
          .list()
          .filter((path) => path.startsWith(folder) && !path.endsWith('.piskel'))
          .map((path) => {
            const bytes = assets.readBytes(path)
            const size = bytes && readImageSize(bytes)
            return `${path} ${size ? `${size.width}x${size.height}` : `${Math.ceil((bytes?.length ?? 0) / 1024)} KB`}`
          })
          .join('\n') || 'No files',
    }),
    defineTool({
      name: 'draw_image',
      description: [
        'Draws pixel art from steps and saves it as a PNG (with a source file the sprite editor can open): tilesets, characters, objects, pictures.',
        'Each frame is one cell of the sheet and starts transparent; its steps run in order, later over earlier. With keep, frames start from the existing art, so you can fix one tile or add more.',
        'Use one shared palette of few colours. Look at the result, and draw again what is not good enough. Read the `art` guide first: it has the sheet layouts the engine expects.',
      ].join(' '),
      kind: 'edit',
      parameters: z.strictObject({
        path: ArtPath,
        frameWidth: FrameSide,
        frameHeight: FrameSide,
        columns: z.int().min(1).max(64).default(8).describe('Frames per row; 3 for characters'),
        palette: DrawPaletteSchema.default({}),
        frames: z
          .array(
            z.strictObject({
              at: z
                .int()
                .min(0)
                .max(4_095)
                .optional()
                .describe('Cell of the sheet, from 0; the next one when left out'),
              ops: z.array(DrawOpSchema).max(200),
            }),
          )
          .min(1)
          .max(MAX_FRAMES),
        keep: z.boolean().default(false).describe('Change or extend the existing sheet'),
      }),
      summarize: ({ path, frames, keep }) =>
        `${keep ? 'Changes' : 'Draws'} ${path} (${frames.length} ${frames.length === 1 ? 'frame' : 'frames'})`,
      execute: async ({ path, frameWidth, frameHeight, columns, palette, frames, keep }) => {
        const old = keep ? await host.image(path) : undefined
        if (old && (old.width % frameWidth !== 0 || old.height % frameHeight !== 0)) {
          throw new ToolError(
            `${path} is ${old.width}x${old.height}, which does not divide into frames of ${frameWidth}x${frameHeight}`,
          )
        }
        const before = old ? sliceSheet(old, frameWidth, frameHeight) : []
        const across = old ? old.width / frameWidth : columns
        let next = before.length
        const placed = new Map(
          frames.map(({ at, ops }) => {
            const cell = at ?? next
            next = cell + 1
            return [cell, ops] as const
          }),
        )
        const count = Math.max(before.length, ...[...placed.keys()].map((cell) => cell + 1))
        const width = Math.min(across, count)
        const rows = Math.ceil(count / width)
        if (width * frameWidth > MAX_SHEET_SIDE || rows * frameHeight > MAX_SHEET_SIDE) {
          throw new ToolError(`A sheet can be at most ${MAX_SHEET_SIDE}px on a side`)
        }
        const drawn = renderDrawing({
          width: frameWidth,
          height: frameHeight,
          palette,
          frames: Array.from({ length: count }, (_, index) => placed.get(index) ?? []),
          base: before,
        })
        const sheet = composeSpriteSheet(drawn, width)
        store(path, sheet, drawn)
        const result = `Saved ${path}: ${sheet.width}x${sheet.height}, ${count} frames of ${frameWidth}x${frameHeight} in ${width} columns and ${rows} rows`
        return host.withPicture(result, sheet)
      },
    }),
    defineTool({
      name: 'view_image',
      description:
        'Shows an image. With tileSize, the rows and columns of a tileset are numbered: tile id = row * columns + column + 1.',
      kind: 'read',
      parameters: z.strictObject({
        path: z.string(),
        region: z
          .strictObject({
            x: z.int().min(0),
            y: z.int().min(0),
            width: z.int().min(1).max(MAX_SHEET_SIDE),
            height: z.int().min(1).max(MAX_SHEET_SIDE),
          })
          .optional()
          .describe('In pixels'),
        tileSize: TileSizeSchema.optional(),
      }),
      execute: async ({ path, region, tileSize }) => {
        const image = await host.image(path)
        const part = region
          ? cropImage(image, region.x, region.y, region.width, region.height)
          : image
        const facts = `${path}: ${image.width}x${image.height}${tileSize ? `, ${Math.floor(image.width / tileSize)} columns of ${tileSize}px tiles` : ''}`
        if (!host.seesImages()) return `${facts}\n${describePixels(part)}`
        return host.withPicture(
          facts,
          tileSize && !region ? numberTiles(path, image, tileSize) : part,
        )
      },
    }),
    defineTool({
      name: 'copy_asset',
      description: 'Copies an image or sound, to keep the original or make a variation.',
      kind: 'edit',
      parameters: z.strictObject({ from: z.string(), to: z.string().regex(ASSET_PATH) }),
      summarize: ({ from, to }) => `Copies ${from} to ${to}`,
      execute: ({ from, to }) => {
        const bytes = assets.readBytes(from)
        if (!bytes) throw new ToolError(`${from} is not in the project`)
        if (assets.has(to)) throw new ToolError(`${to} already exists`)
        const type = (path: string): string => path.slice(path.lastIndexOf('.')).toLowerCase()
        if (type(from) !== type(to)) throw new ToolError('A copy must keep the file type')
        const source = assets.readBytes(sourceOf(from))
        if (source && from !== sourceOf(from)) assets.write(sourceOf(to), source)
        assets.write(to, bytes)
        return `Copied to ${to}`
      },
    }),
    defineTool({
      name: 'delete_asset',
      description: 'Deletes an image or sound. Refused while the project still uses it.',
      kind: 'risky',
      parameters: z.strictObject({ path: z.string().regex(ASSET_PATH) }),
      summarize: ({ path }) => `Deletes ${path}`,
      execute: ({ path }) => {
        if (!assets.has(path)) throw new ToolError(`${path} is not in the project`)
        const uses = usesOf(host, path)
        if (uses.length > 0) throw new ToolError(`${path} is still used by ${uses.join(', ')}`)
        assets.remove(path)
        if (path.endsWith('.png')) assets.remove(sourceOf(path))
        return `Deleted ${path}`
      },
    }),
    defineTool({
      name: 'save_attachment',
      description:
        'Saves a picture the user attached to the chat as an asset, optionally cropped and resized to pixel-art size.',
      kind: 'edit',
      parameters: z.strictObject({
        name: z.string().describe('The file name of the attachment'),
        path: ArtPath,
        crop: z
          .strictObject({
            x: z.int().min(0),
            y: z.int().min(0),
            width: z.int().min(1).max(MAX_SHEET_SIDE),
            height: z.int().min(1).max(MAX_SHEET_SIDE),
          })
          .optional(),
        width: FrameSide.optional().describe('New width; the height follows'),
      }),
      summarize: ({ name, path }) => `Saves ${name} as ${path}`,
      execute: async ({ name, path, crop, width }) => {
        const attachments = host.attachments()
        const found = attachments.findLast((attachment) => attachment.name === name)
        if (!found) {
          throw new ToolError(
            `There is no attachment "${name}". Attached: ${attachments.map((a) => a.name).join(', ') || 'nothing'}`,
          )
        }
        const picture = await host.decode(found.bytes)
        const part = crop ? cropImage(picture, crop.x, crop.y, crop.width, crop.height) : picture
        const result = width === undefined ? part : resizeTo(part, width)
        if (Math.max(result.width, result.height) > MAX_SHEET_SIDE) {
          throw new ToolError(`That is too large: at most ${MAX_SHEET_SIDE}px on a side`)
        }
        store(path, result, [result])
        return host.withPicture(`Saved ${path}: ${result.width}x${result.height}`, result)
      },
    }),
  ]
}
