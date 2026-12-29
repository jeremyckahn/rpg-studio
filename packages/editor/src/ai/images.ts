import { type RgbaImage, bytesToBase64, decodePng, encodePng, scaleImage } from '@rpgstudio/core'
import { type ImagePart } from '@rpgstudio/harness'

import { type ImageDecoder, decodeImageInBrowser } from '../project/decodeImage.ts'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47]

/** Width and height from a PNG's header, without decoding it. Undefined for other formats. */
export const readImageSize = (
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | undefined => {
  if (bytes.length < 24 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
    return undefined
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

/** Decodes with our own codec, and leaves what it cannot read (palettes, JPEG) to the browser. */
export const decodeImage: ImageDecoder = async (bytes) => {
  try {
    return decodePng(bytes)
  } catch {
    return decodeImageInBrowser(bytes)
  }
}

/** The longest side a picture is sent with. Models shrink larger ones themselves, less crisply. */
const MAX_SIDE = 1_200
/** Pixel art is unreadable to a model at its own size, so small pictures are enlarged to this. */
const TARGET_SIDE = 512

/** Every `factor`th pixel, for an overview of something too large to show whole. */
const thin = (image: RgbaImage, factor: number): RgbaImage => {
  const width = Math.max(1, Math.floor(image.width / factor))
  const height = Math.max(1, Math.floor(image.height / factor))
  const source = new Uint32Array(Uint8Array.from(image.data).buffer)
  const data = Uint32Array.from(
    { length: width * height },
    (_, index) =>
      source[Math.floor(index / width) * factor * image.width + (index % width) * factor] ?? 0,
  )
  return { width, height, data: new Uint8Array(data.buffer) }
}

/** A picture for the model: scaled by a whole factor, up or down, to a size it can read. */
export const toImagePart = (image: RgbaImage): ImagePart => {
  const side = Math.max(image.width, image.height)
  const sized =
    side > MAX_SIDE
      ? thin(image, Math.ceil(side / MAX_SIDE))
      : scaleImage(image, Math.max(1, Math.min(16, Math.floor(TARGET_SIDE / side))))
  return { type: 'image', mediaType: 'image/png', data: bytesToBase64(encodePng(sized)) }
}
