import { type RgbaImage } from '@rpgstudio/core'

/** Decodes an image file into raw pixels. */
export type ImageDecoder = (bytes: Uint8Array) => Promise<RgbaImage>

/** The browser's own decoder, for whatever image formats it supports. */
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
