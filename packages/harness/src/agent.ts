import { type CompactionPrompts, compactConversation, compactionThreshold } from './compaction.ts'
import {
  type AssistantMessage,
  type ContentPart,
  type Message,
  type ToolCall,
  type ToolResult,
  type UserMessage,
  estimateTokens,
  textPart,
} from './messages.ts'
import { ProviderError } from './providers/errors.ts'
import { type ModelProvider, type ModelReply, type Usage } from './providers/types.ts'
import { type Tool, errorResult } from './tool.ts'

/** What the user interface hears about while the agent works. */
export type AgentEvent =
  /** A new reply begins; the text and thinking that follow belong to it. */
  | { readonly type: 'reply-started' }
  | { readonly type: 'text'; readonly delta: string }
  | { readonly type: 'thinking'; readonly delta: string }
  /** The reply being shown is thrown away, because it is unusable or was cut off by an error. */
  | { readonly type: 'reply-discarded' }
  | { readonly type: 'reply-finished'; readonly message: AssistantMessage }
  | { readonly type: 'tool-started'; readonly call: ToolCall }
  | { readonly type: 'tool-finished'; readonly call: ToolCall; readonly result: ToolResult }
  | { readonly type: 'usage'; readonly usage: Usage }
  | { readonly type: 'retrying'; readonly reason: string; readonly delayMs: number }
  | { readonly type: 'compacting' }
  | { readonly type: 'compacted' }

export type Approval =
  { readonly allowed: true } | { readonly allowed: false; readonly reason?: string }

export interface RunOptions {
  readonly signal: AbortSignal
  readonly onEvent?: (event: AgentEvent) => void
  /** Asked before every tool call; wait here for the user. Defaults to allowing everything. */
  readonly approve?: (call: ToolCall, tool: Tool) => Approval | Promise<Approval>
}

export type RunResult =
  /** The model answered and waits for the user. */
  | { readonly outcome: 'done' }
  | { readonly outcome: 'stopped' }
  /** The step limit was reached; `resume` carries on. */
  | { readonly outcome: 'paused' }
  | { readonly outcome: 'refused'; readonly detail?: string }
  | { readonly outcome: 'failed'; readonly error: Error }

export interface AgentOptions {
  readonly provider: ModelProvider
  /** Fixed for the life of the agent, like `tools`: see `ModelRequest.system`. */
  readonly system: string
  readonly tools: readonly Tool[]
  /** Model calls in one run before it pauses to let the user decide. */
  readonly maxSteps?: number
  /** Overrides what the endpoint says (or does not say) about the model. */
  readonly contextWindow?: number | undefined
  /** What to keep when a long conversation is replaced by notes; general wording if left out. */
  readonly compactionPrompts?: CompactionPrompts
  /** Tries of one request before giving up. */
  readonly maxAttempts?: number
  readonly delay?: (ms: number, signal: AbortSignal) => Promise<void>
}

export interface Agent {
  readonly history: () => readonly Message[]
  /** Adds what the user said and works on it until the model is done. */
  readonly run: (content: readonly ContentPart[], options: RunOptions) => Promise<RunResult>
  /** Carries on after a pause, a stop or a failure without the user saying anything new. */
  readonly resume: (options: RunOptions) => Promise<RunResult>
  /** Changes the model; the conversation goes on. */
  readonly setProvider: (provider: ModelProvider, contextWindow?: number) => void
}

export const DEFAULT_MAX_STEPS = 100
const DEFAULT_MAX_ATTEMPTS = 5
const MAX_DELAY_MS = 60_000

const defaultDelay = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish)
  })

const CUT_OFF =
  'Not run: your reply reached the output limit, so this input may be incomplete. Send it again in smaller pieces, one call at a time.'
const STOPPED = 'Not run: the user pressed Stop.'

/**
 * The agent loop: send the conversation, run the tools the model asks for, send the results,
 * and repeat until it has nothing more to run.
 *
 * The history is append-only, and every tool call in it is followed by a result, whatever
 * goes wrong in between; providers reject a conversation that breaks either rule.
 */
export const createAgent = (options: AgentOptions): Agent => {
  const {
    system,
    tools,
    maxSteps = DEFAULT_MAX_STEPS,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    delay = defaultDelay,
    compactionPrompts,
  } = options
  let { provider, contextWindow } = options
  let history: readonly Message[] = []
  /** Size of the conversation as the provider last counted it, and how much of it that covers. */
  let counted = { tokens: 0, messages: 0 }

  const append = (message: Message): void => {
    history = [...history, message]
  }

  const fixedTokens = Math.ceil(
    (system.length +
      JSON.stringify(
        tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      ).length) /
      4,
  )
  const size = (): number =>
    counted.messages === 0
      ? fixedTokens + estimateTokens(history)
      : counted.tokens + estimateTokens(history.slice(counted.messages))

  const windowSize = async (signal: AbortSignal): Promise<number | undefined> =>
    contextWindow ?? (await provider.profile(signal)).contextWindow

  const runTool = async (call: ToolCall, run: RunOptions): Promise<ToolResult> => {
    const tool = tools.find((candidate) => candidate.name === call.name)
    if (!tool) {
      const names = tools.map((candidate) => candidate.name).join(', ')
      return errorResult(call, `There is no tool called "${call.name}". The tools are: ${names}`)
    }
    // Nothing is asked about a call that cannot run.
    if (call.malformed === undefined && run.approve) {
      const approval = await run.approve(call, tool)
      if (run.signal.aborted) return errorResult(call, STOPPED)
      if (!approval.allowed) {
        return errorResult(
          call,
          `The user did not allow this${approval.reason ? `: ${approval.reason}` : ''}. Do not try it again unless they ask; find another way or ask them what they would like.`,
        )
      }
    }
    return tool.run(call, { signal: run.signal, callId: call.id })
  }

  /** Runs calls one after another (they change the same project) and records all the results. */
  const runTools = async (
    calls: readonly ToolCall[],
    run: RunOptions,
    skip?: string,
  ): Promise<void> => {
    let results: readonly ToolResult[] = []
    for (const call of calls) {
      const reason = skip ?? (run.signal.aborted ? STOPPED : undefined)
      if (reason === undefined) run.onEvent?.({ type: 'tool-started', call })
      const result =
        reason === undefined
          ? await runTool(call, run).catch((error: unknown) =>
              errorResult(call, error instanceof Error ? error.message : String(error)),
            )
          : errorResult(call, reason)
      results = [...results, result]
      run.onEvent?.({ type: 'tool-finished', call, result })
    }
    append({ role: 'tool', results })
  }

  const compact = async (run: RunOptions): Promise<void> => {
    run.onEvent?.({ type: 'compacting' })
    const last = history.at(-1)
    // What the user has just said goes into the new conversation as it is, pictures and all.
    const pending: UserMessage | undefined =
      last?.role === 'user' && history.length > 1 ? last : undefined
    const { message, usage } = await compactConversation({
      provider,
      messages: pending ? history.slice(0, -1) : history,
      ...(pending ? { pending } : {}),
      contextWindow: await windowSize(run.signal),
      prompts: compactionPrompts,
      signal: run.signal,
    })
    history = [message]
    counted = { tokens: 0, messages: 0 }
    run.onEvent?.({ type: 'usage', usage })
    run.onEvent?.({ type: 'compacted' })
  }

  /** One request, tried again after passing problems. */
  const ask = async (run: RunOptions): Promise<ModelReply> => {
    for (let attempt = 1; ; attempt++) {
      let partial = ''
      let failure: ProviderError
      run.onEvent?.({ type: 'reply-started' })
      try {
        const reply = await provider.send({
          system,
          messages: history,
          tools,
          signal: run.signal,
          onText: (delta) => {
            partial += delta
            run.onEvent?.({ type: 'text', delta })
          },
          onThinking: (delta) => run.onEvent?.({ type: 'thinking', delta }),
        })
        run.onEvent?.({ type: 'usage', usage: reply.usage })
        if (reply.stop !== 'retry') return reply
        failure = new ProviderError('bad-response', 'The reply was not usable.')
      } catch (error) {
        if (run.signal.aborted) {
          // Keep what the user has already read, so that "go on" makes sense to the model.
          if (partial.trim()) {
            append({
              role: 'assistant',
              text: `${partial}\n\n[The user pressed Stop here.]`,
              toolCalls: [],
            })
          } else {
            run.onEvent?.({ type: 'reply-discarded' })
          }
          throw error
        }
        run.onEvent?.({ type: 'reply-discarded' })
        if (!(error instanceof ProviderError)) throw error
        failure = error
        if (!failure.retryable) throw failure
      }
      if (attempt >= maxAttempts) throw failure
      const backoff = Math.min(MAX_DELAY_MS, 1_000 * 2 ** (attempt - 1))
      const delayMs = Math.min(MAX_DELAY_MS, Math.max(backoff, failure.retryAfterMs ?? 0))
      run.onEvent?.({ type: 'retrying', reason: failure.message, delayMs })
      await delay(delayMs, run.signal)
      if (run.signal.aborted) throw failure
    }
  }

  const loop = async (run: RunOptions): Promise<RunResult> => {
    let compactedForSize = false
    for (let step = 0; step < maxSteps; step++) {
      if (run.signal.aborted) return { outcome: 'stopped' }
      if (history.length > 1 && size() > compactionThreshold(await windowSize(run.signal))) {
        await compact(run)
      }

      let reply: ModelReply
      try {
        reply = await ask(run)
      } catch (error) {
        const tooLong = error instanceof ProviderError && error.kind === 'context'
        if (!tooLong || compactedForSize || history.length < 2 || run.signal.aborted) throw error
        // The estimate was off, or the endpoint did not say how much the model can take.
        compactedForSize = true
        await compact(run)
        continue
      }

      const { message, stop, usage } = reply
      if (stop === 'refusal') {
        run.onEvent?.({ type: 'reply-discarded' })
        return { outcome: 'refused', ...(reply.detail ? { detail: reply.detail } : {}) }
      }
      append(message)
      if (usage.inputTokens > 0) {
        counted = { tokens: usage.inputTokens + usage.outputTokens, messages: history.length }
      }
      run.onEvent?.({ type: 'reply-finished', message })

      if (message.toolCalls.length > 0) {
        await runTools(message.toolCalls, run, stop === 'tools' ? undefined : CUT_OFF)
        if (stop === 'context') await compact(run)
      } else if (stop === 'context') {
        await compact(run)
      } else if (stop === 'length') {
        append({
          role: 'user',
          content: [textPart('Your reply reached the output limit. Carry on, in smaller pieces.')],
        })
      } else {
        return { outcome: 'done' }
      }
    }
    return { outcome: 'paused' }
  }

  const guarded = async (run: RunOptions): Promise<RunResult> => {
    try {
      const result = await loop(run)
      return run.signal.aborted && result.outcome === 'paused' ? { outcome: 'stopped' } : result
    } catch (error) {
      if (run.signal.aborted) return { outcome: 'stopped' }
      return { outcome: 'failed', error: error instanceof Error ? error : new Error(String(error)) }
    }
  }

  return {
    history: () => history,
    run: (content, run) => {
      append({ role: 'user', content })
      return guarded(run)
    },
    resume: (run) => {
      // A conversation that ends with a reply needs something to reply to.
      if (history.at(-1)?.role === 'assistant') {
        append({ role: 'user', content: [textPart('Please carry on.')] })
      }
      return guarded(run)
    },
    setProvider: (next, window) => {
      provider = next
      contextWindow = window
      counted = { tokens: 0, messages: 0 }
    },
  }
}
