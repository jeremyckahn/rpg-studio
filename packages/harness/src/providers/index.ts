import { type ProviderSettings } from '../settings.ts'
import { createAnthropicProvider } from './anthropic.ts'
import { createOpenAiProvider } from './openai.ts'
import { type FetchLike, type ModelProvider } from './types.ts'

let created = 0

/** Connects to the model the settings describe. Nothing is sent until the first request. */
export const createProvider = (settings: ProviderSettings, fetcher?: FetchLike): ModelProvider => {
  // Replies are replayed exactly only to the connection that produced them: signed reasoning is
  // tied to a model and an account, and a changed key may be a different account.
  created += 1
  const source = `${settings.protocol}#${created}`
  return settings.protocol === 'anthropic'
    ? createAnthropicProvider(settings, source, fetcher)
    : createOpenAiProvider(settings, source, fetcher)
}

export { ProviderError, type ProviderErrorKind } from './errors.ts'
export type * from './types.ts'
