/**
 * The conversation, independent of any provider. A provider turns these into its own wire
 * format on every request, so a conversation can carry on after the user changes model.
 */

export interface TextPart {
  readonly type: 'text'
  readonly text: string
}

export interface ImagePart {
  readonly type: 'image'
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
  /** Base64, without a `data:` prefix. */
  readonly data: string
}

export type ContentPart = TextPart | ImagePart

export interface ToolCall {
  readonly id: string
  readonly name: string
  /** Parsed JSON arguments. Not validated yet: that is the tool's schema's job. */
  readonly input: unknown
  /** Set when the arguments were not valid JSON; the tool must not run. */
  readonly malformed?: string
}

export interface UserMessage {
  readonly role: 'user'
  readonly content: readonly ContentPart[]
}

export interface AssistantMessage {
  readonly role: 'assistant'
  readonly text: string
  readonly toolCalls: readonly ToolCall[]
  /**
   * The reply exactly as the provider sent it. Models attach reasoning and signatures that
   * must come back unchanged, so the provider that wrote it (matched by `source`) replays
   * this; any other provider rebuilds the message from `text` and `toolCalls`.
   */
  readonly native?: { readonly source: string; readonly content: unknown }
}

export interface ToolResult {
  readonly callId: string
  readonly name: string
  readonly content: readonly ContentPart[]
  readonly isError: boolean
}

export interface ToolMessage {
  readonly role: 'tool'
  /** One result for every call of the assistant message before it, in the same order. */
  readonly results: readonly ToolResult[]
}

export type Message = UserMessage | AssistantMessage | ToolMessage

export const textPart = (text: string): TextPart => ({ type: 'text', text })

/** The text of some content, with images named rather than shown. */
export const contentText = (content: readonly ContentPart[]): string =>
  content.map((part) => (part.type === 'text' ? part.text : '[image]')).join('\n')

const CHARS_PER_TOKEN = 3.5
/** What a picture costs; providers differ, so this is on the high side. */
const TOKENS_PER_IMAGE = 1_600

const partTokens = (part: ContentPart): number =>
  part.type === 'image' ? TOKENS_PER_IMAGE : part.text.length / CHARS_PER_TOKEN

/** A rough count, used only until the provider reports the real one. */
export const estimateTokens = (messages: readonly Message[]): number =>
  Math.ceil(
    messages.reduce((total, message) => {
      switch (message.role) {
        case 'user':
          return total + message.content.reduce((sum, part) => sum + partTokens(part), 4)
        case 'assistant':
          return (
            total +
            (message.text.length + JSON.stringify(message.toolCalls).length) / CHARS_PER_TOKEN
          )
        case 'tool':
          return (
            total +
            message.results.reduce(
              (sum, result) => sum + result.content.reduce((s, part) => s + partTokens(part), 8),
              0,
            )
          )
      }
    }, 0),
  )
