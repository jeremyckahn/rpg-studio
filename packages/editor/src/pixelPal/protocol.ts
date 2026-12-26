import { z } from 'zod'

/**
 * The messages exchanged with the embedded Pixel Pal page (`index.html?embed`). Pixel Pal defines
 * them, in the "Embedding" section of its README; these schemas validate what it sends.
 */
export const HostMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('pixel-pal:open'),
    id: z.string(),
    name: z.string(),
    /** The `.piskel` document as JSON text, including every layer and frame. */
    piskel: z.string(),
  }),
  z.strictObject({ type: z.literal('pixel-pal:save'), id: z.string() }),
])
export type HostMessage = z.infer<typeof HostMessageSchema>

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const MAX_BYTES = 64 * 1024 * 1024

export const PixelPalMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('pixel-pal:ready') }),
  z.strictObject({ type: z.literal('pixel-pal:opened'), id: z.string() }),
  z.strictObject({
    type: z.literal('pixel-pal:saved'),
    /** Absent when the user saved from inside Pixel Pal. */
    id: z.string().optional(),
    piskel: z.string().min(2).max(MAX_BYTES),
    /** Every frame, flattened across layers, side by side as one PNG. */
    png: z
      .instanceof(Uint8Array)
      .refine(
        (bytes) =>
          bytes.length <= MAX_BYTES && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte),
        'Not a PNG',
      ),
    width: z.int().min(1).max(4096),
    height: z.int().min(1).max(4096),
    frames: z.int().min(1).max(4096),
  }),
  z.strictObject({
    type: z.literal('pixel-pal:error'),
    id: z.string().optional(),
    message: z.string().max(2000),
  }),
])
export type PixelPalMessage = z.infer<typeof PixelPalMessageSchema>
