import { type PayloadAction, createSlice } from '@reduxjs/toolkit'
import { type DatabaseTableName } from '@rpgstudio/core'

import { type PreviewStart } from '../../preview/previewStart.ts'

/**
 * `pan` drags the view instead of editing; it is the touch (and trackpad) alternative to Space + drag.
 * `play` edits nothing either: a click on a tile opens the Play tab with the game starting there, and
 * the tool you were using comes back. `event` places, selects and moves events.
 */
export type MapTool = 'pencil' | 'fill' | 'eraser' | 'collision' | 'event' | 'pan' | 'play'

/** The workspace panel id of the Map tab. */
export const MAP_PANEL_ID = 'rpgstudio.map-editor'

/** The workspace panel id of the Play tab (`rpgstudio.preview`); `corePlugins` registers it under this id. */
export const PREVIEW_PANEL_ID = 'rpgstudio.preview'

export const ZOOM_LEVELS = [1, 2, 3, 4, 6, 8] as const
export const DEFAULT_ZOOM_INDEX = 2

export interface StatusMessage {
  readonly severity: 'info' | 'success' | 'warning' | 'error'
  readonly text: string
}

/** A folder chosen to save into that already holds project files, waiting for the user's answer. */
export interface FolderConflict {
  readonly folderName: string
  /** How many project files (data and assets) the folder already has. */
  readonly existing: number
  /** Some of the existing files this project would not write, so they would stay behind. */
  readonly leftover: readonly string[]
  /** How many files stay behind in all; `leftover` is only the first few. */
  readonly leftoverCount: number
}

/** An event, named with its map because event ids are only unique within one. */
export interface EventRef {
  readonly mapId: number
  readonly eventId: number
}

export interface EditorUiState {
  /** Id of the workspace panel in front. */
  readonly workspacePanel: string
  readonly selectedMapId: number | null
  readonly selectedLayer: number
  readonly tool: MapTool
  /** The tool to return to when "Play from here" has been used. */
  readonly toolBeforePlay: MapTool
  /** The highlighted event. It may have been deleted or undone since: read it with `selectSelectedEvent`. */
  readonly selectedEvent: EventRef | null
  /** The event open in the event editor dialog. */
  readonly eventEditor: EventRef | null
  /** Tile id painted by the pencil and fill (1 is the first tileset cell). */
  readonly selectedTile: number
  readonly zoomIndex: number
  readonly showGrid: boolean
  readonly showCollision: boolean
  readonly dimInactiveLayers: boolean
  readonly databaseTable: DatabaseTableName
  /** Asset the sprite editor should show (a `.png` or `.piskel` path). */
  readonly openAssetPath: string | null
  /** The sprite (its path without extension) whose drawing is not in the project's files yet. */
  readonly unsavedSprite: string | null
  /** Counts the projects opened since the app started, to tell their files apart: paths repeat. */
  readonly projectNumber: number
  /** Where "Play from here" begins; null means the project's own start. Never saved. */
  readonly previewStart: PreviewStart | null
  /** Whether an edit made while playing keeps the player's place (on) or starts the game again (off). */
  readonly previewKeepPlace: boolean
  /** Project revision at the last save; a different current revision means unsaved work. */
  readonly savedRevision: number
  /** Name of the folder on disk the project was opened from, if any. */
  readonly folderName: string | null
  readonly status: StatusMessage | null
  /** Set while Save is waiting to hear whether to write into a folder that is not empty. */
  readonly folderConflict: FolderConflict | null
  /** A newer version of the app is downloaded and waiting for the user to reload. */
  readonly updateAvailable: boolean
  /** The AI assistant's chat is showing. A conversation carries on while it is closed. */
  readonly assistantOpen: boolean
}

const initialState: EditorUiState = {
  workspacePanel: MAP_PANEL_ID,
  selectedMapId: null,
  selectedLayer: 0,
  tool: 'pencil',
  toolBeforePlay: 'pencil',
  selectedEvent: null,
  eventEditor: null,
  selectedTile: 1,
  zoomIndex: DEFAULT_ZOOM_INDEX,
  showGrid: true,
  showCollision: false,
  dimInactiveLayers: true,
  databaseTable: 'actors',
  openAssetPath: null,
  unsavedSprite: null,
  projectNumber: 0,
  previewStart: null,
  previewKeepPlace: true,
  savedRevision: 0,
  folderName: null,
  status: null,
  folderConflict: null,
  updateAvailable: false,
  assistantOpen: false,
}

const clampZoom = (index: number): number => Math.min(ZOOM_LEVELS.length - 1, Math.max(0, index))

export const editorUiSlice = createSlice({
  name: 'editorUi',
  initialState,
  reducers: {
    workspacePanelSelected: (state, action: PayloadAction<string>): EditorUiState => ({
      ...state,
      workspacePanel: action.payload,
    }),
    mapSelected: (state, action: PayloadAction<number | null>): EditorUiState => ({
      ...state,
      selectedMapId: action.payload,
      selectedLayer: 0,
    }),
    layerSelected: (state, action: PayloadAction<number>): EditorUiState => ({
      ...state,
      selectedLayer: Math.max(0, action.payload),
    }),
    toolSelected: (state, action: PayloadAction<MapTool>): EditorUiState => ({
      ...state,
      tool: action.payload,
      // Remember what to go back to, but never remember "play" itself.
      toolBeforePlay:
        action.payload === 'play' && state.tool !== 'play' ? state.tool : state.toolBeforePlay,
    }),
    /** "Play from here": remember the tile, open the Play tab and put the previous tool back. */
    previewStartChosen: (state, action: PayloadAction<PreviewStart>): EditorUiState => ({
      ...state,
      previewStart: action.payload,
      workspacePanel: PREVIEW_PANEL_ID,
      tool: state.tool === 'play' ? state.toolBeforePlay : state.tool,
    }),
    eventSelected: (state, action: PayloadAction<EventRef | null>): EditorUiState => ({
      ...state,
      selectedEvent: action.payload,
    }),
    eventEditorOpened: (state, action: PayloadAction<EventRef>): EditorUiState => ({
      ...state,
      selectedEvent: action.payload,
      eventEditor: action.payload,
    }),
    eventEditorClosed: (state): EditorUiState => ({ ...state, eventEditor: null }),
    tileSelected: (state, action: PayloadAction<number>): EditorUiState => ({
      ...state,
      selectedTile: Math.max(1, action.payload),
    }),
    zoomSet: (state, action: PayloadAction<number>): EditorUiState => ({
      ...state,
      zoomIndex: clampZoom(action.payload),
    }),
    zoomStepped: (state, action: PayloadAction<1 | -1>): EditorUiState => ({
      ...state,
      zoomIndex: clampZoom(state.zoomIndex + action.payload),
    }),
    gridToggled: (state): EditorUiState => ({ ...state, showGrid: !state.showGrid }),
    collisionOverlayToggled: (state): EditorUiState => ({
      ...state,
      showCollision: !state.showCollision,
    }),
    dimInactiveLayersToggled: (state): EditorUiState => ({
      ...state,
      dimInactiveLayers: !state.dimInactiveLayers,
    }),
    databaseTableSelected: (state, action: PayloadAction<DatabaseTableName>): EditorUiState => ({
      ...state,
      databaseTable: action.payload,
    }),
    /** Opens an image in the sprite editor and brings it to the front. */
    assetOpened: (state, action: PayloadAction<string>): EditorUiState => ({
      ...state,
      openAssetPath: action.payload,
      workspacePanel: 'rpgstudio.pixel-editor',
    }),
    unsavedSpriteSet: (state, action: PayloadAction<string | null>): EditorUiState => ({
      ...state,
      unsavedSprite: action.payload,
    }),
    previewStartSet: (state, action: PayloadAction<PreviewStart | null>): EditorUiState => ({
      ...state,
      previewStart: action.payload,
    }),
    previewKeepPlaceSet: (state, action: PayloadAction<boolean>): EditorUiState => ({
      ...state,
      previewKeepPlace: action.payload,
    }),
    projectSaved: (
      state,
      action: PayloadAction<{ revision: number; folderName?: string | null }>,
    ): EditorUiState => ({
      ...state,
      savedRevision: action.payload.revision,
      folderName:
        action.payload.folderName === undefined ? state.folderName : action.payload.folderName,
    }),
    /** A new or opened project: nothing is selected and nothing is unsaved. */
    projectOpened: (
      state,
      action: PayloadAction<{ folderName: string | null }>,
    ): EditorUiState => ({
      ...state,
      selectedMapId: null,
      selectedLayer: 0,
      selectedEvent: null,
      eventEditor: null,
      openAssetPath: null,
      unsavedSprite: null,
      projectNumber: state.projectNumber + 1,
      previewStart: null,
      savedRevision: 0,
      folderName: action.payload.folderName,
    }),
    statusShown: (state, action: PayloadAction<StatusMessage>): EditorUiState => ({
      ...state,
      status: action.payload,
    }),
    folderConflictAsked: (state, action: PayloadAction<FolderConflict>): EditorUiState => ({
      ...state,
      folderConflict: action.payload,
    }),
    folderConflictAnswered: (state): EditorUiState => ({ ...state, folderConflict: null }),
    assistantToggled: (state): EditorUiState => ({
      ...state,
      assistantOpen: !state.assistantOpen,
    }),
    updateReady: (state): EditorUiState => ({ ...state, updateAvailable: true }),
    updateDismissed: (state): EditorUiState => ({ ...state, updateAvailable: false }),
    statusDismissed: (state): EditorUiState => ({ ...state, status: null }),
  },
})
