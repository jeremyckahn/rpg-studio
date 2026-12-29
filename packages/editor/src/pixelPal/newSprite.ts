import { AssetPathSchema, type Result, type TileSize, encodePng, fail, ok } from '@rpgstudio/core'
import { z } from 'zod'

import { fileNameFor } from '../components/assetNames.ts'
import { spriteBase } from './spriteEditor.ts'

/** The largest side of a frame that Pixel Pal opens. */
const MAX_SPRITE_SIDE = 1024

export interface SpriteKind {
  readonly label: string
  readonly folder: string
  readonly hint: (tileSize: TileSize) => string
  /** A useful size to start from, in pixels. */
  readonly size: (tileSize: TileSize) => readonly [width: number, height: number]
}

/** The kinds of image a project has, each with its folder. The first is the default. */
export const SPRITE_KINDS: readonly SpriteKind[] = [
  {
    label: 'Character sheet',
    folder: 'img/characters',
    hint: () => 'Walking needs 3 poses across and 4 directions down.',
    size: (tileSize) => [tileSize * 3, tileSize * 4],
  },
  {
    label: 'Tileset image',
    folder: 'img/tilesets',
    hint: (tileSize) => `Each tile is ${tileSize}×${tileSize} pixels.`,
    size: (tileSize) => [tileSize * 8, tileSize * 8],
  },
  {
    label: 'Picture',
    folder: 'img/pictures',
    hint: () => 'Any size you like.',
    size: () => [128, 128],
  },
]

const Side = z.int().min(1).max(MAX_SPRITE_SIDE)
const NewSpriteSchema = z.strictObject({ path: AssetPathSchema, width: Side, height: Side })
export type NewSprite = z.infer<typeof NewSpriteSchema>

export interface NewSpriteErrors {
  readonly name?: string
  readonly size?: string
}

/** The file a sprite with this name goes into, or null while the name has nothing usable in it. */
export const newSpritePath = (folder: string, name: string): string | null => {
  const file = spriteBase(fileNameFor(name.trim()))
  return file === '' ? null : `${folder}/${file}.png`
}

/** Checks what was typed in the New sprite dialog against the files the project has (`paths`). */
export const checkNewSprite = (
  {
    folder,
    name,
    width,
    height,
  }: {
    readonly folder: string
    readonly name: string
    readonly width: number
    readonly height: number
  },
  paths: readonly string[],
): Result<NewSprite, NewSpriteErrors> => {
  const path = newSpritePath(folder, name)
  // Compared without case, because the project may be saved on a disk that ignores it. A `.piskel`
  // left on its own counts too: it would be opened instead of the new picture.
  const taken = paths.find(
    (existing) =>
      path !== null && spriteBase(existing).toLowerCase() === spriteBase(path).toLowerCase(),
  )
  const sprite = NewSpriteSchema.safeParse({ path, width, height })
  if (sprite.success && taken === undefined) return ok(sprite.data)
  const wrongSize = !Side.safeParse(width).success || !Side.safeParse(height).success
  return fail({
    ...(path === null
      ? { name: 'Give the sprite a name' }
      : taken !== undefined
        ? { name: `${taken} is already in the project` }
        : AssetPathSchema.safeParse(path).success
          ? {}
          : { name: 'This name cannot be used' }),
    ...(wrongSize
      ? { size: `Width and height must be whole numbers from 1 to ${MAX_SPRITE_SIDE}` }
      : {}),
  })
}

/** An empty picture to draw on. */
export const blankPng = (width: number, height: number): Uint8Array =>
  encodePng({ width, height, data: new Uint8Array(width * height * 4) })
