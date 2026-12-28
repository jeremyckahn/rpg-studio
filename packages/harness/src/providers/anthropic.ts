// Types only: the SDK itself is loaded when it is first needed.
import type Anthropic from '@anthropic-ai/sdk'
import type * as Sdk from '@anthropic-ai/sdk'

import { type ContentPart, type Message } from '../messages.ts'
import { type ProviderSettings } from '../settings.ts'
import { type ToolSpec } from '../tool.ts'
import { ProviderError, abortError, httpError, networkError } from './errors.ts'
import { type JsonObject } from './json.ts'
import {
  type FetchLike,
  type ModelProvider,
  type ModelReply,
  type ModelRequest,
  type StopKind,
} from './types.ts'

type SdkModule = typeof Sdk

/** Used when the endpoint does not describe the model (a proxy, say). */
const DEFAULT_MAX_OUTPUT = 16_000
/** Plenty for the largest map or script, and short enough to notice a runaway reply. */
const MAX_OUTPUT = 64_000

/** The SDK adds `/v1` itself, and people paste addresses with and without it. */
export const normalizeAnthropicUrl = (url: string): string =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/v1(?:\/messages)?$/, '')

const toBlock = (
  part: ContentPart,
): Anthropic.Messages.TextBlockParam | Anthropic.Messages.ImageBlockParam =>
  part.type === 'text'
    ? { type: 'text', text: part.text }
    : {
        type: 'image',
        source: { type: 'base64', media_type: part.mediaType, data: part.data },
      }

/** The API refuses empty text blocks. */
const toBlocks = (content: readonly ContentPart[]) =>
  content.filter((part) => part.type !== 'text' || part.text.trim() !== '').map(toBlock)

const asInput = (input: unknown): JsonObject =>
  typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as JsonObject) : {}

/** Converts the conversation. Tool results and what the user says next share one user message. */
export const toAnthropicMessages = (
  messages: readonly Message[],
  source: string,
): Anthropic.Messages.MessageParam[] =>
  messages.reduce<Anthropic.Messages.MessageParam[]>((done, message) => {
    if (message.role === 'assistant') {
      const content =
        message.native?.source === source
          ? (message.native.content as Anthropic.Messages.ContentBlockParam[])
          : [
              ...(message.text.trim() ? [{ type: 'text' as const, text: message.text }] : []),
              ...message.toolCalls.map((call) => ({
                type: 'tool_use' as const,
                id: call.id,
                name: call.name,
                input: asInput(call.input),
              })),
            ]
      return content.length > 0 ? [...done, { role: 'assistant', content }] : done
    }
    const content: Anthropic.Messages.ContentBlockParam[] =
      message.role === 'user'
        ? toBlocks(message.content)
        : message.results.map((result) => ({
            type: 'tool_result',
            tool_use_id: result.callId,
            content: toBlocks(result.content),
            ...(result.isError ? { is_error: true } : {}),
          }))
    const last = done.at(-1)
    return last?.role === 'user' && Array.isArray(last.content)
      ? [...done.slice(0, -1), { role: 'user', content: [...last.content, ...content] }]
      : [...done, { role: 'user', content }]
  }, [])

const STOPS: Readonly<Record<string, StopKind>> = {
  tool_use: 'tools',
  max_tokens: 'length',
  refusal: 'refusal',
  model_context_window_exceeded: 'context',
  // The reply broke its own format; the API says to discard it, and that resending can work.
  schema_enforcement_failed: 'retry',
}

interface Capabilities {
  readonly contextWindow?: number
  readonly images?: boolean
  readonly maxOutput: number
  readonly adaptiveThinking: boolean
  readonly effort: boolean
}

const UNKNOWN: Capabilities = {
  maxOutput: DEFAULT_MAX_OUTPUT,
  adaptiveThinking: false,
  effort: false,
}

/** The Claude API through the official SDK, which is loaded only when it is first needed. */
export const createAnthropicProvider = (
  settings: ProviderSettings,
  source: string,
  fetcher?: FetchLike,
): ModelProvider => {
  const baseURL = normalizeAnthropicUrl(settings.baseUrl)
  const official = new URL(baseURL).hostname === 'api.anthropic.com'
  let connection: Promise<{ sdk: SdkModule; client: Anthropic }> | undefined
  let capabilities: Promise<Capabilities> | undefined

  const connect = (): Promise<{ sdk: SdkModule; client: Anthropic }> => {
    connection ??= import('@anthropic-ai/sdk').then((sdk) => ({
      sdk,
      client: new sdk.default({
        apiKey: settings.apiKey || 'none',
        authToken: null,
        baseURL,
        // The key is the user's own and stays in their browser: it is sent only to the endpoint
        // they chose. There is no RPG Studio server that could hold it instead.
        dangerouslyAllowBrowser: true,
        // The agent loop retries, so that it can show the user that it is waiting.
        maxRetries: 0,
        ...(fetcher ? { fetch: fetcher } : {}),
      }),
    }))
    return connection
  }

  const translate = (sdk: SdkModule, error: unknown, signal: AbortSignal | undefined): Error => {
    if (signal?.aborted || error instanceof sdk.APIUserAbortError) return abortError()
    if (error instanceof sdk.APIConnectionError) return networkError(baseURL, error)
    if (error instanceof sdk.APIError) {
      const status: unknown = error.status
      const detail = error.apiMessage ?? error.message
      // An error that arrives inside the stream has a type but no HTTP status.
      if (typeof status === 'number') {
        return httpError(status, detail, error.headers as Headers | undefined, error)
      }
      return error.type === 'rate_limit_error'
        ? httpError(429, detail, undefined, error)
        : error.type === 'invalid_request_error'
          ? httpError(400, detail, undefined, error)
          : httpError(500, detail, undefined, error)
    }
    return error instanceof Error ? error : new Error(String(error))
  }

  const lookUp = async (signal?: AbortSignal): Promise<Capabilities> => {
    const { client } = await connect()
    const info = await client.models.retrieve(settings.model, undefined, { signal })
    const can = info.capabilities
    return {
      ...(info.max_input_tokens ? { contextWindow: info.max_input_tokens } : {}),
      ...(can ? { images: can.image_input.supported } : {}),
      maxOutput: Math.min(info.max_tokens ?? DEFAULT_MAX_OUTPUT, MAX_OUTPUT),
      adaptiveThinking: can?.thinking.types.adaptive.supported ?? false,
      effort: can?.effort.supported ?? false,
    }
  }
  /** A model the endpoint does not describe still works, with nothing optional switched on. */
  const learn = (signal?: AbortSignal): Promise<Capabilities> => {
    capabilities ??= lookUp(signal).catch(() => {
      // Forget the failure, so that a passing problem does not limit the whole conversation.
      capabilities = undefined
      return UNKNOWN
    })
    return capabilities
  }

  const toTool = (tool: ToolSpec): Anthropic.Messages.Tool => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema as Anthropic.Messages.Tool.InputSchema,
    // Large inputs (maps, scripts) then stream instead of arriving in one late burst. Other
    // servers that speak this format may not know the field.
    ...(official ? { eager_input_streaming: true } : {}),
  })

  const send = async (request: ModelRequest): Promise<ModelReply> => {
    const { sdk, client } = await connect()
    const known = await learn(request.signal)
    if (request.signal.aborted) throw abortError()
    try {
      const stream = client.messages.stream(
        {
          model: settings.model,
          max_tokens: known.maxOutput,
          system: request.system,
          messages: toAnthropicMessages(request.messages, source),
          tools: request.tools.map(toTool),
          // Caches everything up to the newest message; each turn then pays for what is new.
          cache_control: { type: 'ephemeral' },
          ...(known.adaptiveThinking
            ? { thinking: { type: 'adaptive', display: 'summarized' } }
            : {}),
          ...(settings.effort && known.effort
            ? { output_config: { effort: settings.effort } }
            : {}),
        },
        { signal: request.signal },
      )
      stream.on('text', (delta) => request.onText?.(delta))
      stream.on('thinking', (delta) => request.onThinking?.(delta))
      const message = await stream.finalMessage()
      return {
        message: {
          role: 'assistant',
          text: message.content
            .flatMap((block) => (block.type === 'text' ? [block.text] : []))
            .join('\n\n'),
          toolCalls: message.content.flatMap((block) =>
            block.type === 'tool_use'
              ? [{ id: block.id, name: block.name, input: block.input }]
              : [],
          ),
          native: { source, content: message.content },
        },
        stop: STOPS[message.stop_reason ?? ''] ?? 'end',
        ...(message.stop_details?.explanation ? { detail: message.stop_details.explanation } : {}),
        usage: {
          inputTokens:
            message.usage.input_tokens +
            (message.usage.cache_read_input_tokens ?? 0) +
            (message.usage.cache_creation_input_tokens ?? 0),
          cachedTokens: message.usage.cache_read_input_tokens ?? 0,
          outputTokens: message.usage.output_tokens,
        },
      }
    } catch (error) {
      // Tool input that was not valid JSON fails while it streams, as a plain SDK error.
      const garbled = error instanceof sdk.AnthropicError && !(error instanceof sdk.APIError)
      if (garbled && !request.signal.aborted) {
        throw new ProviderError('bad-response', `The reply was garbled: ${error.message}`, {
          cause: error,
        })
      }
      throw translate(sdk, error, request.signal)
    }
  }

  return {
    protocol: 'anthropic',
    model: settings.model,
    profile: async (signal) => {
      const { contextWindow, images } = await learn(signal)
      return {
        ...(contextWindow === undefined ? {} : { contextWindow }),
        ...(images === undefined ? {} : { images }),
      }
    },
    listModels: async (signal) => {
      const { sdk, client } = await connect()
      try {
        const page = await client.models.list({ limit: 100 }, { signal })
        return page.data.map((model) => ({
          id: model.id,
          name: model.display_name,
          ...(model.max_input_tokens ? { contextWindow: model.max_input_tokens } : {}),
        }))
      } catch (error) {
        throw translate(sdk, error, signal)
      }
    },
    send,
  }
}
