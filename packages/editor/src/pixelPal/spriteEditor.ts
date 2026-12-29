// Only the whole-statement form is erased; `import { type … }` would load the package with the app.
import type * as pixelPalPackage from 'pixel-pal'
import { type Unsubscribe } from '@rpgstudio/core'

/** The `pixel-pal` package. It is large and draws on a canvas, so it is loaded when first needed. */
export type PixelPalModule = typeof pixelPalPackage
type SavedSprite = pixelPalPackage.SavedSprite
type SpriteFile = pixelPalPackage.SpriteFile

export interface SpriteFiles {
  readBytes: (path: string) => Uint8Array | undefined
  readText: (path: string) => string | undefined
  write: (path: string, data: Uint8Array | string) => void
}

/** The bytes of a sprite's `.png` and `.piskel`. Every write to a file makes a new array. */
type Source = readonly [Uint8Array | undefined, Uint8Array | undefined]

/** A sprite, named with its project because every project has its own `img/hero.png`. */
export interface SpriteRef {
  /** Path without extension: `<base>.png` and `<base>.piskel` hold the sprite. */
  readonly base: string
  /** `editorUi.projectNumber` of the project it belongs to. */
  readonly project: number
}

interface HeldSprite extends SpriteRef {
  /** The files as last read or written, to notice when something else changes them. */
  readonly source: Source
}

export interface SpriteEditorState {
  /** Null until Pixel Pal has loaded. */
  readonly pixelPal: PixelPalModule | null
  /** The sprite in the editor. */
  readonly held: HeldSprite | null
  readonly opening: SpriteRef | null
  /** The last sprite that could not be opened. */
  readonly failed: (HeldSprite & { readonly message: string }) | null
  /** The drawing differs from what was opened or last saved to the project. */
  readonly unsaved: boolean
}

export interface SpriteEditor {
  /** The project's files, as the plugin's declared capabilities give them. */
  readonly files: SpriteFiles
  getState: () => SpriteEditorState
  subscribe: (listener: () => void) => Unsubscribe
  /** Reads a sprite from the project into Pixel Pal, dropping what is there. The outcome is in the state. */
  open: (sprite: SpriteRef) => Promise<void>
  /** Saves as Ctrl+S inside Pixel Pal does. */
  save: () => Promise<void>
  /** Pixel Pal's `onSave`: writes both files into the project. Returns the sprite's base path. */
  store: (sprite: SavedSprite) => string
  /** Whether the project's files are no longer the ones that were opened or saved here. */
  isOutdated: (held: HeldSprite) => boolean
}

export const spriteBase = (path: string): string => path.replace(/\.(png|piskel)$/i, '')

export const isSameSprite = (a: SpriteRef | null, b: SpriteRef | null): boolean =>
  a !== null && b !== null && a.base === b.base && a.project === b.project

const loadPackage = async (): Promise<PixelPalModule> => {
  const [loaded] = await Promise.all([import('pixel-pal'), import('pixel-pal/styles.css')])
  return loaded
}

/**
 * Connects Pixel Pal to the project's files. It outlives the panel, as Pixel Pal's drawing does, so
 * switching to another workspace and back loses nothing. Opening reads the `.piskel` document
 * (layers and frames included) or, without one, the PNG. A save writes both files, which resets
 * the texture cache, so the map shows the new art at once.
 */
export const createSpriteEditor = ({
  files,
  load = loadPackage,
}: {
  readonly files: SpriteFiles
  readonly load?: () => Promise<PixelPalModule>
}): SpriteEditor => {
  let state: SpriteEditorState = {
    pixelPal: null,
    held: null,
    opening: null,
    failed: null,
    unsaved: false,
  }
  let listeners: readonly (() => void)[] = []

  const update = (patch: Partial<SpriteEditorState>): void => {
    state = { ...state, ...patch }
    listeners.forEach((listener) => {
      listener()
    })
  }

  const sourceOf = (base: string): Source => [
    files.readBytes(`${base}.png`),
    files.readBytes(`${base}.piskel`),
  ]

  const loadPixelPal = async (): Promise<PixelPalModule> => {
    if (state.pixelPal) return state.pixelPal
    const loaded = await load().catch(() => {
      throw new Error('The sprite editor could not be loaded. Reload the page to try again.')
    })
    // Two sprites opened in quick succession both wait for the first load.
    if (state.pixelPal) return state.pixelPal
    loaded.pixelPal.subscribe(() => {
      const unsaved = loaded.pixelPal.hasUnsavedChanges()
      if (unsaved !== state.unsaved) update({ unsaved })
    })
    update({ pixelPal: loaded })
    return loaded
  }

  const fileFor = (base: string): SpriteFile => {
    const name = base.slice(base.lastIndexOf('/') + 1)
    const piskel = files.readText(`${base}.piskel`)
    if (piskel !== undefined) return { name, piskel }
    const image = files.readBytes(`${base}.png`)
    if (!image) throw new Error(`${base}.png is not in the project`)
    return { name, image }
  }

  return {
    files,
    getState: () => state,
    subscribe: (listener) => {
      listeners = [...listeners, listener]
      return () => {
        listeners = listeners.filter((candidate) => candidate !== listener)
      }
    },
    open: async ({ base, project }) => {
      const sprite: SpriteRef = { base, project }
      update({ opening: sprite, failed: null })
      const isLatest = (): boolean => state.opening === sprite
      const source = sourceOf(base)
      try {
        const { pixelPal } = await loadPixelPal()
        if (!isLatest()) return
        await pixelPal.open(fileFor(base))
        // Set even when another sprite is on its way: until that one has opened, this is what a
        // save would write.
        update({ held: { ...sprite, source }, ...(isLatest() ? { opening: null } : {}) })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        update({
          held: null,
          ...(isLatest() ? { opening: null, failed: { ...sprite, source, message } } : {}),
        })
      }
    },
    save: async () => {
      if (!state.pixelPal) throw new Error('Nothing is open in the sprite editor')
      await state.pixelPal.pixelPal.save()
    },
    store: ({ png, piskel }) => {
      const { held } = state
      if (!held) throw new Error('Nothing is open in the sprite editor')
      files.write(`${held.base}.png`, png)
      files.write(`${held.base}.piskel`, piskel)
      update({ held: { ...held, source: sourceOf(held.base) } })
      return held.base
    },
    isOutdated: ({ base, source }) =>
      sourceOf(base).some((bytes, index) => bytes !== source[index]),
  }
}
