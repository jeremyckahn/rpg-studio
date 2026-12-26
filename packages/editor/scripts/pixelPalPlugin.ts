import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join } from 'node:path'

import { type Plugin } from 'vite'

const PACKAGE = dirname(createRequire(import.meta.url).resolve('pixel-pal/package.json'))
const FOLDER = 'pixel-pal/'

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

/** Pixel Pal's own service worker, which it does not use when embedded: RPG Studio has one. */
const SERVICE_WORKER = /^(?:sw|workbox-[^/]*)\.js$/

/** Every file of the embedded editor, by its path under `pixel-pal/`. */
export const pixelPalFiles = (): ReadonlyMap<string, Uint8Array> => {
  const dist = join(PACKAGE, 'dist')
  const shipped = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [path.slice(dist.length + 1).replaceAll('\\', '/'), path] as const)
    .filter(([name]) => !SERVICE_WORKER.test(name))
    .map(([name, path]) => [name, readFileSync(path)] as const)
  // Pixel Pal is GPL-2.0; its license travels with every copy.
  return new Map([...shipped, ['LICENSE.txt', readFileSync(join(PACKAGE, 'LICENSE'))]])
}

/**
 * Ships the `pixel-pal` package (a prebuilt web page) unmodified with the editor, which shows it
 * in an iframe at `pixel-pal/index.html?embed`.
 *
 * - In `vite dev` the files are served from `node_modules`.
 * - In `vite build` they are emitted into the app bundle.
 */
export const pixelPal = (): Plugin => ({
  name: 'rpgstudio-pixel-pal',

  configureServer(server) {
    const files = pixelPalFiles()
    server.middlewares.use((request, response, next) => {
      const path = request.url?.split('?')[0] ?? ''
      const prefix = `${server.config.base}${FOLDER}`
      const name = path.slice(prefix.length)
      const source = path.startsWith(prefix) ? files.get(name) : undefined
      if (source === undefined) {
        next()
        return
      }
      response.writeHead(200, {
        'Content-Type': CONTENT_TYPES[extname(name)] ?? 'application/octet-stream',
      })
      response.end(source)
    })
  },

  generateBundle() {
    pixelPalFiles().forEach((source, name) => {
      this.emitFile({ type: 'asset', fileName: `${FOLDER}${name}`, source })
    })
  },
})
