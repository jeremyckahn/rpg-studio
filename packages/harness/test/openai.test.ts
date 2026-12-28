import { describe, expect, it } from 'vitest'

import { type Message, ProviderError, createProvider, textPart } from '../src'
import { fakeFetch, json, log, never, settings, sse } from './helpers'

const hello: readonly Message[] = [{ role: 'user', content: [textPart('Hello')] }]
const delta = (change: Record<string, unknown>, finish: string | null = null) => ({
  choices: [{ index: 0, delta: change, finish_reason: finish }],
})
const request = (messages: readonly Message[] = hello) => ({
  system: 'You make games',
  messages,
  tools: [{ name: 'add', description: 'Adds', inputSchema: { type: 'object' } }],
  signal: never(),
})
const failure = async (promise: Promise<unknown>): Promise<ProviderError> => {
  const error: unknown = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  )
  if (!(error instanceof ProviderError)) throw new Error('expected a ProviderError')
  return error
}

describe('the OpenAI-compatible provider', () => {
  it('streams text and reports usage', async () => {
    const { fetcher, sent } = fakeFetch(() =>
      sse([
        delta({ role: 'assistant', content: 'Hel' }),
        delta({ content: 'lo ✨' }, 'stop'),
        {
          choices: [],
          usage: {
            prompt_tokens: 12,
            completion_tokens: 3,
            prompt_tokens_details: { cached_tokens: 8 },
          },
        },
        '[DONE]',
      ]),
    )
    const text = log<string>()
    const reply = await createProvider(settings(), fetcher).send({
      ...request(),
      onText: text.add,
    })
    expect(reply).toMatchObject({
      stop: 'end',
      message: { text: 'Hello ✨', toolCalls: [] },
      usage: { inputTokens: 12, cachedTokens: 8, outputTokens: 3 },
    })
    expect(text.all()).toEqual(['Hel', 'lo ✨'])
    expect(sent()[0]).toMatchObject({
      url: 'https://models.test/v1/chat/completions',
      body: {
        model: 'test-model',
        stream: true,
        messages: [
          { role: 'system', content: 'You make games' },
          { role: 'user', content: 'Hello' },
        ],
        tools: [{ type: 'function', function: { name: 'add' } }],
      },
    })
    expect(sent()[0]?.headers.get('authorization')).toBe('Bearer test-key')
  })

  it('accepts the full endpoint address and needs no key', async () => {
    const { fetcher, sent } = fakeFetch(() => sse([delta({ content: 'x' }, 'stop')]))
    const local = settings({ baseUrl: 'http://localhost:11434/v1/chat/completions/', apiKey: '' })
    await createProvider(local, fetcher).send(request())
    expect(sent()[0]?.url).toBe('http://localhost:11434/v1/chat/completions')
    expect(sent()[0]?.headers.has('authorization')).toBe(false)
  })

  it('assembles tool calls from pieces, including servers that number every call 0', async () => {
    const piece = (index: number, id: string | undefined, name: string, args: string) =>
      delta({ tool_calls: [{ index, id, function: { name, arguments: args } }] })
    const { fetcher } = fakeFetch(() =>
      sse([
        piece(0, 'a', 'add', '{"amo'),
        piece(0, undefined, '', 'unt":1}'),
        piece(0, 'b', 'add', '{"amount":2}'),
        delta({}, 'stop'),
      ]),
    )
    const reply = await createProvider(settings(), fetcher).send(request())
    expect(reply.stop).toBe('tools')
    expect(reply.message.toolCalls).toEqual([
      { id: 'a', name: 'add', input: { amount: 1 } },
      { id: 'b', name: 'add', input: { amount: 2 } },
    ])
  })

  it('marks arguments that are not JSON, gives missing ids, and reads whole replies', async () => {
    const { fetcher } = fakeFetch(() =>
      json({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { function: { name: 'add', arguments: '{"amount":' } },
                { function: { name: 'add', arguments: { amount: 3 } } },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      }),
    )
    const { message } = await createProvider(settings(), fetcher).send(request())
    const [broken, whole] = message.toolCalls
    expect(broken?.malformed).toMatch(/not valid JSON/)
    expect(whole).toMatchObject({ input: { amount: 3 } })
    expect(broken?.id).toBeTruthy()
    expect(broken?.id).not.toBe(whole?.id)
  })

  it('sends results, pictures and signatures back the way this format needs them', async () => {
    const { fetcher, sent } = fakeFetch((_request, index) =>
      index === 0
        ? sse([
            delta({ reasoning_content: 'Hmm' }),
            delta(
              {
                tool_calls: [
                  {
                    index: 0,
                    id: 'a',
                    function: { name: 'look', arguments: '{}' },
                    extra_content: { google: { thought_signature: 'sig' } },
                  },
                ],
              },
              'tool_calls',
            ),
          ])
        : sse([delta({ content: 'Nice' }, 'stop')]),
    )
    const provider = createProvider(settings(), fetcher)
    const thinking = log<string>()
    const { message } = await provider.send({ ...request(), onThinking: thinking.add })
    expect(thinking.all()).toEqual(['Hmm'])
    const next: readonly Message[] = [
      ...hello,
      message,
      {
        role: 'tool',
        results: [
          {
            callId: 'a',
            name: 'look',
            isError: true,
            content: [
              textPart('Half done'),
              { type: 'image', mediaType: 'image/png', data: 'AAA' },
            ],
          },
        ],
      },
    ]
    await provider.send(request(next))
    expect(sent()[1]?.body?.['messages']).toEqual([
      { role: 'system', content: 'You make games' },
      { role: 'user', content: 'Hello' },
      {
        role: 'assistant',
        content: null,
        reasoning_content: 'Hmm',
        tool_calls: [
          {
            id: 'a',
            type: 'function',
            function: { name: 'look', arguments: '{}' },
            extra_content: { google: { thought_signature: 'sig' } },
          },
        ],
      },
      { role: 'tool', tool_call_id: 'a', content: 'Error: Half done\n[image]' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'The picture from the tool result above:' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
        ],
      },
    ])

    // Another connection must not be sent what only the first one understands.
    await createProvider(settings({ model: 'other' }), fetcher).send(request(next))
    const rebuilt = JSON.stringify(sent()[2]?.body)
    expect(rebuilt).toContain('"tool_call_id":"a"')
    expect(rebuilt).not.toMatch(/thought_signature|reasoning_content/)
  })

  it('tells length, refusal and an empty reply apart', async () => {
    const reply = (events: readonly unknown[]) =>
      createProvider(settings(), fakeFetch(() => sse(events)).fetcher).send(request())
    expect((await reply([delta({ content: 'a' }, 'length')])).stop).toBe('length')
    expect(await reply([delta({ refusal: 'I cannot' }, 'stop')])).toMatchObject({
      stop: 'refusal',
      detail: 'I cannot',
    })
    expect((await failure(reply(['[DONE]']))).kind).toBe('bad-response')
  })

  it('does without usage where the server refuses the option', async () => {
    const { fetcher, sent } = fakeFetch(({ body }) =>
      body?.['stream_options']
        ? json({ error: { message: 'Unknown field: stream_options' } }, 400)
        : sse([delta({ content: 'ok' }, 'stop')]),
    )
    const provider = createProvider(settings(), fetcher)
    expect((await provider.send(request())).message.text).toBe('ok')
    await provider.send(request())
    expect(sent()).toHaveLength(3)
  })

  it('explains failures and knows which are worth another try', async () => {
    const cases = [
      [401, 'bad key', 'auth', false],
      [404, 'no such model', 'not-found', false],
      [429, 'slow down', 'rate-limit', true],
      [429, 'You exceeded your current quota', 'billing', false],
      [500, 'oops', 'server', true],
      [400, "This model's maximum context length is 8192 tokens", 'context', false],
      [400, 'nope', 'bad-request', false],
    ] as const
    for (const [status, message, kind, retryable] of cases) {
      const { fetcher } = fakeFetch(() =>
        json({ error: { message } }, status, { 'retry-after': '3' }),
      )
      const error = await failure(createProvider(settings(), fetcher).send(request()))
      expect([error.kind, error.retryable], message).toEqual([kind, retryable])
      expect(error.message).toContain(message)
      expect(error.message).not.toContain('test-key')
      expect(error.retryAfterMs).toBe(3000)
    }
  })

  it('names the likely causes when nothing gets through', async () => {
    const { fetcher } = fakeFetch(() => {
      throw new TypeError('Failed to fetch')
    })
    const remote = await failure(createProvider(settings(), fetcher).send(request()))
    expect(remote).toMatchObject({ kind: 'network', retryable: true })
    expect(remote.message).toMatch(/https:\/\/models\.test.*CORS/)
    const local = settings({ baseUrl: 'http://localhost:11434/v1' })
    const error = await failure(createProvider(local, fetcher).send(request()))
    expect(error.message).toMatch(/OLLAMA_ORIGINS/)
  })

  it('reports an error that arrives in the middle of a reply', async () => {
    const { fetcher } = fakeFetch(() =>
      sse([delta({ content: 'a' }), { error: { message: 'Upstream died' } }]),
    )
    const error = await failure(createProvider(settings(), fetcher).send(request()))
    expect(error).toMatchObject({ kind: 'server', retryable: true })
  })

  it('lists models and learns their size and whether they see pictures', async () => {
    const { fetcher, sent } = fakeFetch(() =>
      json({
        data: [
          {
            id: 'test-model',
            name: 'Test',
            context_length: 32_000,
            architecture: { input_modalities: ['text'] },
          },
          { id: 'bare' },
        ],
      }),
    )
    const provider = createProvider(settings(), fetcher)
    expect(await provider.listModels()).toEqual([
      { id: 'test-model', name: 'Test', contextWindow: 32_000 },
      { id: 'bare', name: 'bare' },
    ])
    expect(await provider.profile()).toEqual({ contextWindow: 32_000, images: false })
    await provider.profile()
    expect(sent()).toHaveLength(2)
    expect(await createProvider(settings({ model: 'bare' }), fetcher).profile()).toEqual({})
  })

  it('knows nothing about the model, without failing, when there is no list', async () => {
    const { fetcher } = fakeFetch(() => json({}, 404))
    expect(await createProvider(settings(), fetcher).profile()).toEqual({})
  })
})
