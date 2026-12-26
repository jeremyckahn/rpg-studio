import { describe, expect, it } from 'vitest'

import { pixelPalFiles } from '../scripts/pixelPalPlugin'

describe('embedding the pixel-pal package', () => {
  const files = pixelPalFiles()
  const text = (path: string): string => new TextDecoder().decode(files.get(path))

  it('ships every file its page asks for', () => {
    const local = [...text('index.html').matchAll(/(?:src|href)="\.\/([^"]+)"/g)].map(
      (match) => match[1],
    )
    expect(local.length).toBeGreaterThan(3)
    expect(local.filter((path) => path !== undefined && !files.has(path))).toEqual([])
  })

  it('leaves out its service worker and keeps the licenses', () => {
    expect([...files.keys()].filter((path) => /^sw\.js|^workbox/.test(path))).toEqual([])
    expect(text('LICENSE.txt')).toContain('GNU GENERAL PUBLIC LICENSE')
    expect(files.has('licenses.md')).toBe(true)
  })

  it('is a version that can be embedded', () => {
    const scripts = [...files.keys()].filter((path) => path.endsWith('.js'))
    expect(scripts.some((path) => text(path).includes('pixel-pal:ready'))).toBe(true)
  })
})
