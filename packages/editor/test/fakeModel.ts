import { type FetchLike } from '@rpgstudio/harness'

export interface FakeCall {
  readonly name: string
  readonly input: unknown
}
export type FakeReply =
  | { readonly text?: string; readonly calls?: readonly FakeCall[] }
  | { readonly status: number; readonly message: string }

export const TEST_SETTINGS = {
  provider: {
    protocol: 'openai',
    baseUrl: 'https://models.test/v1',
    apiKey: 'test-key',
    model: 'test-model',
    images: true,
  },
  preset: 'custom',
  approval: 'risky',
  rememberKey: false,
} as const

/** An OpenAI-style endpoint that answers from a script and remembers what it was asked. */
export const fakeModel = (script: readonly FakeReply[]) => {
  let requests: readonly { readonly messages: readonly { role: string; content: unknown }[] }[] = []
  const fetcher: FetchLike = (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.endsWith('/models')) {
      return Promise.resolve(Response.json({ data: [{ id: 'test-model' }, { id: 'big-model' }] }))
    }
    if (init?.signal?.aborted) return Promise.reject(new DOMException('Stopped', 'AbortError'))
    const reply = script[requests.length] ?? { text: 'The script has ended.' }
    requests = [
      ...requests,
      JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as (typeof requests)[number],
    ]
    if ('status' in reply) {
      return Promise.resolve(
        Response.json({ error: { message: reply.message } }, { status: reply.status }),
      )
    }
    const calls = reply.calls ?? []
    return Promise.resolve(
      Response.json({
        choices: [
          {
            message: {
              role: 'assistant',
              content: reply.text ?? null,
              tool_calls: calls.map(({ name, input: args }, index) => ({
                id: `call-${requests.length}-${index}`,
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              })),
            },
            finish_reason: calls.length > 0 ? 'tool_calls' : 'stop',
          },
        ],
        usage: { prompt_tokens: 1000, completion_tokens: 50 },
      }),
    )
  }
  return { fetcher, requests: () => requests }
}
