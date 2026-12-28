import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { App } from './App.tsx'
import { createAssistant } from './ai/assistant.ts'
import { editorUiSlice } from './store/slices/editorUi.ts'
import { createPanelRegistry } from './plugins/panelRegistry.ts'
import { registerCorePlugins } from './plugins/corePlugins.ts'
import { createEditorPluginHost } from './plugins/editorHost.ts'
import { createPluginTrust } from './plugins/pluginTrust.ts'
import { createPreviewHub } from './preview/previewHub.ts'
import { createAssetStore } from './project/assetStore.ts'
import { createProjectSession } from './project/session.ts'
import { createEditorTextureProvider } from './project/textures.ts'
import { createAppUpdater } from './pwa/register.ts'
import { createRPGStudioApi, installRPGStudioGlobal } from './scripting/global.ts'
import { createEditorStore } from './store/index.ts'

const boot = async (): Promise<void> => {
  const handle = createEditorStore()
  const assets = createAssetStore()
  const panels = createPanelRegistry()
  // Order matters: both subscribe to the asset store, in this order. The texture provider must
  // drop its cache first, or the canvas (woken by the session's mirror) reloads the old image.
  const textures = createEditorTextureProvider(assets)
  const session = createProjectSession({ handle, assets })
  session.newProject()

  const preview = createPreviewHub()
  const pluginTrust = createPluginTrust(assets)
  const assistant = createAssistant({ handle, session, preview, pluginTrust })
  installRPGStudioGlobal(window, createRPGStudioApi({ handle, assets, preview }))

  const host = createEditorPluginHost({
    handle,
    assets,
    panels,
    logSink: (entry) => {
      console[entry.level](`[${entry.pluginId}] ${entry.message}`, entry.data ?? '')
    },
  })
  registerCorePlugins(host.manager)
  await host.manager.initialize()

  const updater = createAppUpdater({
    onUpdateReady: () => handle.store.dispatch(editorUiSlice.actions.updateReady()),
    onOfflineReady: () =>
      handle.store.dispatch(
        editorUiSlice.actions.statusShown({
          severity: 'success',
          text: 'RPG Studio is ready to work offline.',
        }),
      ),
  })

  const root = document.getElementById('root')
  if (!root) throw new Error('Missing #root element')
  createRoot(root).render(
    <StrictMode>
      <App
        store={handle.store}
        services={{ session, panels, textures, assistant, updater, preview, pluginTrust }}
      />
    </StrictMode>,
  )
  void updater.register()
}

void boot()
