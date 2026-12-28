import { type ProviderSettings, ProviderSettingsSchema } from '@rpgstudio/harness'
import { z } from 'zod'

/**
 * When the assistant has to ask before it acts.
 *
 * - `risky`: only for what Undo cannot bring back or what leaves the project (the default).
 * - `edits`: before every change.
 * - `never`: not at all, except for plugin code, which always asks.
 */
export const ApprovalModeSchema = z.enum(['risky', 'edits', 'never'])
export type ApprovalMode = z.infer<typeof ApprovalModeSchema>

export const AiSettingsSchema = z.strictObject({
  provider: ProviderSettingsSchema,
  /** The preset the form was filled in from, only to show it again. */
  preset: z.string().default('custom'),
  approval: ApprovalModeSchema.default('risky'),
  /** Keep the API key after the browser is closed. */
  rememberKey: z.boolean().default(false),
})
export type AiSettings = z.infer<typeof AiSettingsSchema>

const SETTINGS_KEY = 'rpgstudio.ai.settings'
const API_KEY = 'rpgstudio.ai.key'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export interface SettingsStores {
  /** Survives closing the browser. */
  readonly local: Store
  /** Gone when the tab closes. */
  readonly session: Store
}

export interface AiSettingsStorage {
  readonly load: () => AiSettings | null
  /** False when the browser refused to store it; the settings then last until the page closes. */
  readonly save: (settings: AiSettings) => boolean
  readonly clear: () => void
}

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * Connection settings, kept in the browser and never in the project, so that sharing a project
 * cannot share a key. The key is stored apart from the rest: for this tab only, unless the user
 * asks to be remembered.
 */
export const createAiSettingsStorage = (
  stores: () => SettingsStores = () => ({ local: localStorage, session: sessionStorage }),
): AiSettingsStorage => {
  /** Private windows and strict settings make storage throw; the assistant works without it. */
  const attempt = <T>(action: (stores: SettingsStores) => T, fallback: T): T => {
    try {
      return action(stores())
    } catch {
      return fallback
    }
  }
  return {
    load: () =>
      attempt(({ local, session }) => {
        const text = local.getItem(SETTINGS_KEY)
        const saved = text === null ? null : parse(text)
        if (typeof saved !== 'object' || saved === null || !('provider' in saved)) return null
        const apiKey = session.getItem(API_KEY) ?? local.getItem(API_KEY) ?? ''
        const provider = { ...(saved.provider as ProviderSettings), apiKey }
        const parsed = AiSettingsSchema.safeParse({ ...saved, provider })
        return parsed.success ? parsed.data : null
      }, null),
    save: (settings) =>
      attempt(({ local, session }) => {
        const { apiKey, ...provider } = settings.provider
        const [keep, drop] = settings.rememberKey ? [local, session] : [session, local]
        drop.removeItem(API_KEY)
        if (apiKey) keep.setItem(API_KEY, apiKey)
        else keep.removeItem(API_KEY)
        local.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, provider }))
        return true
      }, false),
    clear: () => {
      attempt(({ local, session }) => {
        local.removeItem(SETTINGS_KEY)
        local.removeItem(API_KEY)
        session.removeItem(API_KEY)
      }, undefined)
    },
  }
}
