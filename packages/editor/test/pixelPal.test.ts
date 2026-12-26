// @vitest-environment jsdom
import {
  type RgbaImage,
  createDefaultTilesetPng,
  decodePng,
  encodePng,
  matricesToPiskel,
  parsePiskel,
} from '@rpgstudio/core'
import { describe, expect, it, vi } from 'vitest'

import { createPixelPalBridge, decodeImageWithCore } from '../src/pixelPal/bridge'
import { HostMessageSchema, PixelPalMessageSchema } from '../src/pixelPal/protocol'
import { connectTextureInvalidation } from '../src/pixelPal/textureInvalidation'
import { createAssetStore } from '../src/project/assetStore'
import { recorder } from './helpers'

const ORIGIN = 'http://localhost:5173'

const pixel = (r: number, g: number, b: number): RgbaImage => ({
  width: 2,
  height: 2,
  data: Uint8Array.from([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]),
})

const setup = (files: Record<string, string | Uint8Array> = {}) => {
  const assets = createAssetStore()
  Object.entries(files).forEach(([path, data]) => {
    assets.write(path, data)
  })
  const posted = recorder<unknown>()
  const frame = {
    postMessage: (message: unknown) => {
      posted.record(message)
    },
  } as unknown as Window
  const listeners = new EventTarget()
  const bridge = createPixelPalBridge({
    target: () => frame,
    origin: ORIGIN,
    files: {
      readText: (path) => assets.readText(path),
      readBytes: (path) => assets.readBytes(path),
      write: (path, data) => {
        assets.write(path, data)
      },
    },
    listenOn: {
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        listeners.addEventListener(type, listener)
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        listeners.removeEventListener(type, listener)
      },
    },
    decodeImage: decodeImageWithCore,
  })
  /** Delivers a message as if it came from the Pixel Pal iframe. */
  const fromPixelPal = (
    data: unknown,
    overrides: { origin?: string; source?: unknown } = {},
  ): void => {
    const event = Object.assign(new Event('message'), {
      data,
      origin: overrides.origin ?? ORIGIN,
      source: 'source' in overrides ? overrides.source : frame,
    })
    listeners.dispatchEvent(event)
  }
  const ready = (): void => {
    fromPixelPal({ type: 'pixel-pal:ready' })
  }
  return { assets, bridge, posted, fromPixelPal, ready }
}

const savedMessage = (png: Uint8Array, piskel = '{"modelVersion":2}', id?: string) => ({
  type: 'pixel-pal:saved',
  ...(id ? { id } : {}),
  piskel,
  png,
  width: 2,
  height: 2,
  frames: 1,
})

describe('pixel pal protocol', () => {
  it('accepts well-formed messages in both directions', () => {
    expect(
      HostMessageSchema.safeParse({
        type: 'pixel-pal:open',
        id: 'a',
        name: 'x',
        piskel: '{}',
      }).success,
    ).toBe(true)
    expect(PixelPalMessageSchema.safeParse({ type: 'pixel-pal:ready' }).success).toBe(true)
    expect(PixelPalMessageSchema.safeParse(savedMessage(createDefaultTilesetPng())).success).toBe(
      true,
    )
  })

  it('rejects messages from other sources, unknown types, extra fields and non-PNG data', () => {
    expect(PixelPalMessageSchema.safeParse({ type: 'someone-else:ready' }).success).toBe(false)
    expect(PixelPalMessageSchema.safeParse({ type: 'pixel-pal:eval', code: '1' }).success).toBe(
      false,
    )
    expect(PixelPalMessageSchema.safeParse({ type: 'pixel-pal:ready', extra: 1 }).success).toBe(
      false,
    )
    const notPng = {
      ...savedMessage(createDefaultTilesetPng()),
      png: new TextEncoder().encode('<script>alert(1)</script>'),
    }
    expect(PixelPalMessageSchema.safeParse(notPng).success).toBe(false)
    expect(
      PixelPalMessageSchema.safeParse({ ...savedMessage(createDefaultTilesetPng()), width: 0 })
        .success,
    ).toBe(false)
  })
})

describe('pixel pal bridge', () => {
  it('queues the open request until Pixel Pal says it is ready, then sends the .piskel document', async () => {
    const png = encodePng(pixel(10, 20, 30))
    const { bridge, posted, ready, fromPixelPal } = setup({ 'img/characters/hero.png': png })
    const opening = bridge.open('img/characters/hero.png')
    await vi.waitFor(() => {
      expect(bridge.isReady()).toBe(false)
    })
    expect(posted.values).toEqual([])

    ready()
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(1)
    })
    const message = HostMessageSchema.parse(posted.values[0])
    expect(message).toMatchObject({ type: 'pixel-pal:open', name: 'hero' })
    const document = parsePiskel(message.type === 'pixel-pal:open' ? message.piskel : '')
    expect(document).toMatchObject({ name: 'hero', width: 2, height: 2 })
    expect([...(document.frames[0]?.data ?? [])]).toEqual([...pixel(10, 20, 30).data])

    fromPixelPal({ type: 'pixel-pal:opened', id: message.id })
    await expect(opening).resolves.toBeUndefined()
  })

  it('prefers an existing .piskel so layers and frames survive', async () => {
    const piskel = matricesToPiskel(
      'walk',
      [
        { palette: ['#ff0000'], width: 1, height: 1, pixels: [0] },
        { palette: ['#00ff00'], width: 1, height: 1, pixels: [0] },
      ],
      6,
    )
    const { bridge, posted, ready, fromPixelPal } = setup({
      'img/characters/walk.png': encodePng(pixel(0, 0, 0)),
      'img/characters/walk.piskel': piskel,
    })
    ready()
    const opening = bridge.open('img/characters/walk.png')
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(1)
    })
    const message = HostMessageSchema.parse(posted.values[0])
    expect(message.type === 'pixel-pal:open' && message.piskel).toBe(piskel)
    fromPixelPal({ type: 'pixel-pal:opened', id: message.id })
    await opening
  })

  it('can open from the .piskel path itself', async () => {
    const piskel = matricesToPiskel('x', [
      { palette: ['#ffffff'], width: 1, height: 1, pixels: [0] },
    ])
    const { bridge, posted, ready, fromPixelPal } = setup({ 'img/a/x.piskel': piskel })
    ready()
    const opening = bridge.open('img/a/x.piskel')
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(1)
    })
    fromPixelPal({ type: 'pixel-pal:opened', id: 'req-1' })
    await opening
  })

  it('fails clearly when there is nothing to open', async () => {
    const { bridge } = setup()
    await expect(bridge.open('img/missing.png')).rejects.toThrow(
      /missing\.png is not in the project/,
    )
  })

  it('writes the saved PNG and .piskel into the project and reports what it saved', async () => {
    const original = encodePng(pixel(1, 2, 3))
    const { bridge, assets, posted, ready, fromPixelPal } = setup({
      'img/characters/hero.png': original,
    })
    ready()
    const opening = bridge.open('img/characters/hero.png')
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(1)
    })
    fromPixelPal({ type: 'pixel-pal:opened', id: 'req-1' })
    await opening

    const saved = recorder<unknown>()
    bridge.onSaved(saved.record)
    const saving = bridge.save()
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(2)
    })
    const request = HostMessageSchema.parse(posted.values[1])
    expect(request.type).toBe('pixel-pal:save')

    const edited = encodePng(pixel(200, 100, 50))
    fromPixelPal(savedMessage(edited, '{"modelVersion":2,"edited":true}', request.id))
    await expect(saving).resolves.toEqual({
      base: 'img/characters/hero',
      width: 2,
      height: 2,
      frames: 1,
    })
    expect(decodePng(assets.readBytes('img/characters/hero.png') ?? new Uint8Array()).data[0]).toBe(
      200,
    )
    expect(assets.readText('img/characters/hero.piskel')).toBe('{"modelVersion":2,"edited":true}')
    expect(saved.values).toEqual([{ base: 'img/characters/hero', width: 2, height: 2, frames: 1 }])
  })

  it('handles saves started with Ctrl+S inside Pixel Pal, which carry no request id', async () => {
    const { bridge, assets, posted, ready, fromPixelPal } = setup({
      'img/a/s.png': encodePng(pixel(1, 1, 1)),
    })
    ready()
    const opening = bridge.open('img/a/s.png')
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(1)
    })
    fromPixelPal({ type: 'pixel-pal:opened', id: 'req-1' })
    await opening
    const saved = recorder<unknown>()
    bridge.onSaved(saved.record)
    fromPixelPal(savedMessage(encodePng(pixel(9, 9, 9))))
    expect(saved.values).toHaveLength(1)
    expect(assets.has('img/a/s.piskel')).toBe(true)
  })

  it('ignores messages from the wrong origin, the wrong window, or in the wrong shape', () => {
    const { bridge, assets, posted, fromPixelPal } = setup({
      'img/a/s.png': encodePng(pixel(1, 1, 1)),
    })
    const errors = recorder<string>()
    bridge.onError(errors.record)
    const readyListener = vi.fn()
    bridge.onReady(readyListener)

    fromPixelPal({ type: 'pixel-pal:ready' }, { origin: 'https://evil.example' })
    fromPixelPal({ type: 'pixel-pal:ready' }, { source: {} })
    fromPixelPal({ type: 'pixel-pal:ready', extra: true })
    fromPixelPal('ready')
    fromPixelPal(null)
    expect(readyListener).not.toHaveBeenCalled()
    expect(bridge.isReady()).toBe(false)

    // Even a perfectly shaped save is refused from an untrusted sender, so it cannot write files.
    fromPixelPal(savedMessage(encodePng(pixel(5, 5, 5))), { origin: 'https://evil.example' })
    fromPixelPal(savedMessage(encodePng(pixel(5, 5, 5))), { source: {} })
    expect(assets.list()).toEqual(['img/a/s.png'])
    expect(posted.values).toEqual([])
    expect(errors.values).toEqual([])
  })

  it('reports an error from Pixel Pal and rejects the pending request', async () => {
    const { bridge, ready, fromPixelPal, posted } = setup({
      'img/a/s.png': encodePng(pixel(1, 1, 1)),
    })
    ready()
    const errors = recorder<string>()
    bridge.onError(errors.record)
    const opening = bridge.open('img/a/s.png')
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(1)
    })
    fromPixelPal({ type: 'pixel-pal:error', id: 'req-1', message: 'Cannot open the document' })
    await expect(opening).rejects.toThrow('Cannot open the document')
    expect(errors.values).toEqual(['Cannot open the document'])
  })

  it('refuses to store a save when nothing is open', () => {
    const { bridge, assets, fromPixelPal } = setup()
    const errors = recorder<string>()
    bridge.onError(errors.record)
    fromPixelPal(savedMessage(encodePng(pixel(1, 1, 1))))
    expect(errors.values).toEqual(['Nothing is open in the sprite editor'])
    expect(assets.list()).toEqual([])
  })

  it('stops listening and rejects pending work when disposed', async () => {
    const { bridge, ready, fromPixelPal, posted } = setup({
      'img/a/s.png': encodePng(pixel(1, 1, 1)),
    })
    ready()
    const opening = bridge.open('img/a/s.png')
    await vi.waitFor(() => {
      expect(posted.values).toHaveLength(1)
    })
    bridge.dispose()
    await expect(opening).rejects.toThrow(/closed/)
    const listener = vi.fn()
    bridge.onError(listener)
    fromPixelPal({ type: 'pixel-pal:error', message: 'late' })
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('live texture hot-reloading', () => {
  it('resets the texture cache whenever any asset changes', () => {
    const assets = createAssetStore()
    const invalidate = vi.fn()
    const stop = connectTextureInvalidation(assets, invalidate)
    assets.write('img/characters/hero.png', 'a') // a sprite saved from Pixel Pal
    expect(invalidate).toHaveBeenCalledTimes(1)
    assets.write('img/characters/hero.png', 'b')
    assets.remove('img/characters/hero.png')
    assets.replaceAll({ 'img/x.png': Uint8Array.of(1) })
    expect(invalidate).toHaveBeenCalledTimes(4)
    stop()
    assets.write('img/y.png', 'c')
    expect(invalidate).toHaveBeenCalledTimes(4)
  })
})
