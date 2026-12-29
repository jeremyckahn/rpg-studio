import {
  type Agent,
  type AgentEvent,
  type Approval,
  type FetchLike,
  type ImagePart,
  type ModelInfo,
  type ModelProvider,
  type ProviderSettings,
  type RunResult,
  type Tool,
  type ToolCall,
  contentText,
  createAgent,
  createProvider,
  textPart,
} from '@rpgstudio/harness'
import { type Unsubscribe, bytesToBase64 } from '@rpgstudio/core'

import { type ImageDecoder } from '../project/decodeImage.ts'
import { type PluginTrust } from '../plugins/pluginTrust.ts'
import { type PreviewHub } from '../preview/previewHub.ts'
import { type ProjectSession } from '../project/session.ts'
import { type EditorStoreHandle } from '../store/index.ts'
import {
  type AiSettings,
  type AiSettingsStorage,
  type ApprovalMode,
  createAiSettingsStorage,
} from './aiSettings.ts'
import {
  type Checkpoint,
  hasChangedSince,
  restoreCheckpoint,
  takeCheckpoint,
} from './checkpoints.ts'
import { COMPACTION_PROMPTS, SYSTEM_PROMPT, editorContext } from './systemPrompt.ts'
import { type Attachment, type PlanStep } from './toolHost.ts'
import { createEditorTools } from './tools/index.ts'

export type ChatItem =
  | {
      readonly kind: 'user'
      readonly id: number
      readonly text: string
      readonly images: readonly { readonly name: string; readonly url: string }[]
      /** Whether "Revert" would change anything; false until the turn has changed something. */
      readonly canRevert: boolean
    }
  | { readonly kind: 'assistant'; readonly id: number; readonly text: string }
  | {
      readonly kind: 'tool'
      readonly id: number
      readonly callId: string
      readonly name: string
      readonly summary: string
      readonly status: 'running' | 'done' | 'failed'
      readonly input: unknown
      readonly output: string
      readonly images: readonly string[]
    }
  | {
      readonly kind: 'notice'
      readonly id: number
      readonly severity: 'info' | 'warning' | 'error'
      readonly text: string
    }

/** An item before it has its number. Spelled out per kind, because `Omit` merges a union. */
type NewItem = ChatItem extends infer Item
  ? Item extends ChatItem
    ? Omit<Item, 'id'>
    : never
  : never

export interface PendingApproval {
  readonly callId: string
  readonly tool: string
  readonly summary: string
  readonly input: unknown
  /** Plugin code asks every time; for anything else the user can stop being asked. */
  readonly canAlwaysAllow: boolean
}

export interface TokenTotals {
  readonly inputTokens: number
  readonly cachedTokens: number
  readonly outputTokens: number
}

export interface AssistantState {
  readonly settings: AiSettings | null
  readonly running: boolean
  /** What it is doing, in a few words; null while idle. */
  readonly activity: string | null
  readonly items: readonly ChatItem[]
  readonly plan: readonly PlanStep[]
  readonly approval: PendingApproval | null
  /** The last run ended early (stopped, paused, failed) and can carry on. */
  readonly canResume: boolean
  readonly usage: TokenTotals
  /** What the user has typed and not sent, kept here so that closing the panel does not lose it. */
  readonly draft: string
}

export type ConnectionTest =
  | { readonly ok: true; readonly message: string; readonly warning?: string }
  | { readonly ok: false; readonly message: string }

export interface Assistant {
  readonly getState: () => AssistantState
  readonly subscribe: (listener: () => void) => Unsubscribe
  readonly configure: (settings: AiSettings) => void
  readonly forgetSettings: () => void
  readonly setDraft: (draft: string) => void
  readonly send: (text: string, attachments?: readonly Attachment[]) => Promise<void>
  readonly resume: () => Promise<void>
  readonly stop: () => void
  readonly answerApproval: (answer: 'allow' | 'always' | 'deny', reason?: string) => void
  /** Puts the project back to how it was before that message was sent. */
  readonly revert: (itemId: number) => void
  /** Forgets the conversation, not the project. Does nothing while it is working. */
  readonly newChat: () => void
  readonly listModels: (settings: ProviderSettings) => Promise<readonly ModelInfo[]>
  readonly testConnection: (settings: ProviderSettings) => Promise<ConnectionTest>
}

export interface AssistantOptions {
  readonly handle: EditorStoreHandle
  readonly session: ProjectSession
  readonly preview?: PreviewHub
  readonly pluginTrust?: PluginTrust
  readonly storage?: AiSettingsStorage
  readonly fetcher?: FetchLike
  readonly decodeImage?: ImageDecoder
  /** Waits between retries; tests pass one that does not. */
  readonly delay?: (ms: number, signal: AbortSignal) => Promise<void>
}

/** How often streaming text redraws the panel. */
const REDRAW_MS = 40
const NO_TOKENS: TokenTotals = { inputTokens: 0, cachedTokens: 0, outputTokens: 0 }
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const

const imageType = (type: string): ImagePart['mediaType'] =>
  IMAGE_TYPES.find((known) => known === type) ?? 'image/png'

const mustAsk = (kind: Tool['kind'], mode: ApprovalMode): boolean =>
  kind === 'guarded' ||
  (kind === 'risky' && mode !== 'never') ||
  (kind === 'edit' && mode === 'edits')

/** `draw_image` → "Draw image", for a tool that has nothing better to say. */
const titleOf = (name: string): string =>
  name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ')

/**
 * The AI assistant as the panel sees it: one conversation, its settings and what it is doing.
 * It lives beside the store, not in a component, so work carries on while the panel is closed.
 */
export const createAssistant = ({
  handle,
  session,
  preview,
  pluginTrust,
  storage = createAiSettingsStorage(),
  fetcher,
  decodeImage,
  delay,
}: AssistantOptions): Assistant => {
  const { store } = handle
  const { assets } = session
  const checkpointHost = { handle, assets }

  let state: AssistantState = {
    settings: storage.load(),
    running: false,
    activity: null,
    items: [],
    plan: [],
    approval: null,
    canResume: false,
    usage: NO_TOKENS,
    draft: '',
  }
  let listeners: readonly (() => void)[] = []
  let redraw: ReturnType<typeof setTimeout> | null = null
  let nextItem = 1
  let turn = 0
  let checkpoints: ReadonlyMap<number, Checkpoint> = new Map()
  let attachments: readonly Attachment[] = []
  /** Told to the model with the next message: what happened to the project behind its back. */
  let news: readonly string[] = []
  let alwaysAllowed: ReadonlySet<string> = new Set()
  let agent: Agent | null = null
  let provider: ModelProvider | null = null
  let modelSeesImages = true
  let controller: AbortController | null = null
  let replacingProject = false
  let lastSeenProject = store.getState().project.data
  let answer: ((approval: Approval) => void) | null = null

  const announce = (): void => {
    if (redraw !== null) clearTimeout(redraw)
    redraw = null
    listeners.forEach((listener) => {
      listener()
    })
  }
  const update = (changes: Partial<AssistantState>, soon = false): void => {
    state = { ...state, ...changes }
    if (!soon) announce()
    else redraw ??= setTimeout(announce, REDRAW_MS)
  }
  const add = (item: NewItem): number => {
    const id = nextItem
    nextItem += 1
    update({ items: [...state.items, { ...item, id }] })
    return id
  }
  const notice = (severity: 'info' | 'warning' | 'error', text: string): void => {
    add({ kind: 'notice', severity, text })
  }
  const change = (id: number, edit: (item: ChatItem) => ChatItem, soon = false): void => {
    update({ items: state.items.map((item) => (item.id === id ? edit(item) : item)) }, soon)
  }

  const seesImages = (): boolean => (state.settings?.provider.images ?? false) && modelSeesImages

  const tools = createEditorTools({
    handle,
    assets,
    session,
    ...(preview ? { preview } : {}),
    ...(pluginTrust ? { pluginTrust } : {}),
    ...(decodeImage ? { decodeImage } : {}),
    historyGroup: () => `assistant-${turn}`,
    seesImages,
    attachments: () => attachments,
    setPlan: (plan) => {
      update({ plan })
    },
  }).map((tool): Tool =>
    // The one tool that replaces the project itself; anyone else doing so stops the work.
    tool.name === 'new_project'
      ? {
          ...tool,
          run: async (call, context) => {
            replacingProject = true
            try {
              return await tool.run(call, context)
            } finally {
              replacingProject = false
            }
          },
        }
      : tool,
  )

  const refreshReverts = (): void => {
    update({
      items: state.items.map((item) => {
        if (item.kind !== 'user') return item
        const checkpoint = checkpoints.get(item.id)
        const canRevert = checkpoint !== undefined && hasChangedSince(checkpointHost, checkpoint)
        return canRevert === item.canRevert ? item : { ...item, canRevert }
      }),
    })
  }

  const settleApproval = (approval: Approval): void => {
    const waiting = answer
    answer = null
    update({ approval: null })
    waiting?.(approval)
  }

  const stop = (): void => {
    controller?.abort()
    settleApproval({ allowed: false })
  }

  assets.subscribe((event) => {
    if (event.type !== 'reset') return
    // Another project is open: going back to a state of the old one would mix the two.
    checkpoints = new Map()
    if (!replacingProject && state.items.length > 0) {
      news = [...news, 'A different project has been opened since your last message.']
      stop()
    }
    refreshReverts()
  })

  const approve = (call: ToolCall, tool: Tool): Approval | Promise<Approval> => {
    const mode = state.settings?.approval ?? 'risky'
    if (!mustAsk(tool.kind, mode) || alwaysAllowed.has(tool.name)) return { allowed: true }
    return new Promise((resolve) => {
      answer = resolve
      update({
        activity: 'Waiting for you',
        approval: {
          callId: call.id,
          tool: tool.name,
          summary: tool.summarize(call.input) || titleOf(tool.name),
          input: call.input,
          canAlwaysAllow: tool.kind !== 'guarded',
        },
      })
    })
  }

  /** Turns the agent's events into the list the panel shows. */
  const listen = () => {
    let reply: number | null = null
    let text = ''
    const showReply = (soon: boolean): void => {
      if (reply === null) {
        if (!text.trim()) return
        reply = add({ kind: 'assistant', text })
      } else {
        const shown = text
        change(reply, (item) => (item.kind === 'assistant' ? { ...item, text: shown } : item), soon)
      }
    }
    return (event: AgentEvent): void => {
      switch (event.type) {
        case 'reply-started':
          reply = null
          text = ''
          update({ activity: 'Thinking…' })
          return
        case 'text':
          text += event.delta
          showReply(true)
          return
        case 'thinking':
          return
        case 'reply-discarded': {
          const discarded = reply
          reply = null
          text = ''
          if (discarded !== null) {
            update({ items: state.items.filter((item) => item.id !== discarded) })
          }
          return
        }
        case 'reply-finished':
          ;({ text } = event.message)
          showReply(false)
          return
        case 'tool-started': {
          const { call } = event
          const tool = tools.find((candidate) => candidate.name === call.name)
          const summary = tool?.summarize(call.input) || titleOf(call.name)
          add({
            kind: 'tool',
            callId: call.id,
            name: call.name,
            summary,
            status: 'running',
            input: call.input,
            output: '',
            images: [],
          })
          update({ activity: summary })
          return
        }
        case 'tool-finished': {
          const { call, result } = event
          const item = state.items.findLast(
            (candidate) => candidate.kind === 'tool' && candidate.callId === call.id,
          )
          if (!item) return
          change(item.id, (old) =>
            old.kind === 'tool'
              ? {
                  ...old,
                  status: result.isError ? 'failed' : 'done',
                  output: contentText(result.content.filter((part) => part.type === 'text')),
                  images: result.content.flatMap((part) =>
                    part.type === 'image' ? [`data:${part.mediaType};base64,${part.data}`] : [],
                  ),
                }
              : old,
          )
          update({ activity: 'Thinking…' })
          return
        }
        case 'usage': {
          const { usage } = event
          update({
            usage: {
              inputTokens: state.usage.inputTokens + usage.inputTokens,
              cachedTokens: state.usage.cachedTokens + usage.cachedTokens,
              outputTokens: state.usage.outputTokens + usage.outputTokens,
            },
          })
          return
        }
        case 'retrying':
          update({
            activity: `${event.reason} Trying again in ${Math.ceil(event.delayMs / 1000)} s…`,
          })
          return
        case 'compacting':
          update({ activity: 'Summarising the conversation to make room…' })
          return
        case 'compacted':
          notice('info', 'The conversation was getting long, so its older part was summarised.')
      }
    }
  }

  const report = (result: RunResult): void => {
    switch (result.outcome) {
      case 'done':
        return
      case 'stopped':
        notice('info', 'Stopped.')
        return
      case 'paused':
        notice('info', 'This is taking many steps. Press Continue to let the assistant go on.')
        return
      case 'refused':
        notice('error', `The model declined to answer. ${result.detail ?? ''}`.trim())
        return
      case 'failed':
        notice('error', result.error.message)
    }
  }

  const work = async (start: (agent: Agent, signal: AbortSignal) => Promise<RunResult>) => {
    const { settings } = state
    if (!settings || state.running) return
    const running = new AbortController()
    controller = running
    update({ running: true, canResume: false, activity: 'Connecting…' })
    try {
      if (!provider) {
        provider = createProvider(settings.provider, fetcher)
        agent?.setProvider(provider, settings.provider.contextWindow)
      }
      agent ??= createAgent({
        provider,
        system: SYSTEM_PROMPT,
        compactionPrompts: COMPACTION_PROMPTS,
        tools,
        contextWindow: settings.provider.contextWindow,
        ...(delay ? { delay } : {}),
      })
      modelSeesImages = (await provider.profile(running.signal)).images !== false
      const result = await start(agent, running.signal)
      report(result)
      update({ canResume: result.outcome !== 'done' && result.outcome !== 'refused' })
    } catch (error) {
      report({
        outcome: 'failed',
        error: error instanceof Error ? error : new Error(String(error)),
      })
    } finally {
      controller = null
      lastSeenProject = store.getState().project.data
      // A tool cut short by an error would otherwise seem to run for ever.
      update({
        running: false,
        activity: null,
        items: state.items.map((item) =>
          item.kind === 'tool' && item.status === 'running' ? { ...item, status: 'failed' } : item,
        ),
      })
      refreshReverts()
    }
  }

  const runOptions = (signal: AbortSignal) => ({ signal, onEvent: listen(), approve })

  const connect = (settings: ProviderSettings): ModelProvider => createProvider(settings, fetcher)

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners = [...listeners, listener]
      return () => {
        listeners = listeners.filter((candidate) => candidate !== listener)
      }
    },
    configure: (settings) => {
      const saved = storage.save(settings)
      provider = null
      update({ settings })
      if (!saved)
        notice('warning', 'The browser did not store the settings; they last until you leave.')
    },
    forgetSettings: () => {
      stop()
      storage.clear()
      provider = null
      update({ settings: null })
    },
    setDraft: (draft) => {
      update({ draft })
    },
    send: async (text, files = []) => {
      if (!state.settings || state.running || (!text.trim() && files.length === 0)) return
      turn += 1
      const checkpoint = takeCheckpoint(checkpointHost)
      attachments = [...attachments, ...files]
      const urls = files.map(({ name, mediaType, bytes }) => ({
        name,
        url: `data:${mediaType};base64,${bytesToBase64(bytes)}`,
      }))
      const edited =
        agent !== null && news.length === 0 && store.getState().project.data !== lastSeenProject
          ? ['The project has been edited since your last message.']
          : []
      const context = editorContext(store.getState(), [
        ...news,
        ...edited,
        ...(files.length > 0 ? [`Attached: ${files.map(({ name }) => name).join(', ')}`] : []),
      ])
      news = []
      const id = add({
        kind: 'user',
        text,
        images: urls,
        canRevert: false,
      })
      checkpoints = new Map(checkpoints).set(id, checkpoint)
      await work((running, signal) => {
        const pictures = seesImages()
          ? files.map(({ mediaType, bytes }): ImagePart => ({
              type: 'image',
              mediaType: imageType(mediaType),
              data: bytesToBase64(bytes),
            }))
          : []
        return running.run(
          [...pictures, textPart(`${text}\n\n${context}`.trim())],
          runOptions(signal),
        )
      })
    },
    resume: () => work((running, signal) => running.resume(runOptions(signal))),
    stop,
    answerApproval: (choice, reason) => {
      const { approval } = state
      if (!approval) return
      if (choice === 'always' && approval.canAlwaysAllow) {
        alwaysAllowed = new Set(alwaysAllowed).add(approval.tool)
      }
      settleApproval(
        choice === 'deny'
          ? { allowed: false, ...(reason?.trim() ? { reason: reason.trim() } : {}) }
          : { allowed: true },
      )
    },
    revert: (itemId) => {
      const checkpoint = checkpoints.get(itemId)
      if (!checkpoint || state.running) return
      restoreCheckpoint(checkpointHost, checkpoint)
      const item = state.items.find(({ id }) => id === itemId)
      const said = item?.kind === 'user' ? item.text.slice(0, 80) : ''
      news = [
        ...news,
        `The user put the project back to how it was before the message "${said}". Changes made after it are gone.`,
      ]
      lastSeenProject = store.getState().project.data
      notice('info', 'The project is back to how it was before that message.')
      refreshReverts()
    },
    newChat: () => {
      if (state.running) return
      agent = null
      checkpoints = new Map()
      attachments = []
      news = []
      alwaysAllowed = new Set()
      update({ items: [], plan: [], canResume: false, usage: NO_TOKENS })
    },
    listModels: (settings) => connect(settings).listModels(),
    testConnection: async (settings) => {
      try {
        const { message } = await connect(settings).send({
          system: 'You are testing a connection.',
          messages: [{ role: 'user', content: [textPart('Call the tool named ready.')] }],
          tools: [
            {
              name: 'ready',
              description: 'Says that you are ready',
              inputSchema: { type: 'object', properties: {}, additionalProperties: false },
            },
          ],
          signal: AbortSignal.timeout(60_000),
        })
        return message.toolCalls.length > 0
          ? { ok: true, message: `${settings.model} is ready.` }
          : {
              ok: true,
              message: `${settings.model} answered.`,
              warning:
                'It did not use the test tool. The assistant works through tools, so pick a model that supports them if it only talks and changes nothing.',
            }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}
