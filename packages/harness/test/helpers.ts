import { z } from 'zod'

import {
  type AgentEvent,
  type FetchLike,
  type Message,
  type ModelProvider,
  type ModelReply,
  type ModelRequest,
  type ProviderSettings,
  ProviderSettingsSchema,
  type ToolCall,
  defineTool,
} from '../src'

export const settings = (changes: Partial<ProviderSettings> = {}): ProviderSettings =>
  ProviderSettingsSchema.parse({
    protocol: 'openai',
    baseUrl: 'https://models.test/v1',
    apiKey: 'test-key',
    model: 'test-model',
    ...changes,
  })

/** A list that records what happened, for assertions. */
export const log = <T>() => {
  let entries: readonly T[] = []
  return {
    add: (entry: T): void => {
      entries = [...entries, entry]
    },
    all: () => entries,
  }
}

export interface SentRequest {
  readonly url: string
  readonly headers: Headers
  readonly body: Record<string, unknown> | undefined
}

/** A `fetch` that answers from a list and remembers what it was sent. */
export const fakeFetch = (respond: (request: SentRequest, index: number) => Response) => {
  const sent = log<SentRequest>()
  const fetcher: FetchLike = (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const body =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined
    const request = { url, headers: new Headers(init?.headers), body }
    const index = sent.all().length
    sent.add(request)
    try {
      return Promise.resolve(respond(request, index))
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
  }
  return { fetcher, sent: sent.all }
}

export const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

/** A server-sent event stream, cut into awkward pieces on purpose. */
export const sse = (events: readonly unknown[], named = false): Response => {
  const text = events
    .map((event) => {
      const data = typeof event === 'string' ? event : JSON.stringify(event)
      const name = named ? `event: ${(event as { type: string }).type}\n` : ''
      return `${name}data: ${data}\n\n`
    })
    .join('')
  const bytes = new TextEncoder().encode(text)
  const size = 7
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size))
      controller.close()
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

const usage = { inputTokens: 100, cachedTokens: 0, outputTokens: 10 }

export const say = (text: string, changes: Partial<ModelReply> = {}): ModelReply => ({
  message: { role: 'assistant', text, toolCalls: [] },
  stop: 'end',
  usage,
  ...changes,
})

export const callTools = (
  calls: readonly Omit<ToolCall, 'id'>[],
  changes: Partial<ModelReply> = {},
): ModelReply => ({
  message: {
    role: 'assistant',
    text: '',
    toolCalls: calls.map((call, index) => ({ id: `c${index + 1}`, ...call })),
  },
  stop: 'tools',
  usage,
  ...changes,
})

type Scripted = ModelReply | Error | ((request: ModelRequest) => ModelReply | Promise<ModelReply>)

/** A model that says what the script says. */
export const scriptedProvider = (
  script: readonly Scripted[],
  profile: { readonly contextWindow?: number } = {},
) => {
  const requests = log<{ readonly system: string; readonly messages: readonly Message[] }>()
  const provider: ModelProvider = {
    protocol: 'openai',
    model: 'scripted',
    profile: () => Promise.resolve(profile),
    listModels: () => Promise.resolve([]),
    send: async (request) => {
      const next = script[requests.all().length]
      requests.add({ system: request.system, messages: request.messages })
      if (next === undefined) throw new Error('The script has ended')
      if (next instanceof Error) throw next
      return typeof next === 'function' ? next(request) : next
    },
  }
  return { provider, requests: requests.all }
}

export const addTool = () => {
  const ran = log<number>()
  const tool = defineTool({
    name: 'add',
    description: 'Adds a number',
    kind: 'edit',
    parameters: z.strictObject({ amount: z.int().min(1), note: z.string().default('') }),
    summarize: ({ amount }) => `Adds ${amount}`,
    execute: ({ amount }) => {
      if (amount > 100) throw new Error('That is too much')
      ran.add(amount)
      return `Added ${amount}`
    },
  })
  return { tool, ran: ran.all }
}

export const eventLog = () => {
  const events = log<AgentEvent>()
  return {
    onEvent: events.add,
    types: () => events.all().map((event) => event.type),
    all: events.all,
  }
}

export const never = (): AbortSignal => new AbortController().signal
