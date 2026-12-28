import { type PluginManifest, PluginManifestSchema, loadPluginPackage } from '@rpgstudio/core'
import {
  type EngineCapabilities,
  createEnginePluginManager,
  createHeadlessGame,
} from '@rpgstudio/engine'
import { type Tool, ToolError, defineTool } from '@rpgstudio/harness'
import { z } from 'zod'

import { type ToolHost } from '../toolHost.ts'

const MAX_CODE = 200_000
/** Two seconds of game time: enough for a system that throws to throw. */
const TRIAL_TICKS = 120

const Code = z.string().min(1).max(MAX_CODE)
const Identity = PluginManifestSchema.shape

export const pluginTools = (host: ToolHost): readonly Tool[] => {
  const { assets } = host
  const enable = (plugins: readonly string[]): void => {
    host.apply([{ type: 'project/updateMeta', payload: { changes: { plugins } } }])
  }

  /** Loads the plugin into a game nobody sees and lets it run, so broken code is never stored. */
  const tryOut = async (files: Readonly<Record<string, string>>): Promise<void> => {
    const registration = await loadPluginPackage<EngineCapabilities>(files, 'engine')
    const project = host.project()
    const headless = createHeadlessGame({ ...project, meta: { ...project.meta, plugins: [] } })
    const manager = createEnginePluginManager(headless.game, { audio: headless.audio })
    manager.register(registration)
    await manager.initialize()
    Array.from({ length: TRIAL_TICKS }).forEach(() => {
      headless.game.tick({ direction: null, confirm: false })
    })
    await manager.teardown()
  }

  return [
    defineTool({
      name: 'read_plugin',
      description: 'The manifest and code of a plugin in the project.',
      kind: 'read',
      parameters: z.strictObject({ id: Identity.id }),
      execute: ({ id }) =>
        assets
          .list()
          .filter((path) => path.startsWith(`plugins/${id}/`))
          .map((path) => `--- ${path}\n${assets.readText(path) ?? ''}`)
          .join('\n') || `There is no plugin ${id}`,
    }),
    defineTool({
      name: 'write_plugin',
      description:
        'Adds or replaces a game plugin: JavaScript that runs inside the finished game, for rules the engine does not have. The user must approve the code each time. It is tried out first, and nothing is stored if it fails. Read the `plugins` guide first, and prefer events where they are enough.',
      kind: 'guarded',
      parameters: z.strictObject({
        id: Identity.id.describe('For example mygame.day-night'),
        name: Identity.name,
        version: Identity.version.default('1.0.0'),
        description: z.string().max(1000),
        capabilities: z.array(z.enum(['events', 'schemas', 'log', 'ecs', 'audio'])),
        dependencies: Identity.dependencies,
        code: Code.describe('engine.js: an ES module without imports; default export {initialize}'),
        shared: Code.optional().describe('shared.js, when several parts share code'),
      }),
      summarize: ({ id }) =>
        `Adds the plugin ${id}, whose code runs in this browser and in the game`,
      execute: async ({ code, shared, ...identity }) => {
        const manifest: PluginManifest = {
          ...identity,
          schemas: [],
          entries: {
            engine: 'engine.js',
            ...(shared === undefined ? {} : { shared: 'shared.js' }),
          },
        }
        const files = {
          'manifest.json': JSON.stringify(manifest, null, 2),
          'engine.js': code,
          ...(shared === undefined ? {} : { 'shared.js': shared }),
        }
        const { plugins } = host.project().meta
        const missing = identity.dependencies.filter((id) => !plugins.includes(id))
        if (missing.length > 0) throw new ToolError(`Not in the project: ${missing.join(', ')}`)
        // With dependencies it would need the other plugins too, so only the Play tab can tell.
        if (identity.dependencies.length === 0) {
          await tryOut(files).catch((error: unknown) => {
            const { message, cause } = error instanceof Error ? error : new Error(String(error))
            const reason = cause instanceof Error ? `${message}: ${cause.message}` : message
            throw new ToolError(`Nothing was stored. The plugin failed when tried out: ${reason}`)
          })
        }
        Object.entries(files).forEach(([file, text]) => {
          assets.write(`plugins/${manifest.id}/${file}`, text)
        })
        // The user has just read and approved exactly this code. Before it is enabled, so that an
        // open Play tab does not ask about it.
        const { pluginTrust } = host
        if (pluginTrust) pluginTrust.trust(await pluginTrust.inspect([manifest.id]))
        if (!plugins.includes(manifest.id)) enable([...plugins, manifest.id])
        return `Stored and enabled ${manifest.id}. It runs in the Play tab and in exported games.`
      },
    }),
    defineTool({
      name: 'remove_plugin',
      description: 'Disables a plugin and deletes its files.',
      kind: 'risky',
      parameters: z.strictObject({ id: Identity.id }),
      summarize: ({ id }) => `Removes the plugin ${id}`,
      execute: ({ id }) => {
        const { plugins } = host.project().meta
        const files = assets.list().filter((path) => path.startsWith(`plugins/${id}/`))
        if (!plugins.includes(id) && files.length === 0) {
          throw new ToolError(`There is no plugin ${id}`)
        }
        if (plugins.includes(id)) enable(plugins.filter((plugin) => plugin !== id))
        files.forEach((path) => {
          assets.remove(path)
        })
        return `Removed ${id}`
      },
    }),
  ]
}
