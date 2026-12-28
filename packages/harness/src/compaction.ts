import { type Message, type UserMessage, contentText, textPart } from './messages.ts'
import { type ModelProvider, type Usage } from './providers/types.ts'

/**
 * Compaction: when a conversation nears the size the model can take, it is replaced by a
 * summary the model writes, and a new conversation starts from that. Nothing of the old one
 * is kept beside the summary, because replies carry signatures that are only valid in the
 * conversation they were written in.
 */

/** Assumed when the endpoint does not say. Most current models take at least this much. */
export const DEFAULT_CONTEXT_WINDOW = 128_000
/** Compacting earlier than a huge window requires keeps each request quick and cheap. */
const MAX_WORKING_TOKENS = 200_000
const FILL = 0.75

/** The size, in tokens, at which a conversation is compacted. */
export const compactionThreshold = (contextWindow: number = DEFAULT_CONTEXT_WINDOW): number =>
  Math.min(MAX_WORKING_TOKENS, Math.floor(contextWindow * FILL))

const cut = (text: string, limit: number): string =>
  text.length <= limit
    ? text
    : `${text.slice(0, limit)}… [${text.length - limit} characters left out]`

const RESULT_CHARS = 1_200
const INPUT_CHARS = 600
const CHARS_PER_TOKEN = 3

/** The conversation as plain text, with long tool traffic shortened. */
export const renderTranscript = (messages: readonly Message[]): string =>
  messages
    .map((message) => {
      switch (message.role) {
        case 'user':
          return `USER: ${contentText(message.content)}`
        case 'assistant':
          return [
            ...(message.text ? [`ASSISTANT: ${message.text}`] : []),
            ...message.toolCalls.map(
              (call) => `CALL ${call.name}: ${cut(JSON.stringify(call.input) ?? '', INPUT_CHARS)}`,
            ),
          ].join('\n')
        case 'tool':
          return message.results
            .map(
              (result) =>
                `${result.isError ? 'FAILED' : 'RESULT'} ${result.name}: ${cut(contentText(result.content), RESULT_CHARS)}`,
            )
            .join('\n')
      }
    })
    .join('\n\n')

export interface CompactionPrompts {
  /** Tells the model what to keep when it writes the notes that replace the conversation. */
  readonly instructions: string
  /** Opens the new conversation, before the notes: what happened, and where to look for the rest. */
  readonly opening: string
}

/** For any kind of work. An application that knows what its users do should pass its own. */
export const DEFAULT_COMPACTION_PROMPTS: CompactionPrompts = {
  instructions: `You keep notes for an AI assistant that is working with a user. The transcript of their work so far is about to be deleted, and the assistant will carry on with only your notes.

Write the notes under these headings:
- What the user wants: their goals, decisions and corrections, in their own words where it matters.
- Done: what exists, with the names and identifiers needed to go on.
- Left to do: the plan and its remaining steps, and what was in progress when the transcript ends.
- Learned: problems met and how they were solved, so they are not repeated.

Be complete and specific. Write only the notes.`,
  opening: 'Our conversation grew too long, so its older part was replaced by these notes.',
}

export interface CompactionResult {
  /** What the new conversation starts with. */
  readonly message: UserMessage
  readonly usage: Usage
}

export interface CompactionRequest {
  readonly provider: ModelProvider
  /** The conversation to replace. */
  readonly messages: readonly Message[]
  /** A message the user has just sent, which goes into the new conversation as it is. */
  readonly pending?: UserMessage
  readonly contextWindow?: number | undefined
  readonly prompts?: CompactionPrompts | undefined
  readonly signal: AbortSignal
}

const lastRequest = (messages: readonly Message[]): string | undefined => {
  const message = messages.findLast((candidate) => candidate.role === 'user')
  return message ? contentText(message.content) : undefined
}

/** Has the model summarise the conversation and returns the opening message of the next one. */
export const compactConversation = async ({
  provider,
  messages,
  pending,
  contextWindow = DEFAULT_CONTEXT_WINDOW,
  prompts = DEFAULT_COMPACTION_PROMPTS,
  signal,
}: CompactionRequest): Promise<CompactionResult> => {
  const transcript = renderTranscript(messages)
  // Even shortened, a transcript can be too big for a small model; the newest part matters most.
  const room = Math.floor(contextWindow * 0.6 * CHARS_PER_TOKEN)
  const shown =
    transcript.length <= room
      ? transcript
      : `[The beginning is left out]\n${transcript.slice(transcript.length - room)}`
  const reply = await provider.send({
    system: prompts.instructions,
    messages: [
      {
        role: 'user',
        content: [textPart(`<transcript>\n${shown}\n</transcript>\n\nWrite the notes.`)],
      },
    ],
    tools: [],
    signal,
  })
  const notes = reply.stop === 'refusal' ? '' : reply.message.text.trim()
  // Without notes the end of the transcript is still far better than nothing.
  const summary = notes || shown.slice(-Math.min(shown.length, 12_000))
  const request = pending ? undefined : lastRequest(messages)
  return {
    message: {
      role: 'user',
      content: [
        textPart(
          [
            prompts.opening,
            `<notes>\n${summary}\n</notes>`,
            ...(request
              ? [
                  `My latest request, word for word:\n<request>\n${cut(request, 8_000)}\n</request>`,
                  'Carry on with it from where the notes end.',
                ]
              : []),
          ].join('\n\n'),
        ),
        ...(pending?.content ?? []),
      ],
    },
    usage: reply.usage,
  }
}
