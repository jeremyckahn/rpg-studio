import { type AssistantMessage, type Message } from '../messages.ts'
import { type Protocol } from '../settings.ts'
import { type ToolSpec } from '../tool.ts'

export interface ModelRequest {
  /** Must not change during a conversation: providers cache it, and some models check it. */
  readonly system: string
  readonly messages: readonly Message[]
  readonly tools: readonly ToolSpec[]
  readonly signal: AbortSignal
  /** Text of the reply, piece by piece, as it is written. */
  readonly onText?: (delta: string) => void
  /** A readable summary of the model's reasoning, where the provider offers one. */
  readonly onThinking?: (delta: string) => void
}

export interface Usage {
  /** Everything sent, including what was read from the provider's cache. */
  readonly inputTokens: number
  readonly cachedTokens: number
  readonly outputTokens: number
}

/**
 * Why the model stopped.
 *
 * - `end`: it is done and waits for the user.
 * - `tools`: it wants its tool calls run.
 * - `length`: it ran out of output tokens, so the last tool call may be cut off.
 * - `refusal`: the provider declined to answer; the reply must be thrown away.
 * - `context`: the conversation no longer fits the model.
 * - `retry`: the reply is unusable for a reason that asking again may fix.
 */
export type StopKind = 'end' | 'tools' | 'length' | 'refusal' | 'context' | 'retry'

export interface ModelReply {
  readonly message: AssistantMessage
  readonly stop: StopKind
  /** More about a refusal, when the provider gives a reason. */
  readonly detail?: string
  readonly usage: Usage
}

export interface ModelInfo {
  readonly id: string
  readonly name: string
  readonly contextWindow?: number
}

/** What is known about the chosen model; anything the endpoint does not say is absent. */
export interface ModelProfile {
  readonly contextWindow?: number
  /** False only when the endpoint says the model cannot take pictures. */
  readonly images?: boolean
}

export interface ModelProvider {
  readonly protocol: Protocol
  readonly model: string
  /** Asks the endpoint once about the model and remembers the answer. Never fails. */
  readonly profile: (signal?: AbortSignal) => Promise<ModelProfile>
  readonly listModels: (signal?: AbortSignal) => Promise<readonly ModelInfo[]>
  /** Sends the conversation and resolves with the whole reply. Rejects with `ProviderError`. */
  readonly send: (request: ModelRequest) => Promise<ModelReply>
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>
