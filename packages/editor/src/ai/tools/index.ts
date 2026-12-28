import { type Tool } from '@rpgstudio/harness'

import { guideTool } from '../guides.ts'
import { type ToolHostOptions, createToolHost } from '../toolHost.ts'
import { artTools } from './art.ts'
import { databaseTools } from './database.ts'
import { mapTools } from './maps.ts'
import { playTools } from './play.ts'
import { pluginTools } from './plugins.ts'
import { projectTools } from './project.ts'
import { soundTools } from './sound.ts'

/** Everything the assistant can do. The order is part of the cached prompt, so it is fixed. */
export const createEditorTools = (options: ToolHostOptions): readonly Tool[] => {
  const host = createToolHost(options)
  return [
    guideTool(),
    ...projectTools(host),
    ...databaseTools(host),
    ...mapTools(host),
    ...artTools(host),
    ...soundTools(host),
    ...playTools(host),
    ...pluginTools(host),
  ]
}
