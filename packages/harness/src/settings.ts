import { z } from 'zod'

/**
 * How to talk to a model. `anthropic` is the Claude API; `openai` is the chat-completions
 * format that OpenAI, OpenRouter, Ollama, LM Studio, vLLM and most others speak.
 */
export const ProtocolSchema = z.enum(['anthropic', 'openai'])
export type Protocol = z.infer<typeof ProtocolSchema>

export const EffortSchema = z.enum(['low', 'medium', 'high'])
export type Effort = z.infer<typeof EffortSchema>

const isHttpUrl = (text: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol)
  } catch {
    return false
  }
}

export const ProviderSettingsSchema = z.strictObject({
  protocol: ProtocolSchema,
  baseUrl: z
    .string()
    .trim()
    .refine(isHttpUrl, { error: 'Enter a full address that starts with https:// or http://' }),
  /** Empty for a local model that needs none. */
  apiKey: z.string().trim().default(''),
  model: z.string().trim().min(1, { error: 'Choose a model' }),
  /** Tokens the model can take in. Only needed when the endpoint does not say. */
  contextWindow: z.int().min(4_000).max(10_000_000).optional(),
  /** How hard the model thinks. Absent leaves it to the provider. */
  effort: EffortSchema.optional(),
  /** Whether the model can look at pictures. */
  images: z.boolean().default(true),
})
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>

export interface ProviderPreset {
  readonly id: string
  readonly name: string
  readonly protocol: Protocol
  readonly baseUrl: string
  /** Filled in when the preset is chosen; empty means the user picks from the endpoint's list. */
  readonly model: string
  readonly needsKey: boolean
  /** Where to get a key, or how to set up a local server. */
  readonly help: string
}

/** Starting points for the settings form. Any other endpoint works too. */
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'anthropic',
    name: 'Claude (Anthropic)',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-opus-5-6',
    needsKey: true,
    help: 'Create a key at platform.claude.com.',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: '',
    needsKey: true,
    help: 'Create a key at platform.openai.com.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: '',
    needsKey: true,
    help: 'One key for models from many companies. Create it at openrouter.ai/keys.',
  },
  {
    id: 'ollama',
    name: 'Ollama (on this computer)',
    protocol: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    model: '',
    needsKey: false,
    help: 'Start Ollama with OLLAMA_ORIGINS set to this page’s address, and pick a model that supports tools.',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (on this computer)',
    protocol: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    model: '',
    needsKey: false,
    help: 'Start the local server in LM Studio and turn on CORS in its settings.',
  },
  {
    id: 'custom',
    name: 'Another endpoint',
    protocol: 'openai',
    baseUrl: '',
    model: '',
    needsKey: false,
    help: 'Any address that speaks the OpenAI chat-completions or the Anthropic messages format.',
  },
]
