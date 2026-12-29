import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

import { type Plugin } from 'vite'

/** The licenses of the code and font inside the `pixel-pal` package's own bundle. */
export const readPixelPalNotices = (): string =>
  readFileSync(createRequire(import.meta.url).resolve('pixel-pal/licenses.md'), 'utf8')

/**
 * Ships those notices with the app. `licenses.md` lists the packages Vite bundles, Pixel Pal among
 * them, but cannot see what was bundled into a package before it was published.
 */
export const pixelPalNotices = (): Plugin => ({
  name: 'rpgstudio-pixel-pal-notices',
  apply: 'build',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'licenses-pixel-pal.md',
      source: readPixelPalNotices(),
    })
  },
})
