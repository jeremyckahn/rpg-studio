import { parsePluginManifest } from '@rpgstudio/core'

import { type FilesReadCapability } from './editorHost.ts'

/** One plugin's files as they were when they were looked at, so what is trusted is what runs. */
export interface PluginCode {
  readonly id: string
  readonly name: string
  readonly files: Readonly<Record<string, string>>
  /** Changes whenever any file of the plugin does. */
  readonly fingerprint: string
}

/**
 * Which plugin code the user has agreed to run. A game plugin runs in the editor's own page, where
 * it can reach whatever the page can: the open project and its folder, and a stored API key. So
 * code that came with a project is not run until the user says so.
 *
 * Trust is given to the code, not to the plugin's name or the project: changed files ask again.
 */
export interface PluginTrust {
  inspect: (ids: readonly string[]) => Promise<readonly PluginCode[]>
  isTrusted: (plugin: PluginCode) => boolean
  trust: (plugins: readonly PluginCode[]) => void
}

/** Thrown instead of running code the user has not agreed to. */
export class UntrustedPluginsError extends Error {
  readonly plugins: readonly PluginCode[]

  constructor(plugins: readonly PluginCode[]) {
    super(`Not run without your permission: ${plugins.map(({ name }) => name).join(', ')}`)
    this.name = 'UntrustedPluginsError'
    this.plugins = plugins
  }
}

const STORAGE_KEY = 'rpgstudio.trustedPlugins'
/** Enough for years of plugin edits without growing for ever. */
const MAX_REMEMBERED = 500
const HASH_PREFIX = 'sha256:'

const fingerprintOf = async (text: string): Promise<string> => {
  // Browsers offer hashing on https and localhost only. Elsewhere the text itself identifies the
  // code, and is not remembered after the page closes.
  const { subtle } = globalThis.crypto as { readonly subtle?: SubtleCrypto }
  if (!subtle) return text
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text))
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0'))
  return `${HASH_PREFIX}${hex.join('')}`
}

const nameOf = (id: string, manifest: string | undefined): string => {
  try {
    return parsePluginManifest(manifest ?? '').name
  } catch {
    return id
  }
}

export const createPluginTrust = (
  read: Pick<FilesReadCapability, 'list' | 'readText'>,
  storage: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage,
): PluginTrust => {
  const load = (): readonly string[] => {
    try {
      const saved: unknown = JSON.parse(storage().getItem(STORAGE_KEY) ?? '[]')
      return Array.isArray(saved) ? saved.filter((item) => typeof item === 'string') : []
    } catch {
      return []
    }
  }
  let trusted = load()

  return {
    inspect: (ids) => {
      // Read before anything is awaited: the files must not change between the plugins.
      const found = ids.map((id) => {
        const paths = read
          .list()
          .filter((path) => path.startsWith(`plugins/${id}/`))
          .toSorted()
        return {
          id,
          files: Object.fromEntries(paths.map((path) => [path, read.readText(path) ?? ''])),
        }
      })
      return Promise.all(
        found.map(async ({ id, files }) => ({
          id,
          name: nameOf(id, files[`plugins/${id}/manifest.json`]),
          files,
          fingerprint: await fingerprintOf(JSON.stringify([id, Object.entries(files)])),
        })),
      )
    },
    isTrusted: ({ fingerprint }) => trusted.includes(fingerprint),
    trust: (plugins) => {
      trusted = [...new Set([...trusted, ...plugins.map(({ fingerprint }) => fingerprint)])]
      const lasting = trusted.filter((item) => item.startsWith(HASH_PREFIX)).slice(-MAX_REMEMBERED)
      try {
        storage().setItem(STORAGE_KEY, JSON.stringify(lasting))
      } catch {
        // Without storage it is asked again next time.
      }
    },
  }
}
