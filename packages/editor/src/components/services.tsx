import { type TextureProvider } from '@rpgstudio/engine/renderer'
import { type ReactNode, createContext, use } from 'react'
import { type TypedUseSelectorHook, useDispatch, useSelector, useStore } from 'react-redux'

import { type Assistant } from '../ai/assistant.ts'
import { type PanelRegistry } from '../plugins/panelRegistry.ts'
import { type PluginTrust } from '../plugins/pluginTrust.ts'
// A whole-statement type import is erased entirely; `{ type X }` would keep an import of the
// module, and its `virtual:pwa-register` import only resolves in the real app build.
import type { AppUpdater } from '../pwa/register.ts'
import { type PreviewHub } from '../preview/previewHub.ts'
import { type ProjectSession } from '../project/session.ts'
import { type AppDispatch, type EditorStore, type RootState } from '../store/index.ts'

/** Everything the components need besides the store, supplied once at the root. */
export interface EditorServices {
  readonly session: ProjectSession
  readonly panels: PanelRegistry
  readonly textures: TextureProvider
  readonly assistant: Assistant
  readonly updater: AppUpdater
  /** The open Play tab, if any, for the Debug panel and `GET_PREVIEW_STATE`. */
  readonly preview: PreviewHub
  /** Which plugin code the user has agreed to run in this page. */
  readonly pluginTrust: PluginTrust
}

const ServicesContext = createContext<EditorServices | null>(null)

export const ServicesProvider = ({
  services,
  children,
}: {
  services: EditorServices
  children: ReactNode
}) => <ServicesContext value={services}>{children}</ServicesContext>

export const useServices = (): EditorServices => {
  const services = use(ServicesContext)
  if (!services) throw new Error('useServices must be used inside <ServicesProvider>')
  return services
}

export const useAppDispatch: () => AppDispatch = useDispatch
export const useAppStore: () => EditorStore = useStore
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector
