import { PREVIEW_PANEL_ID } from '../store/slices/editorUi.ts'

/** Panel ids of the first-party plugins, shared with `editorUi.workspacePanel`. */
export const PANEL_IDS = {
  map: 'rpgstudio.map-editor',
  database: 'rpgstudio.database',
  pixel: 'rpgstudio.pixel-editor',
  preview: PREVIEW_PANEL_ID,
} as const
