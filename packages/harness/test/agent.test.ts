import { describe, expect, it } from 'vitest'

import {
  type AgentOptions,
  type Message,
  ProviderError,
  contentText,
  createAgent,
  textPart,
} from '../src'
import { addTool, callTools, eventLog, log, never, say, scriptedProvider } from './helpers'

const hi = [textPart('Hi')]
const agentWith = (
  script: Parameters<typeof scriptedProvider>[0],
  options: Partial<AgentOptions> = {},
  profile = {},
) => {
  const { provider, requests } = scriptedProvider(script, profile)
  const { tool, ran } = addTool()
  const waits = log<number>()
  const agent = createAgent({
    provider,
    system: 'S',
    tools: [tool],
    delay: (ms) => {
      waits.add(ms)
      return Promise.resolve()
    },
    ...options,
  })
  return { agent, requests, ran, waits: waits.all }
}
const add = (amount: number) => ({ name: 'add', input: { amount } })
const results = (history: readonly Message[]) =>
  history.flatMap((message) =>
    message.role === 'tool'
      ? message.results.map((result) => ({
          id: result.callId,
          text: contentText(result.content),
          isError: result.isError,
        }))
      : [],
  )
/** What providers insist on: every call has a result, in the very next message. */
const isWellFormed = (history: readonly Message[]): boolean =>
  history.every((message, index) => {
    if (message.role !== 'assistant' || message.toolCalls.length === 0) return true
    const next = history[index + 1]
    return (
      next?.role === 'tool' &&
      next.results.map((r) => r.callId).join() === message.toolCalls.map((c) => c.id).join()
    )
  })

describe('the agent loop', () => {
  it('runs tools until the model has nothing more to do', async () => {
    const { agent, ran, requests } = agentWith([
      callTools([add(1), add(2)]),
      callTools([add(3)]),
      say('All added'),
    ])
    const events = eventLog()
    expect(await agent.run(hi, { signal: never(), onEvent: events.onEvent })).toEqual({
      outcome: 'done',
    })
    expect(ran()).toEqual([1, 2, 3])
    expect(agent.history().map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'tool',
      'assistant',
    ])
    expect(events.types().filter((type) => type === 'tool-finished')).toHaveLength(3)
    // Append-only: each request begins with exactly what the one before it sent.
    const sent = requests().map((request) => request.messages)
    expect(sent[1]?.slice(0, sent[0]?.length)).toEqual(sent[0])
    expect(sent[2]?.slice(0, sent[1]?.length)).toEqual(sent[1])
  })

  it('gives the model its mistakes to fix: bad input, a failed tool, an unknown tool', async () => {
    const { agent, ran } = agentWith([
      callTools([add(0), add(500), { name: 'fly', input: {} }]),
      say('Sorry'),
    ])
    await agent.run(hi, { signal: never() })
    expect(ran()).toEqual([])
    const texts = results(agent.history())
    expect(texts.every(({ isError }) => isError)).toBe(true)
    expect(texts[0]?.text).toMatch(/not valid/)
    expect(texts[1]?.text).toBe('That is too much')
    expect(texts[2]?.text).toMatch(/no tool called "fly"\. The tools are: add/)
  })

  it('asks for approval and tells the model when the user says no', async () => {
    const { agent, ran } = agentWith([callTools([add(1), add(2)]), say('OK')])
    await agent.run(hi, {
      signal: never(),
      approve: (call, tool) =>
        tool.summarize(call.input) === 'Adds 1'
          ? { allowed: false, reason: 'use 2' }
          : { allowed: true },
    })
    expect(ran()).toEqual([2])
    expect(results(agent.history())[0]).toMatchObject({ id: 'c1', isError: true })
    expect(results(agent.history())[0]?.text).toMatch(/did not allow this: use 2/)
  })

  it('does not run calls from a reply that was cut off', async () => {
    const { agent, ran } = agentWith([callTools([add(1)], { stop: 'length' }), say('OK')])
    await agent.run(hi, { signal: never() })
    expect(ran()).toEqual([])
    expect(results(agent.history())[0]?.text).toMatch(/smaller pieces/)
  })

  it('asks the model to go on when plain text was cut off', async () => {
    const { agent, requests } = agentWith([say('One', { stop: 'length' }), say('two')])
    expect(await agent.run(hi, { signal: never() })).toEqual({ outcome: 'done' })
    expect(requests()).toHaveLength(2)
  })

  it('stops between tools, still giving every call a result, and can carry on', async () => {
    const controller = new AbortController()
    const { agent, ran } = agentWith([callTools([add(1), add(2), add(3)]), say('Finished')])
    const outcome = await agent.run(hi, {
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === 'tool-finished') controller.abort()
      },
    })
    expect(outcome).toEqual({ outcome: 'stopped' })
    expect(ran()).toEqual([1])
    expect(isWellFormed(agent.history())).toBe(true)
    expect(results(agent.history())).toHaveLength(3)
    expect(await agent.resume({ signal: never() })).toEqual({ outcome: 'done' })
  })

  it('stops in the middle of a sentence and keeps what was said', async () => {
    const controller = new AbortController()
    const { agent } = agentWith([
      (request) => {
        request.onText?.('Once upon')
        controller.abort()
        throw new DOMException('Stopped', 'AbortError')
      },
      say('a time'),
    ])
    expect(await agent.run(hi, { signal: controller.signal })).toEqual({ outcome: 'stopped' })
    expect(agent.history().at(-1)).toMatchObject({ role: 'assistant', toolCalls: [] })
    expect(JSON.stringify(agent.history().at(-1))).toContain('Once upon')
    await agent.resume({ signal: never() })
    expect(agent.history().map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ])
  })

  it('stops while waiting for approval', async () => {
    const controller = new AbortController()
    const { agent, ran } = agentWith([callTools([add(1)])])
    const outcome = await agent.run(hi, {
      signal: controller.signal,
      approve: () => {
        controller.abort()
        return { allowed: true }
      },
    })
    expect(outcome).toEqual({ outcome: 'stopped' })
    expect(ran()).toEqual([])
    expect(isWellFormed(agent.history())).toBe(true)
  })

  it('pauses at the step limit and carries on when told to', async () => {
    const { agent, ran } = agentWith(
      [callTools([add(1)]), callTools([add(2)]), callTools([add(3)]), say('Done')],
      { maxSteps: 2 },
    )
    expect(await agent.run(hi, { signal: never() })).toEqual({ outcome: 'paused' })
    expect(ran()).toEqual([1, 2])
    expect(await agent.resume({ signal: never() })).toEqual({ outcome: 'done' })
    expect(ran()).toEqual([1, 2, 3])
  })

  it('tries again after passing problems, waiting longer each time', async () => {
    const busy = new ProviderError('server', 'Busy')
    const limited = new ProviderError('rate-limit', 'Slow', { retryAfterMs: 9_000 })
    const { agent, waits } = agentWith([
      busy,
      busy,
      limited,
      say('garbage', { stop: 'retry' }),
      say('Hello'),
    ])
    const events = eventLog()
    expect(await agent.run(hi, { signal: never(), onEvent: events.onEvent })).toEqual({
      outcome: 'done',
    })
    expect(waits()).toEqual([1_000, 2_000, 9_000, 8_000])
    expect(events.types().filter((type) => type === 'retrying')).toHaveLength(4)
    expect(JSON.stringify(agent.history())).not.toContain('garbage')
  })

  it('gives up after enough tries, and at once when trying again cannot help', async () => {
    const busy = new ProviderError('server', 'Busy')
    const patient = agentWith([busy, busy, busy], { maxAttempts: 3 })
    expect(await patient.agent.run(hi, { signal: never() })).toEqual({
      outcome: 'failed',
      error: busy,
    })
    const denied = new ProviderError('auth', 'Bad key')
    const { agent, waits } = agentWith([denied, say('Better')])
    expect(await agent.run(hi, { signal: never() })).toEqual({ outcome: 'failed', error: denied })
    expect(waits()).toEqual([])
    // Nothing was lost: with a new key, the same request can go again.
    expect(await agent.resume({ signal: never() })).toEqual({ outcome: 'done' })
  })

  it('drops a refused reply', async () => {
    const { agent } = agentWith([say('Partial', { stop: 'refusal', detail: 'Not that' })])
    expect(await agent.run(hi, { signal: never() })).toEqual({
      outcome: 'refused',
      detail: 'Not that',
    })
    expect(agent.history()).toHaveLength(1)
  })
})

describe('compaction', () => {
  const big = { inputTokens: 7_600, cachedTokens: 0, outputTokens: 0 }

  it('replaces a long conversation with notes and keeps the request word for word', async () => {
    const { agent, requests, ran } = agentWith(
      [
        callTools([add(1)], { usage: big }),
        say('NOTES: added 1'),
        callTools([add(2)]),
        say('Done'),
      ],
      {},
      { contextWindow: 10_000 },
    )
    const events = eventLog()
    const outcome = await agent.run([textPart('Add 1, then 2')], {
      signal: never(),
      onEvent: events.onEvent,
    })
    expect(outcome).toEqual({ outcome: 'done' })
    expect(ran()).toEqual([1, 2])
    expect(events.types()).toContain('compacted')
    expect(requests()[1]?.system).not.toBe('S')
    const [opening, ...rest] = requests()[2]?.messages ?? []
    expect(rest).toEqual([])
    const text = opening?.role === 'user' ? contentText(opening.content) : ''
    expect(text).toContain('NOTES: added 1')
    expect(text).toContain('<request>\nAdd 1, then 2\n</request>')
  })

  it('leaves a new message, with its pictures, out of the summary', async () => {
    const { agent, requests } = agentWith(
      [say('First', { usage: big }), say('NOTES'), say('Second')],
      {},
      { contextWindow: 10_000 },
    )
    await agent.run([textPart('One')], { signal: never() })
    const picture = { type: 'image', mediaType: 'image/png', data: 'AAA' } as const
    await agent.run([textPart('Two'), picture], { signal: never() })
    expect(JSON.stringify(requests()[1]?.messages)).not.toContain('Two')
    const [opening] = requests()[2]?.messages ?? []
    expect(opening?.role === 'user' && opening.content.slice(-2)).toEqual([
      textPart('Two'),
      picture,
    ])
  })

  it('compacts once when the model says the conversation is too long', async () => {
    const tooLong = new ProviderError('context', 'Too long')
    const { agent } = agentWith([callTools([add(1)]), tooLong, say('NOTES'), say('Done')])
    expect(await agent.run(hi, { signal: never() })).toEqual({ outcome: 'done' })
    const hopeless = agentWith([callTools([add(1)]), tooLong, say('NOTES'), tooLong])
    expect(await hopeless.agent.run(hi, { signal: never() })).toEqual({
      outcome: 'failed',
      error: tooLong,
    })
  })

  it('uses the prompts of the application when it has its own', async () => {
    const { agent, requests } = agentWith(
      [say('First', { usage: big }), say('NOTES'), say('Second')],
      {
        compactionPrompts: { instructions: 'Keep the recipes.', opening: 'Here is the cookbook.' },
      },
      { contextWindow: 10_000 },
    )
    await agent.run([textPart('One')], { signal: never() })
    await agent.run([textPart('Two')], { signal: never() })
    expect(requests()[1]?.system).toBe('Keep the recipes.')
    const [opening] = requests()[2]?.messages ?? []
    expect(opening?.role === 'user' && contentText(opening.content)).toContain(
      'Here is the cookbook.',
    )
  })

  it('fits even a very long transcript into a small model', async () => {
    const { agent, requests } = agentWith(
      [say('x'.repeat(200_000), { usage: big }), say('NOTES'), say('OK')],
      {},
      { contextWindow: 10_000 },
    )
    await agent.run([textPart('One')], { signal: never() })
    await agent.run([textPart('Two')], { signal: never() })
    expect(JSON.stringify(requests()[1]?.messages).length).toBeLessThan(20_000)
  })
})
