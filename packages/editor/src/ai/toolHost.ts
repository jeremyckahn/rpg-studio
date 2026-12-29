import { type Project, type RgbaImage, type Tilemap } from '@rpgstudio/core'
import { type ContentPart, ToolError, type ToolSuccess, textPart } from '@rpgstudio/harness'

import { type AssetStore } from '../project/assetStore.ts'
import { type ProjectSession } from '../project/session.ts'
import { type PluginTrust } from '../plugins/pluginTrust.ts'
import { type PreviewHub } from '../preview/previewHub.ts'
import { applyActions } from '../scripting/applyActions.ts'
import { type EditorStoreHandle } from '../store/index.ts'
import { type ImageDecoder } from '../project/decodeImage.ts'
import { decodeImage as defaultDecode, toImagePart } from './images.ts'

export interface PlanStep {
  readonly title: string
  readonly status: 'pending' | 'active' | 'done'
}

/** An image the user put into the chat, which the assistant may turn into an asset. */
export interface Attachment {
  readonly name: string
  readonly mediaType: string
  readonly bytes: Uint8Array
}

/** What the tools work on: the same store, assets and session the rest of the editor uses. */
export interface ToolHostOptions {
  readonly handle: EditorStoreHandle
  readonly assets: AssetStore
  readonly session: ProjectSession
  readonly preview?: PreviewHub
  /** Told about plugin code the user approved in the chat, so the Play tab does not ask again. */
  readonly pluginTrust?: PluginTrust
  /** Changes in one group are one undo step; the chat gives each request a group. */
  readonly historyGroup: () => string
  readonly seesImages: () => boolean
  readonly attachments: () => readonly Attachment[]
  readonly setPlan: (plan: readonly PlanStep[]) => void
  readonly decodeImage?: ImageDecoder
}

export interface ToolHost extends ToolHostOptions {
  readonly project: () => Project
  /** The map, or a `ToolError` that lists the maps there are. */
  readonly map: (id: number) => Tilemap
  /** Applies validated project actions, all or none, or throws a `ToolError` saying why not. */
  readonly apply: (actions: readonly unknown[]) => Project
  readonly decode: ImageDecoder
  /** Reads and decodes an image asset. */
  readonly image: (path: string) => Promise<RgbaImage>
  /** Text, with the picture after it if the model can see pictures. */
  readonly withPicture: (text: string, image: RgbaImage) => ToolSuccess
}

export const createToolHost = (options: ToolHostOptions): ToolHost => {
  const { handle, assets, decodeImage = defaultDecode } = options
  const project = (): Project => handle.store.getState().project.data
  return {
    ...options,
    decode: decodeImage,
    project,
    map: (id) => {
      const { maps } = project()
      const found = maps.find((map) => map.id === id)
      if (found) return found
      throw new ToolError(
        `Map ${id} does not exist. The maps are: ${maps.map((map) => `${map.id} "${map.name}"`).join(', ')}`,
      )
    },
    apply: (actions) => {
      const result = applyActions(handle, actions, options.historyGroup())
      if (!result.success) throw new ToolError(`Nothing was changed. ${result.error}`)
      return result.data.project
    },
    image: async (path) => {
      const bytes = assets.readBytes(path)
      if (!bytes) {
        const images = assets
          .list()
          .filter((asset) => /^img\/.+\.(?:png|jpe?g|gif|webp)$/i.test(asset))
        throw new ToolError(`${path} is not in the project. The images are: ${images.join(', ')}`)
      }
      try {
        return await decodeImage(bytes)
      } catch {
        throw new ToolError(`${path} could not be read as an image`)
      }
    },
    withPicture: (text, image): ToolSuccess => {
      const content: readonly ContentPart[] = options.seesImages()
        ? [textPart(text), toImagePart(image)]
        : [textPart(text)]
      return { content }
    },
  }
}

export const toText = (value: unknown): string => JSON.stringify(value)

export const nextId = (rows: readonly { readonly id: number }[]): number =>
  Math.max(0, ...rows.map((row) => row.id)) + 1

/** Without the keys whose value is undefined, which strict schemas would reject. */
export const defined = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, child]) => child !== undefined)) as Partial<T>
