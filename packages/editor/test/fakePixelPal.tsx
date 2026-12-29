import { type PixelPalProps, type SavedSprite, type SpriteFile } from 'pixel-pal'

import { type PixelPalModule } from '../src/pixelPal/spriteEditor.ts'

/**
 * Stands in for the `pixel-pal` package, which needs a real canvas. It keeps the package's contract:
 * a save goes through the component's `onSave`, and a failed open leaves no file open.
 */
export const createFakePixelPal = () => {
  let file: SpriteFile | null = null
  let opened: readonly SpriteFile[] = []
  let unsaved = false
  let refusal: string | null = null
  let gate: Promise<void> = Promise.resolve()
  let onSave: PixelPalProps['onSave'] | null = null
  let listeners: readonly (() => void)[] = []

  const setUnsaved = (next: boolean): void => {
    unsaved = next
    listeners.forEach((listener) => {
      listener()
    })
  }

  const PixelPal = (props: PixelPalProps) => {
    onSave = props.onSave
    return <div role="img" aria-label={`Drawing of ${file?.name ?? 'nothing'}`} />
  }

  const pixelPal: PixelPalModule['pixelPal'] = {
    open: async (next) => {
      await gate
      file = null
      if (refusal !== null) throw new Error(refusal)
      file = next
      opened = [...opened, next]
      setUnsaved(false)
    },
    save: async () => {
      if (!file) throw new Error('No file is open.')
      if (!onSave) throw new Error('Pixel Pal is not on the page, so nothing can be saved.')
      const sprite: SavedSprite = {
        piskel: `{"saved":"${file.name}"}`,
        png: Uint8Array.of(1, 2, 3),
        width: 2,
        height: 4,
        frames: 3,
      }
      await onSave(sprite)
      setUnsaved(false)
      return sprite
    },
    close: () => {
      file = null
      return Promise.resolve()
    },
    hasUnsavedChanges: () => unsaved,
    subscribe: (listener) => {
      listeners = [...listeners, listener]
      return () => {
        listeners = listeners.filter((candidate) => candidate !== listener)
      }
    },
  }

  return {
    module: { PixelPal, pixelPal } satisfies PixelPalModule,
    opened: () => opened,
    draw: () => {
      setUnsaved(true)
    },
    /** Every open fails with this message until it is null again. */
    refuse: (message: string | null) => {
      refusal = message
    },
    /** Holds back opens until the returned function runs. */
    hold: () => {
      const { promise, resolve } = Promise.withResolvers<undefined>()
      gate = promise
      return () => {
        resolve(undefined)
      }
    },
  }
}
