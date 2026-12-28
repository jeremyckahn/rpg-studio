import { z } from 'zod'

import {
  type AssistantMessage,
  type ContentPart,
  type Message,
  type ToolCall,
  contentText,
} from '../messages.ts'
import { type ProviderSettings } from '../settings.ts'
import { readEventData } from '../sse.ts'
import { ProviderError, abortError, httpError, isAbortError, networkError } from './errors.ts'
import { type JsonObject } from './json.ts'
import {
  type FetchLike,
  type ModelInfo,
  type ModelProfile,
  type ModelProvider,
  type ModelReply,
  type ModelRequest,
  type StopKind,
  type Usage,
} from './types.ts'

/** People paste the address of the endpoint itself as often as the address above it. */
export const normalizeOpenAiUrl = (url: string): string =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(?:chat\/completions|models)$/, '')

// Servers that speak this format add fields of their own and leave others out, so these
// schemas are loose, and everything the loop can do without is optional.
const ToolCallDeltaSchema = z.looseObject({
  index: z.number().nullish(),
  id: z.string().nullish(),
  function: z
    .looseObject({ name: z.string().nullish(), arguments: z.unknown().optional() })
    .nullish(),
  /** Gemini keeps its thought signatures here and wants them back. */
  extra_content: z.unknown().optional(),
})
const DeltaSchema = z.looseObject({
  content: z.string().nullish(),
  reasoning_content: z.string().nullish(),
  reasoning: z.string().nullish(),
  refusal: z.string().nullish(),
  tool_calls: z.array(ToolCallDeltaSchema).nullish(),
})
const UsageSchema = z.looseObject({
  prompt_tokens: z.number().nullish(),
  completion_tokens: z.number().nullish(),
  prompt_tokens_details: z.looseObject({ cached_tokens: z.number().nullish() }).nullish(),
})
const ChunkSchema = z.looseObject({
  choices: z
    .array(
      z.looseObject({
        delta: DeltaSchema.nullish(),
        /** Servers that ignore `stream: true` answer with a whole message instead. */
        message: DeltaSchema.nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .nullish(),
  usage: UsageSchema.nullish(),
  error: z.union([z.string(), z.looseObject({ message: z.string().nullish() })]).nullish(),
})
type Chunk = z.infer<typeof ChunkSchema>

const ModelListSchema = z.looseObject({
  data: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string().nullish(),
      context_length: z.number().nullish(),
      max_model_len: z.number().nullish(),
      architecture: z.looseObject({ input_modalities: z.array(z.string()).nullish() }).nullish(),
    }),
  ),
})

interface PartialCall {
  readonly id: string
  readonly name: string
  readonly args: string
  readonly index: number
  readonly extra?: unknown
}

interface Collected {
  readonly text: string
  readonly reasoning: string
  /** The field the reasoning came in, because it has to go back in the same one. */
  readonly reasoningField?: 'reasoning_content' | 'reasoning'
  readonly refusal: string
  readonly calls: readonly PartialCall[]
  readonly finish?: string
  readonly usage?: Usage
}

const EMPTY: Collected = { text: '', reasoning: '', refusal: '', calls: [] }

const argumentText = (value: unknown): string =>
  value === undefined || value === null
    ? ''
    : typeof value === 'string'
      ? value
      : JSON.stringify(value)

const addCall = (
  calls: readonly PartialCall[],
  delta: z.infer<typeof ToolCallDeltaSchema>,
): readonly PartialCall[] => {
  // A new id starts a new call even if the server numbers every call 0, as some do.
  const at = calls.findLastIndex((call) => call.index === (delta.index ?? call.index))
  const current = calls[at]
  const args = argumentText(delta.function?.arguments)
  const extra = delta.extra_content === undefined ? {} : { extra: delta.extra_content }
  const otherId = delta.id && current?.id && delta.id !== current.id
  // Whole calls without numbers or ids: a second name can only be a second call.
  const secondName = delta.index == null && !delta.id && delta.function?.name && current?.name
  if (!current || otherId || secondName) {
    return [
      ...calls,
      {
        id: delta.id ?? '',
        name: delta.function?.name ?? '',
        args,
        index: delta.index ?? calls.length,
        ...extra,
      },
    ]
  }
  return calls.with(at, {
    ...current,
    id: current.id || (delta.id ?? ''),
    name: current.name || (delta.function?.name ?? ''),
    args: current.args + args,
    ...extra,
  })
}

const collect = (sofar: Collected, chunk: Chunk): Collected => {
  const choice = chunk.choices?.[0]
  const delta = choice?.delta ?? choice?.message
  const field = delta?.reasoning_content
    ? ('reasoning_content' as const)
    : delta?.reasoning
      ? ('reasoning' as const)
      : undefined
  return {
    ...sofar,
    text: sofar.text + (delta?.content ?? ''),
    reasoning: sofar.reasoning + (field ? (delta?.[field] ?? '') : ''),
    ...(field ? { reasoningField: field } : {}),
    refusal: sofar.refusal + (delta?.refusal ?? ''),
    calls: (delta?.tool_calls ?? []).reduce(addCall, sofar.calls),
    ...(choice?.finish_reason ? { finish: choice.finish_reason } : {}),
    ...(chunk.usage
      ? {
          usage: {
            inputTokens: chunk.usage.prompt_tokens ?? 0,
            cachedTokens: chunk.usage.prompt_tokens_details?.cached_tokens ?? 0,
            outputTokens: chunk.usage.completion_tokens ?? 0,
          },
        }
      : {}),
  }
}

const parseArguments = (args: string): Pick<ToolCall, 'input' | 'malformed'> => {
  if (args.trim() === '') return { input: {} }
  try {
    return { input: JSON.parse(args) as unknown }
  } catch (error) {
    return {
      input: {},
      malformed: `The arguments were not valid JSON (${error instanceof Error ? error.message : String(error)}). Send the call again.`,
    }
  }
}

interface NativeMessage {
  readonly reasoning?: Readonly<Record<string, string>>
  readonly calls: readonly JsonObject[]
}

let generated = 0
/** Some local servers leave the id out, but every result has to name its call. */
const newCallId = (): string => `call_${(generated += 1).toString(36)}_${Date.now().toString(36)}`

const toReply = (collected: Collected, source: string): ModelReply => {
  const calls = collected.calls
    .filter((call) => call.name !== '')
    .map((call) => ({ ...call, id: call.id || newCallId() }))
  const stop: StopKind =
    collected.refusal || collected.finish === 'content_filter'
      ? 'refusal'
      : collected.finish === 'length'
        ? 'length'
        : // Not every server says `tool_calls`; the calls themselves are the surer sign.
          calls.length > 0
          ? 'tools'
          : 'end'
  const native: NativeMessage = {
    // Models that think between tool calls want their reasoning back while the calls are open.
    ...(collected.reasoningField && calls.length > 0
      ? { reasoning: { [collected.reasoningField]: collected.reasoning } }
      : {}),
    calls: calls.map((call) => ({
      id: call.id,
      type: 'function',
      function: {
        name: call.name,
        // Echoing arguments that are not JSON would make many servers refuse the request.
        arguments: parseArguments(call.args).malformed === undefined ? call.args || '{}' : '{}',
      },
      ...(call.extra === undefined ? {} : { extra_content: call.extra }),
    })),
  }
  const message: AssistantMessage = {
    role: 'assistant',
    text: collected.text,
    toolCalls: calls.map((call) => ({
      id: call.id,
      name: call.name,
      ...parseArguments(call.args),
    })),
    native: { source, content: native },
  }
  return {
    message,
    stop,
    ...(collected.refusal ? { detail: collected.refusal } : {}),
    usage: collected.usage ?? { inputTokens: 0, cachedTokens: 0, outputTokens: 0 },
  }
}

const toPart = (part: ContentPart): JsonObject =>
  part.type === 'text'
    ? { type: 'text', text: part.text }
    : { type: 'image_url', image_url: { url: `data:${part.mediaType};base64,${part.data}` } }

/** Plain text where possible: some servers accept nothing else. */
const toContent = (content: readonly ContentPart[]): string | JsonObject[] =>
  content.some((part) => part.type === 'image') ? content.map(toPart) : contentText(content)

/** Converts the conversation to chat-completions messages. */
export const toOpenAiMessages = (
  system: string,
  messages: readonly Message[],
  source: string,
): JsonObject[] => [
  { role: 'system', content: system },
  ...messages.flatMap((message): JsonObject[] => {
    switch (message.role) {
      case 'user':
        return [{ role: 'user', content: toContent(message.content) }]
      case 'assistant': {
        const native =
          message.native?.source === source ? (message.native.content as NativeMessage) : undefined
        const calls =
          native?.calls ??
          message.toolCalls.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
          }))
        return [
          {
            role: 'assistant',
            content: message.text || (calls.length > 0 ? null : ''),
            ...native?.reasoning,
            ...(calls.length > 0 ? { tool_calls: calls } : {}),
          },
        ]
      }
      case 'tool': {
        // Tool messages hold text only in this format, so pictures follow in a user message.
        const pictures = message.results.flatMap((result) =>
          result.content.filter((part) => part.type === 'image'),
        )
        return [
          ...message.results.map((result) => ({
            role: 'tool',
            tool_call_id: result.callId,
            content: `${result.isError ? 'Error: ' : ''}${contentText(result.content)}`,
          })),
          ...(pictures.length > 0
            ? [
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: 'The picture from the tool result above:' },
                    ...pictures.map(toPart),
                  ],
                },
              ]
            : []),
        ]
      }
    }
  }),
]

const errorDetail = async (response: Response): Promise<string> => {
  const text = await response.text().catch(() => '')
  try {
    const body = ChunkSchema.safeParse(JSON.parse(text))
    const error = body.success ? body.data.error : undefined
    const message = typeof error === 'string' ? error : error?.message
    return message ?? text
  } catch {
    // An HTML error page says nothing useful.
    return text.trimStart().startsWith('<') ? '' : text
  }
}

/** Any endpoint that speaks OpenAI's chat-completions format. */
export const createOpenAiProvider = (
  settings: ProviderSettings,
  source: string,
  fetcher: FetchLike = (input, init) => fetch(input, init),
): ModelProvider => {
  const baseUrl = normalizeOpenAiUrl(settings.baseUrl)
  /** Turned off for this endpoint after it refuses the option once. */
  let askForUsage = true
  let models: Promise<readonly z.infer<typeof ModelListSchema>['data'][number][]> | undefined

  const call = async (path: string, init: RequestInit): Promise<Response> => {
    let response: Response
    try {
      response = await fetcher(`${baseUrl}${path}`, {
        ...init,
        headers: {
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...(settings.apiKey ? { authorization: `Bearer ${settings.apiKey}` } : {}),
        },
      })
    } catch (error) {
      if (init.signal?.aborted || isAbortError(error)) throw abortError()
      throw networkError(baseUrl, error)
    }
    if (!response.ok) {
      throw httpError(response.status, await errorDetail(response), response.headers)
    }
    return response
  }

  const fetchModels = async (signal?: AbortSignal) => {
    const response = await call('/models', signal ? { signal } : {})
    const parsed = ModelListSchema.safeParse(await response.json().catch(() => undefined))
    if (!parsed.success) {
      throw new ProviderError('bad-response', 'The endpoint’s list of models could not be read.')
    }
    return parsed.data.data
  }

  const read = async (response: Response, request: ModelRequest): Promise<Collected> => {
    const take = (sofar: Collected, json: string): Collected => {
      let raw: unknown
      try {
        raw = JSON.parse(json)
      } catch {
        return sofar // keep-alive comments and the like
      }
      const chunk = ChunkSchema.safeParse(raw)
      if (!chunk.success) return sofar
      if (chunk.data.error) {
        const { error } = chunk.data
        const detail = typeof error === 'string' ? error : (error.message ?? '')
        throw httpError(500, detail)
      }
      const next = collect(sofar, chunk.data)
      if (next.text.length > sofar.text.length) request.onText?.(next.text.slice(sofar.text.length))
      if (next.reasoning.length > sofar.reasoning.length) {
        request.onThinking?.(next.reasoning.slice(sofar.reasoning.length))
      }
      return next
    }

    if (response.headers.get('content-type')?.includes('application/json')) {
      return take(EMPTY, await response.text())
    }
    if (!response.body) throw new ProviderError('bad-response', 'The reply was empty.')
    let collected = EMPTY
    for await (const data of readEventData(response.body)) {
      if (data.trim() === '[DONE]') break
      collected = take(collected, data)
    }
    return collected
  }

  const send = async (request: ModelRequest): Promise<ModelReply> => {
    const post = (withUsage: boolean): Promise<Response> =>
      call('/chat/completions', {
        method: 'POST',
        signal: request.signal,
        body: JSON.stringify({
          model: settings.model,
          stream: true,
          ...(withUsage ? { stream_options: { include_usage: true } } : {}),
          ...(settings.effort ? { reasoning_effort: settings.effort } : {}),
          messages: toOpenAiMessages(request.system, request.messages, source),
          ...(request.tools.length > 0
            ? {
                tools: request.tools.map((tool) => ({
                  type: 'function',
                  function: {
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.inputSchema,
                  },
                })),
              }
            : {}),
        }),
      })

    const response = await post(askForUsage).catch((error: unknown) => {
      const refused =
        askForUsage && error instanceof ProviderError && /stream_options/.test(error.message)
      if (!refused) throw error
      askForUsage = false
      return post(false)
    })
    try {
      const collected = await read(response, request)
      if (request.signal.aborted) throw abortError()
      if (collected === EMPTY) {
        throw new ProviderError('bad-response', 'The endpoint sent an empty reply.')
      }
      return toReply(collected, source)
    } catch (error) {
      if (request.signal.aborted || isAbortError(error)) throw abortError()
      if (error instanceof ProviderError) throw error
      throw new ProviderError('network', 'The connection was lost during the reply.', {
        cause: error,
      })
    }
  }

  return {
    protocol: 'openai',
    model: settings.model,
    profile: async (signal): Promise<ModelProfile> => {
      models ??= fetchModels(signal)
      const list = await models.catch(() => {
        models = undefined
        return []
      })
      const found = list.find((model) => model.id === settings.model)
      const contextWindow = found?.context_length ?? found?.max_model_len
      const modalities = found?.architecture?.input_modalities
      return {
        ...(contextWindow ? { contextWindow } : {}),
        ...(modalities ? { images: modalities.includes('image') } : {}),
      }
    },
    listModels: async (signal): Promise<readonly ModelInfo[]> =>
      (await fetchModels(signal)).map((model) => {
        const contextWindow = model.context_length ?? model.max_model_len
        return {
          id: model.id,
          name: model.name ?? model.id,
          ...(contextWindow ? { contextWindow } : {}),
        }
      }),
    send,
  }
}
