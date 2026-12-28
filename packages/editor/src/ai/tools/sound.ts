import { MusicSchema, SoundSchema, renderMusic, renderSound } from '@rpgstudio/core'
import { type Tool, ToolError, defineTool } from '@rpgstudio/harness'
import { z } from 'zod'

import { audioPaths, type AudioTierName } from '../projectCheck.ts'
import { type ToolHost } from '../toolHost.ts'

const SoundName = z
  .string()
  .regex(/^[A-Za-z0-9][\w-]{0,63}$/, { error: 'Expected a file name without folder or extension' })
  .describe('The name events and maps use, without folder or extension')

export const soundTools = (host: ToolHost): readonly Tool[] => {
  const store = (tier: AudioTierName, name: string, wav: Uint8Array): string => {
    const path = `audio/${tier}/${name}.wav`
    // The engine prefers other formats, so a WAV beside one of them would never be heard.
    const heard = audioPaths(tier, name).find((candidate) => host.assets.has(candidate))
    if (heard !== undefined && heard !== path) {
      throw new ToolError(`${heard} already has that name and would be played instead`)
    }
    host.assets.write(path, wav)
    return path
  }
  return [
    defineTool({
      name: 'compose_music',
      description:
        'Writes chiptune music from notes and saves it as a sound file: bgm loops on a map, bgs is ambience under it, me is a short jingle. Read the `audio` guide first. You cannot hear it, so rely on simple harmony, and make every looping track the same number of beats.',
      kind: 'edit',
      parameters: z.strictObject({
        tier: z.enum(['bgm', 'bgs', 'me']).default('bgm'),
        name: SoundName,
        ...MusicSchema.shape,
      }),
      summarize: ({ name, tier = 'bgm' }) => `Composes ${tier}/${name}`,
      execute: ({ tier, name, ...music }) => {
        const rendered = renderMusic({ ...music, loop: tier === 'me' ? false : music.loop })
        if (!rendered.success) throw new ToolError(rendered.error)
        const { wav, seconds } = rendered.data
        const path = store(tier, name, wav)
        return `Saved ${path}, ${seconds.toFixed(1)} seconds. Use it as "${name}"`
      },
    }),
    defineTool({
      name: 'create_sound',
      description:
        'Makes a short sound effect from up to 8 layers and saves it for PlaySE: a chest, a door, a hit, a pickup.',
      kind: 'edit',
      parameters: z.strictObject({ name: SoundName, ...SoundSchema.shape }),
      summarize: ({ name }) => `Makes the sound se/${name}`,
      execute: ({ name, ...sound }) => {
        const { wav, seconds } = renderSound(sound)
        return `Saved ${store('se', name, wav)}, ${seconds.toFixed(1)} seconds. Use it as "${name}"`
      },
    }),
  ]
}
