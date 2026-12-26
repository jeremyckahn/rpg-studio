import { type RgbaImage, type Unsubscribe, decodePng, serializePiskel } from '@rpgstudio/core'

import { type HostMessage, type PixelPalMessage, PixelPalMessageSchema } from './protocol.ts'

export interface SpriteFiles {
  readText: (path: string) => string | undefined
  readBytes: (path: string) => Uint8Array | undefined
  write: (path: string, data: Uint8Array | string) => void
}

/** Decodes any PNG the browser can show into raw pixels. */
export type ImageDecoder = (bytes: Uint8Array) => Promise<RgbaImage>

export interface PixelPalBridgeOptions {
  /** The window of the Pixel Pal iframe, or null while it is not loaded. */
  readonly target: () => Window | null
  /** Messages are accepted only from this origin (the editor's own). */
  readonly origin: string
  readonly files: SpriteFiles
  /** Where to listen for `message` events. Defaults to the editor's window. */
  readonly listenOn?: Pick<Window, 'addEventListener' | 'removeEventListener'>
  readonly decodeImage?: ImageDecoder
}

export interface SavedSprite {
  /** Path without extension: `<base>.png` and `<base>.piskel` were written. */
  readonly base: string
  readonly width: number
  readonly height: number
  readonly frames: number
}

export interface PixelPalBridge {
  /** Resolves once Pixel Pal has loaded the asset. Rejects if it reports an error. */
  open: (assetPath: string) => Promise<void>
  /** Asks Pixel Pal for its current document; resolves after the files are written. */
  save: () => Promise<SavedSprite>
  onError: (listener: (message: string) => void) => Unsubscribe
  onReady: (listener: () => void) => Unsubscribe
  /** Fires for every save, including ones started with Ctrl+S inside Pixel Pal. */
  onSaved: (listener: (sprite: SavedSprite) => void) => Unsubscribe
  isReady: () => boolean
  dispose: () => void
}

const baseOf = (path: string): string => path.replace(/\.(png|piskel)$/i, '')

/** The browser's own decoder, so palette PNGs and other variants work too. */
export const decodeImageInBrowser: ImageDecoder = async (bytes) => {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
  const canvas = document.createElement('canvas')
  canvas.setAttribute('width', String(bitmap.width))
  canvas.setAttribute('height', String(bitmap.height))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is not available')
  context.drawImage(bitmap, 0, 0)
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
  return { width: bitmap.width, height: bitmap.height, data: new Uint8Array(data.buffer) }
}

/**
 * The editor's side of the postMessage conversation with the embedded Pixel Pal
 * page. Opening an asset sends its `.piskel` document (layers and frames
 * included, or one built from the PNG); a save writes the updated `.png` and
 * `.piskel` into the project, which in turn resets the texture cache so the map
 * canvas shows the new art at once.
 */
export const createPixelPalBridge = ({
  target,
  origin,
  files,
  listenOn = window,
  decodeImage = decodeImageInBrowser,
}: PixelPalBridgeOptions): PixelPalBridge => {
  let ready = false
  let counter = 0
  let currentBase: string | null = null
  let pending: ReadonlyMap<
    string,
    { resolve: (value: PixelPalMessage) => void; reject: (error: Error) => void }
  > = new Map()
  let errorListeners: readonly ((message: string) => void)[] = []
  let readyListeners: readonly (() => void)[] = []
  let savedListeners: readonly ((sprite: SavedSprite) => void)[] = []
  let queued: HostMessage | null = null

  const send = (message: HostMessage): void => {
    const frame = target()
    if (!frame || !ready) {
      queued = message
      return
    }
    frame.postMessage(message, origin)
  }

  const request = (build: (id: string) => HostMessage): Promise<PixelPalMessage> => {
    counter += 1
    const id = `req-${counter}`
    return new Promise((resolve, reject) => {
      pending = new Map(pending).set(id, { resolve, reject })
      send(build(id))
    })
  }

  const take = (id: string | undefined) => {
    const waiter = id === undefined ? undefined : pending.get(id)
    pending = new Map([...pending].filter(([key]) => key !== id))
    return waiter
  }

  const report = (message: string): void => {
    errorListeners.forEach((listener) => {
      listener(message)
    })
  }

  const storeSaved = (
    message: Extract<PixelPalMessage, { type: 'pixel-pal:saved' }>,
  ): SavedSprite => {
    if (currentBase === null) throw new Error('Nothing is open in the sprite editor')
    files.write(`${currentBase}.png`, message.png)
    files.write(`${currentBase}.piskel`, message.piskel)
    return {
      base: currentBase,
      width: message.width,
      height: message.height,
      frames: message.frames,
    }
  }

  const onMessage = (event: Event): void => {
    const message = event as MessageEvent<unknown>
    if (message.origin !== origin || message.source !== target()) return
    const parsed = PixelPalMessageSchema.safeParse(message.data)
    if (!parsed.success) return
    const data = parsed.data

    switch (data.type) {
      case 'pixel-pal:ready': {
        ready = true
        readyListeners.forEach((listener) => {
          listener()
        })
        const waiting = queued
        queued = null
        if (waiting) send(waiting)
        return
      }
      case 'pixel-pal:opened':
        take(data.id)?.resolve(data)
        return
      case 'pixel-pal:saved': {
        const waiter = take(data.id)
        try {
          const sprite = storeSaved(data)
          savedListeners.forEach((listener) => {
            listener(sprite)
          })
          waiter?.resolve(data)
        } catch (error) {
          const failure = error instanceof Error ? error : new Error(String(error))
          report(failure.message)
          waiter?.reject(failure)
        }
        return
      }
      case 'pixel-pal:error':
        report(data.message)
        take(data.id)?.reject(new Error(data.message))
        return
    }
  }

  listenOn.addEventListener('message', onMessage)

  const documentFor = async (assetPath: string): Promise<{ name: string; piskel: string }> => {
    const base = baseOf(assetPath)
    const name = base.slice(base.lastIndexOf('/') + 1)
    const existing = files.readText(`${base}.piskel`)
    if (existing !== undefined) return { name, piskel: existing }

    const png = files.readBytes(`${base}.png`)
    if (!png) throw new Error(`${base}.png is not in the project`)
    const image = await decodeImage(png)
    return {
      name,
      piskel: serializePiskel({
        name,
        fps: 12,
        width: image.width,
        height: image.height,
        frames: [image],
      }),
    }
  }

  return {
    isReady: () => ready,
    open: async (assetPath) => {
      const { name, piskel } = await documentFor(assetPath)
      await request((id) => ({ type: 'pixel-pal:open', id, name, piskel }))
      // Only now, so a save that was already on its way still goes to the file it belongs to.
      currentBase = baseOf(assetPath)
    },
    save: async () => {
      const answer = await request((id) => ({ type: 'pixel-pal:save', id }))
      if (answer.type !== 'pixel-pal:saved' || currentBase === null)
        throw new Error('Pixel Pal did not return a document')
      return {
        base: currentBase,
        width: answer.width,
        height: answer.height,
        frames: answer.frames,
      }
    },
    onError: (listener) => {
      errorListeners = [...errorListeners, listener]
      return () => {
        errorListeners = errorListeners.filter((candidate) => candidate !== listener)
      }
    },
    onSaved: (listener) => {
      savedListeners = [...savedListeners, listener]
      return () => {
        savedListeners = savedListeners.filter((candidate) => candidate !== listener)
      }
    },
    onReady: (listener) => {
      readyListeners = [...readyListeners, listener]
      return () => {
        readyListeners = readyListeners.filter((candidate) => candidate !== listener)
      }
    },
    dispose: () => {
      listenOn.removeEventListener('message', onMessage)
      pending.forEach((waiter) => {
        waiter.reject(new Error('The sprite editor was closed'))
      })
      pending = new Map()
    },
  }
}

/** Used by tests and tooling that already have decoded pixels available. */
export const decodeImageWithCore: ImageDecoder = (bytes) => Promise.resolve(decodePng(bytes))
