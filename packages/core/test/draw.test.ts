import { describe, expect, it } from 'vitest'

import {
  CollisionFlags,
  DrawError,
  type DrawOp,
  DrawOpSchema,
  type RgbaImage,
  createEmptyMap,
  cropImage,
  pasteImage,
  renderDrawing,
  renderMapImage,
  scaleImage,
  sliceSheet,
} from '../src'

const PALETTE = { r: '#ff0000', b: '#0000ff', g: '#00ff00' }

/** The frame as text: palette letters, `.` for transparent, `?` for anything else. */
const asText = (image: RgbaImage): string[] =>
  Array.from({ length: image.height }, (_, y) =>
    Array.from({ length: image.width }, (_, x) => {
      const at = (y * image.width + x) * 4
      const [r, g, b, a] = image.data.subarray(at, at + 4)
      if (a === 0) return '.'
      return r === 255 && !g && !b ? 'r' : b === 255 && !r && !g ? 'b' : g === 255 && !r ? 'g' : '?'
    }).join(''),
  )

const draw = (width: number, height: number, ...ops: readonly unknown[]): string[] => {
  const parsed: readonly DrawOp[] = ops.map((op) => DrawOpSchema.parse(op))
  const [frame] = renderDrawing({ width, height, palette: PALETTE, frames: [parsed] })
  return asText(frame!)
}

describe('renderDrawing', () => {
  it('draws rows of palette characters, leaving dots and spaces alone', () => {
    expect(
      draw(3, 2, { op: 'fill', color: 'b' }, { op: 'pixels', x: 1, rows: ['r.', ' r'] }),
    ).toEqual(['brb', 'bbr'])
  })

  it('draws shapes, clipped to the frame', () => {
    expect(draw(4, 3, { op: 'rect', x: 1, y: 1, w: 9, h: 9, color: 'r' })).toEqual([
      '....',
      '.rrr',
      '.rrr',
    ])
    expect(draw(4, 4, { op: 'rect', x: 0, y: 0, w: 4, h: 4, color: 'r', outline: true })).toEqual([
      'rrrr',
      'r..r',
      'r..r',
      'rrrr',
    ])
    expect(draw(4, 4, { op: 'ellipse', x: 0, y: 0, w: 4, h: 4, color: '#ff0000' })).toEqual([
      '.rr.',
      'rrrr',
      'rrrr',
      '.rr.',
    ])
    expect(draw(3, 3, { op: 'line', x1: 0, y1: 0, x2: 2, y2: 2, color: 'b' })).toEqual([
      'b..',
      '.b.',
      '..b',
    ])
    expect(
      draw(3, 3, {
        op: 'polygon',
        points: [
          [0, 0],
          [2, 0],
          [0, 2],
        ],
        color: 'g',
      }),
    ).toEqual(['ggg', 'gg.', 'g..'])
  })

  it('changes what is there: flood, replace, erase, outline, mirror, symmetry, shift', () => {
    const corner = { op: 'pixels', rows: ['r..', 'r..', '...'] }
    expect(draw(3, 3, corner, { op: 'flood', x: 2, y: 2, color: 'b' })).toEqual([
      'rbb',
      'rbb',
      'bbb',
    ])
    expect(draw(3, 3, corner, { op: 'replace', from: 'r', to: 'g' })).toEqual(['g..', 'g..', '...'])
    expect(draw(3, 3, corner, { op: 'erase', x: 0, y: 0, w: 3, h: 1 })).toEqual([
      '...',
      'r..',
      '...',
    ])
    expect(draw(3, 3, corner, { op: 'outline', color: 'b' })).toEqual(['rb.', 'rb.', 'b..'])
    expect(draw(3, 3, corner, { op: 'mirror' })).toEqual(['..r', '..r', '...'])
    expect(draw(3, 3, corner, { op: 'symmetry' })).toEqual(['r.r', 'r.r', '...'])
    expect(draw(3, 3, corner, { op: 'symmetry', axis: 'y' })).toEqual(['r..', 'r..', 'r..'])
    expect(draw(3, 3, corner, { op: 'shift', dx: 1, dy: 1 })).toEqual(['...', '.r.', '.r.'])
  })

  it('is deterministic for noise and steps gradients', () => {
    const noise = { op: 'noise', x: 0, y: 0, w: 8, h: 8, color: 'r', density: 0.5, seed: 3 }
    expect(draw(8, 8, noise)).toEqual(draw(8, 8, noise))
    expect(draw(8, 8, noise).join('')).toMatch(/r/)
    expect(
      draw(1, 4, { op: 'gradient', x: 0, y: 0, w: 1, h: 4, from: 'r', to: 'b', steps: 2 }),
    ).toEqual(['r', 'r', 'b', 'b'])
  })

  it('starts frames from earlier frames or from existing art', () => {
    const base = renderDrawing({
      width: 2,
      height: 1,
      palette: PALETTE,
      frames: [[{ op: 'fill', color: 'g' }]],
    })
    const frames = renderDrawing({
      width: 2,
      height: 1,
      palette: PALETTE,
      base,
      frames: [
        [DrawOpSchema.parse({ op: 'pixels', rows: ['r'] })],
        [
          { op: 'copyFrame', frame: 0 },
          { op: 'mirror', axis: 'x' },
        ],
      ],
    })
    expect(frames.map(asText)).toEqual([['rg'], ['gr']])
  })

  it('explains drawings that cannot be drawn', () => {
    expect(() => draw(2, 2, { op: 'fill', color: 'z' })).toThrow(DrawError)
    expect(() => draw(2, 2, { op: 'fill', color: 'z' })).toThrow('it has: r b g')
    expect(() => draw(2, 2, { op: 'copyFrame', frame: 0 })).toThrow(/does not come before/)
    expect(
      DrawOpSchema.safeParse({ op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 'red' }).success,
    ).toBe(false)
  })
})

describe('image helpers', () => {
  const [image] = renderDrawing({
    width: 4,
    height: 2,
    palette: PALETTE,
    frames: [[DrawOpSchema.parse({ op: 'pixels', rows: ['rrbb', 'rrgg'] })]],
  })

  it('crops, pastes, slices and scales', () => {
    expect(asText(cropImage(image!, 1, 0, 2, 2))).toEqual(['rb', 'rg'])
    expect(asText(cropImage(image!, 3, 1, 2, 2))).toEqual(['g.', '..'])
    expect(sliceSheet(image!, 2, 2).map(asText)).toEqual([
      ['rr', 'rr'],
      ['bb', 'gg'],
    ])
    const blank = { width: 3, height: 2, data: new Uint8Array(24) }
    expect(asText(pasteImage(blank, image!, -2, 1))).toEqual(['...', 'bb.'])
    expect(asText(scaleImage(cropImage(image!, 1, 1, 2, 1), 2))).toEqual(['rrgg', 'rrgg'])
  })
})

describe('renderMapImage', () => {
  /** Two 16px tiles: 1 is red, 2 is blue. */
  const [tileset] = renderDrawing({
    width: 32,
    height: 16,
    palette: PALETTE,
    frames: [
      [
        DrawOpSchema.parse({ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: 'r' }),
        DrawOpSchema.parse({ op: 'rect', x: 16, y: 0, w: 16, h: 16, color: 'b' }),
      ],
    ],
  })
  const base = createEmptyMap({ id: 1, name: 'M', width: 3, height: 2 })
  const map = {
    ...base,
    layers: base.layers.map((layer, index) =>
      index === 1 ? { ...layer, data: [0, 2, 0, 0, 0, 0] } : layer,
    ),
    collision: [0, 0, CollisionFlags.SOLID, 0, 0, 0],
  }
  const image = (path: string) => (path === map.tileset ? tileset : undefined)
  const pixel = (picture: RgbaImage, x: number, y: number) => [
    ...picture.data.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 3),
  ]

  it('draws the layers in order at one pixel per pixel', () => {
    const picture = renderMapImage(map, { image })
    expect([picture.width, picture.height]).toEqual([48, 32])
    expect(pixel(picture, 0, 0)).toEqual([255, 0, 0])
    expect(pixel(picture, 20, 5)).toEqual([0, 0, 255])
  })

  it('draws a region, hides invisible layers and marks a missing tileset', () => {
    const region = { x: 1, y: 0, width: 1, height: 1 }
    expect(pixel(renderMapImage(map, { image, region }), 0, 0)).toEqual([0, 0, 255])
    const hidden = { ...map, layers: map.layers.map((layer) => ({ ...layer, visible: false })) }
    expect(pixel(renderMapImage(hidden, { image }), 0, 0)).toEqual([0, 0, 0])
    expect(pixel(renderMapImage(map, { image: () => undefined }), 0, 0)).toEqual([255, 0, 200])
  })

  it('annotates solid cells, events and coordinates in a margin', () => {
    const events = [{ id: 1, name: '', x: 0, y: 1, pages: [] }] as unknown as (typeof map)['events']
    const picture = renderMapImage({ ...map, events }, { image, annotate: true })
    expect([picture.width, picture.height]).toEqual([48 + 14, 32 + 14])
    expect(pixel(picture, 14 + 36, 14 + 4)).not.toEqual([255, 0, 0])
    expect(pixel(picture, 14, 14 + 16)).toEqual([255, 220, 40])
  })
})
