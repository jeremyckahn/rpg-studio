import { type MapEvent, type Project, type Tilemap } from '@rpgstudio/core'

import { type RootState } from './index.ts'
import { MAP_PANEL_ID } from './slices/editorUi.ts'

export const selectProject = (state: RootState): Project => state.project.data

export const selectMaps = (state: RootState): readonly Tilemap[] => state.project.data.maps

/** The selected map, falling back to the project's first map. */
export const selectCurrentMap = (state: RootState): Tilemap | undefined => {
  const { maps } = state.project.data
  return maps.find((map) => map.id === state.editorUi.selectedMapId) ?? maps[0]
}

/** The highlighted event of the map on screen, if it still exists. */
export const selectSelectedEvent = (state: RootState): MapEvent | undefined => {
  const map = selectCurrentMap(state)
  const selected = state.editorUi.selectedEvent
  return map && selected?.mapId === map.id
    ? map.events.find((event) => event.id === selected.eventId)
    : undefined
}

/** The map whose event is open in the event editor; undefined while the editor is not showing. */
export const selectEditedEventMap = (state: RootState): Tilemap | undefined => {
  const { eventEditor, workspacePanel } = state.editorUi
  return eventEditor && workspacePanel === MAP_PANEL_ID
    ? state.project.data.maps.find((map) => map.id === eventEditor.mapId)
    : undefined
}

/** Unsaved project data, or unsaved asset changes (uploads, sprite saves, removals). */
export const selectIsDirty = (state: RootState): boolean =>
  state.project.revision !== state.editorUi.savedRevision || state.assets.unsaved

/** Anything that leaving or replacing the project would lose: a sprite being drawn counts too. */
export const selectHasUnsavedWork = (state: RootState): boolean =>
  selectIsDirty(state) || state.editorUi.unsavedSprite !== null

export const selectCanUndo = (state: RootState): boolean => state.history.past.length > 0

export const selectCanRedo = (state: RootState): boolean => state.history.future.length > 0
