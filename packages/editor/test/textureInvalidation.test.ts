import { describe, expect, it, vi } from 'vitest'

import { connectTextureInvalidation } from '../src/pixelPal/textureInvalidation'
import { createAssetStore } from '../src/project/assetStore'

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
