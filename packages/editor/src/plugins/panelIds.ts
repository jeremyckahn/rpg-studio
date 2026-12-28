import { MAP_PANEL_ID, PREVIEW_PANEL_ID } from '../store/slices/editorUi.ts'

/** Panel ids of the first-party plugins, shared with `editorUi.workspacePanel`. */
export const PANEL_IDS = {
  map: MAP_PANEL_ID,
  database: 'rpgstudio.database',
  pixel: 'rpgstudio.pixel-editor',
  preview: PREVIEW_PANEL_ID,
} as const
