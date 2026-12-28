import { describe, expect, it } from 'vitest'

import { type Message, ProviderError, createProvider, textPart } from '../src'
import { fakeFetch, json, log, never, settings, sse } from './helpers'

const claude = (changes: Parameters<typeof settings>[0] = {}) =>
  settings({
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1/',
    model: 'claude-opus-5-6',
    ...changes,
  })

const supported = { supported: true }
const model = {
  id: 'claude-opus-5-6',
  type: 'model',
  display_name: 'Claude Opus 5.6',
  created_at: '2026-01-01T00:00:00Z',
  max_input_tokens: 1_000_000,
  max_tokens: 128_000,
  capabilities: {
    image_input: supported,
    effort: supported,
    thinking: { supported: true, types: { adaptive: supported, enabled: { supported: false } } },
  },
}

const reply = (
  blocks: readonly {
    readonly start: Record<string, unknown>
    readonly deltas: readonly unknown[]
  }[],
  stop: Record<string, unknown> = { stop_reason: 'end_turn' },
) =>
  sse(
    [
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-6',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 5, cache_read_input_tokens: 90, output_tokens: 1 },
        },
      },
      ...blocks.flatMap(({ start, deltas }, index) => [
        { type: 'content_block_start', index, content_block: start },
        ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })),
        { type: 'content_block_stop', index },
      ]),
      {
        type: 'message_delta',
        delta: { stop_sequence: null, ...stop },
        usage: { output_tokens: 7 },
      },
      { type: 'message_stop' },
    ],
    true,
  )

const text = (value: string) => ({
  start: { type: 'text', text: '' },
  deltas: [{ type: 'text_delta', text: value }],
})
const toolUse = (id: string, input: string) => ({
  start: { type: 'tool_use', id, name: 'add', input: {} },
  deltas: [{ type: 'input_json_delta', partial_json: input }],
})
const thinking = {
  start: { type: 'thinking', thinking: '', signature: '' },
  deltas: [
    { type: 'thinking_delta', thinking: 'Let me see' },
    { type: 'signature_delta', signature: 'signed' },
  ],
}

const hello: readonly Message[] = [{ role: 'user', content: [textPart('Hello')] }]
const request = (messages: readonly Message[] = hello) => ({
  system: 'You make games',
  messages,
  tools: [{ name: 'add', description: 'Adds', inputSchema: { type: 'object' } }],
  signal: never(),
})

/** Answers the model lookup, then hands out the replies. */
const server = (...replies: readonly (() => Response)[]) => {
  let next = 0
  return fakeFetch(({ url }) => {
    if (url.includes('/v1/models/')) return json(model)
    next += 1
    return replies[next - 1]?.() ?? json({}, 500)
  })
}
const messagesSent = (sent: ReturnType<typeof server>['sent']) =>
  sent().filter(({ url }) => url.endsWith('/v1/messages'))

describe('the Claude provider', () => {
  it('streams a reply, asking for what the model supports', async () => {
    const { fetcher, sent } = server(() => reply([thinking, text('Hello!')]))
    const [seen, thought] = [log<string>(), log<string>()]
    const result = await createProvider(claude({ effort: 'high' }), fetcher).send({
      ...request(),
      onText: seen.add,
      onThinking: thought.add,
    })
    expect(result).toMatchObject({
      stop: 'end',
      message: { text: 'Hello!', toolCalls: [] },
      usage: { inputTokens: 95, cachedTokens: 90, outputTokens: 7 },
    })
    expect(seen.all().join('')).toBe('Hello!')
    expect(thought.all().join('')).toBe('Let me see')
    const [message] = messagesSent(sent)
    expect(message?.url).toBe('https://api.anthropic.com/v1/messages')
    expect(message?.headers.get('authorization')).toBe('Bearer test-key')
    expect(message?.body).toMatchObject({
      model: 'claude-opus-5-6',
      max_tokens: 64_000,
      stream: true,
      system: 'You make games',
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: 'high' },
      cache_control: { type: 'ephemeral' },
      tools: [{ name: 'add', eager_input_streaming: true }],
    })
    expect(message?.body).not.toHaveProperty('temperature')
  })

  it('sends only what every compatible server knows when the model is not described', async () => {
    const { fetcher, sent } = fakeFetch(({ url }) =>
      url.includes('/models/') ? json({}, 404) : reply([text('Hi')]),
    )
    const proxy = claude({ baseUrl: 'https://proxy.test/anthropic', effort: 'low' })
    const provider = createProvider(proxy, fetcher)
    await provider.send(request())
    const body = sent().at(-1)?.body
    expect(sent().at(-1)?.url).toBe('https://proxy.test/anthropic/v1/messages')
    expect(body).not.toHaveProperty('thinking')
    expect(body).not.toHaveProperty('output_config')
    expect(JSON.stringify(body)).not.toContain('eager_input_streaming')
    expect(await provider.profile()).toEqual({})
  })

  it('replays its own replies unchanged and puts results and new words in one message', async () => {
    const { fetcher, sent } = server(
      () => reply([thinking, toolUse('t1', '{"amount":1}')], { stop_reason: 'tool_use' }),
      () => reply([text('Done')]),
    )
    const provider = createProvider(claude(), fetcher)
    const first = await provider.send(request())
    expect(first.stop).toBe('tools')
    expect(first.message.toolCalls).toEqual([{ id: 't1', name: 'add', input: { amount: 1 } }])
    const next: readonly Message[] = [
      ...hello,
      first.message,
      {
        role: 'tool',
        results: [
          {
            callId: 't1',
            name: 'add',
            isError: true,
            content: [textPart('No'), { type: 'image', mediaType: 'image/png', data: 'AAA' }],
          },
        ],
      },
      { role: 'user', content: [textPart('Try again')] },
    ]
    await provider.send(request(next))
    expect(messagesSent(sent)[1]?.body?.['messages']).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Let me see', signature: 'signed' },
          { type: 'tool_use', id: 't1', name: 'add', input: { amount: 1 } },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            is_error: true,
            content: [
              { type: 'text', text: 'No' },
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } },
            ],
          },
          { type: 'text', text: 'Try again' },
        ],
      },
    ])

    // Signed thinking belongs to one account and model, so a new connection leaves it out.
    const other = server(() => reply([text('Hi')]))
    await createProvider(claude(), other.fetcher).send(request(next))
    const rebuilt = JSON.stringify(messagesSent(other.sent)[0]?.body?.['messages'])
    expect(rebuilt).toContain('"tool_use"')
    expect(rebuilt).not.toContain('signed')
  })

  it('maps every way a reply can end', async () => {
    const stops = {
      end_turn: 'end',
      max_tokens: 'length',
      refusal: 'refusal',
      model_context_window_exceeded: 'context',
      schema_enforcement_failed: 'retry',
    } as const
    for (const [stop_reason, stop] of Object.entries(stops)) {
      const { fetcher } = server(() =>
        reply([text('x')], {
          stop_reason,
          ...(stop === 'refusal'
            ? { stop_details: { type: 'refusal', category: null, explanation: 'Because' } }
            : {}),
        }),
      )
      const result = await createProvider(claude(), fetcher).send(request())
      expect(result.stop, stop_reason).toBe(stop)
      expect(result.detail).toBe(stop === 'refusal' ? 'Because' : undefined)
    }
  })

  it('translates the SDK’s errors and does not retry by itself', async () => {
    const failing = (status: number, message: string) =>
      server(() =>
        json({ type: 'error', error: { type: 'x', message } }, status, { 'retry-after': '2' }),
      )
    const cases = [
      [401, 'invalid x-api-key', 'auth'],
      [400, 'prompt is too long: 1200000 tokens', 'context'],
      [400, 'Your credit balance is too low', 'billing'],
      [429, 'Slow down', 'rate-limit'],
      [529, 'Overloaded', 'server'],
    ] as const
    for (const [status, message, kind] of cases) {
      const { fetcher, sent } = failing(status, message)
      const error: unknown = await createProvider(claude(), fetcher)
        .send(request())
        .catch((reason: unknown) => reason)
      expect(error, message).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ kind, retryAfterMs: 2000 })
      expect((error as Error).message).toContain(message)
      expect(messagesSent(sent)).toHaveLength(1)
    }
  })

  it('explains a request that never arrived', async () => {
    const { fetcher } = fakeFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    const error: unknown = await createProvider(claude(), fetcher)
      .send(request())
      .catch((reason: unknown) => reason)
    expect(error).toMatchObject({ kind: 'network', retryable: true })
  })

  it('lists models', async () => {
    const { fetcher } = fakeFetch(() =>
      json({ data: [model], has_more: false, first_id: null, last_id: null }),
    )
    const provider = createProvider(claude(), fetcher)
    expect(await provider.listModels()).toEqual([
      { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', contextWindow: 1_000_000 },
    ])
  })
})
