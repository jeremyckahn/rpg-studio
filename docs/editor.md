# Editor (`@rpgstudio/editor`)

A React 19 + MUI app around a Redux Toolkit store, a PixiJS map canvas, an embedded Pixel Pal
sprite editor, an in-browser game exporter and an optional AI assistant. It builds
as an installable PWA (`pnpm build:app`) and also as a small library
(`src/index.ts`, React-free) for plugin authors and tools.

## 1. Source map

```
src/main.tsx            boot: store, assets, session, plugin host, assistant, render
src/App.tsx             providers (Redux, services, MUI theme) around MasterLayout
src/store/              Redux: slices, pure ops, history middleware, selectors
src/project/            AssetStore, file systems, persistence, session, textures
src/plugins/            plugin host (capabilities), panel registry, core plugins
src/components/         layout (desktop docks and compact sheet), menu bar, asset browser, map panels, database editor
src/canvas/             map scene (Pixi), geometry, paint tools, touch gestures
src/pixelPal/           Pixel Pal: its connection to the project's files, panel, texture invalidation
src/export/             packager, zip helpers, project archive, engine file loader
src/preview/            the Play tab: controller, pure helpers, editor wiring, panel
src/ai/                 the assistant: tools, prompt, guides, conversation, settings, checkpoints, project check
src/scripting/          queries, applyActions, window.RPGStudio
src/pwa/register.ts     service worker registration and the update flow (production only)
scripts/                icon generator, engine-player and license-notice Vite plugins
public/                 icons
```

## 2. The store (`src/store/`)

State shape (`RootState`):

| Key                  | Contents                                                                                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`            | `{ data: Project, revision: number }`. `revision` counts accepted changes.                                                                                                                            |
| `history`            | `{ past, future, lastGroup }` of `ProjectState` snapshots (cap 200)                                                                                                                                   |
| `editorUi`           | selection (map, layer, tile, tool), zoom index, overlays, active workspace panel, `openAssetPath`, `unsavedSprite`, `projectNumber`, `savedRevision`, `folderName`, `status` message, `assistantOpen` |
| `assets`             | `{ paths: string[], versions: Record<path, number> }` mirror of the AssetStore                                                                                                                        |
| `plugin_<id>_<name>` | slices injected at runtime by plugins                                                                                                                                                                 |

Create one with `createEditorStore({ project? })` → `{ store, injectReducer }`. It is built with
`combineSlices(...).withLazyLoadedSlices()`; `injectReducer(path, reducer)` adds state at
runtime and refuses the four core keys or a duplicate. `immutableCheck` is off and
`serializableCheck` skips `history` (walking a large project and every snapshot on every dispatch is waste;
immutability is enforced by lint instead). Selectors live in `selectors.ts`
(`selectCurrentMap`, `selectIsDirty`, `selectCanUndo`, …).

### Project actions

The seventeen actions an editor, plugin, console user or agent can use to change a project.
Their payload schemas are in core `schemas/actions.ts`; the action `type` is
`project/<name>`; creators are `projectActions.<name>(payload, historyGroup?)`.

| Action                   | Effect                                                                  |
| ------------------------ | ----------------------------------------------------------------------- |
| `project/setTiles`       | Set tiles `{x,y,tile}[]` on one layer                                   |
| `project/fillArea`       | Fill a rectangle (corners in any order) with a tile                     |
| `project/floodFill`      | 4-connected flood fill on one layer                                     |
| `project/setCollision`   | Set collision flags on cells                                            |
| `project/createMap`      | Add a map (next free id, or a requested one)                            |
| `project/setMapProps`    | Tileset, tile size, music and ambience (`null` clears a sound)          |
| `project/resizeMap`      | Grow or shrink, keeping content, dropping events that fall outside      |
| `project/renameMap`      | Rename                                                                  |
| `project/deleteMap`      | Delete (refused for the start map or a transfer target)                 |
| `project/addLayer`       | Append an empty layer (max 8)                                           |
| `project/removeLayer`    | Remove a layer (min 1)                                                  |
| `project/setLayerProps`  | Name, `visible`, `above`                                                |
| `project/upsertRecord`   | Insert/replace a database record, validated by its table's schema       |
| `project/deleteRecord`   | Delete a record (refused if anything references it)                     |
| `project/upsertMapEvent` | Insert/replace a map event                                              |
| `project/removeMapEvent` | Remove a map event                                                      |
| `project/updateMeta`     | Change project metadata (name, start position/map/party, switch names…) |

Not in this list on purpose: `project/projectLoaded`, `project/projectRestored` and
`project/projectReverted` (internal; they replace the whole project, the last one undoably, for the assistant's Revert) and the UI/asset/history actions. The console API, the AI
tools and the plugin host accept **only** the seventeen, via `ProjectActionSchema`.

### `applyProjectAction` (`projectOps.ts`): the single mutation path

`applyProjectAction(project, action) → Result<Project>`. Pure; never mutates its input; returns a
new project sharing everything it did not touch. Behaviour to rely on:

- `resizeMap` also clamps the start position when the start map is resized; `deleteMap` uses explicit checks (not full-schema validation: it refuses the start map and maps that are transfer targets); `removeMapEvent` only checks that the event exists.
- Tile operations validate their inputs (cells in bounds, layer exists) and apply
  **atomically**: one bad cell refuses the whole action.
- Operations that change relationships (`resizeMap`, `deleteMap`, records, events, meta)
  build a candidate and validate it with the full `ProjectSchema`, so references can never
  dangle. They return the schema's first three issues as the error message.
- Messages are written for an AI to act on: "Cell (99, 0) is outside the 6x4 map",
  "Map 2 is still the destination of event 1 on map 1".
- The reducers (`slices/project.ts`) are one-liners that call this and return either
  `{ data, revision + 1 }` or the **same state object** on refusal.

### History (`history.ts`)

Middleware, not a reducer. On an undoable action it records `state.project` before and, if the
reference changed, dispatches `history/recorded`. `undo()` / `redo()` swap in snapshots via
`project/projectRestored`. Undoable types are derived from `ProjectActionSchema`, so new actions
are undoable automatically. Actions with equal `meta.historyGroup` in a row coalesce into one
step; the paint tools use a fresh group per stroke and the assistant uses one per message.
`projectLoaded` clears history. A snapshot carries its `revision`, so undoing back to the saved
revision makes `selectIsDirty` false.

**Unsaved work.** `selectIsDirty` is true when the project revision differs from `editorUi.savedRevision` **or**
`assets.unsaved` is set (any asset added, replaced or removed since the last save; `assetsSaved` clears it, as does
`assetsReset` when a project is opened). `selectHasUnsavedWork` adds a sprite that is not saved into the project yet
([§6](#6-pixel-pal)). `MasterLayout` registers a `beforeunload` handler while there is unsaved work, so the browser
asks before the tab is closed or reloaded. `MenuBar` routes **New project**, **Open folder…** and **Import project**
through `confirmReplace`: nothing unsaved means act at once; otherwise it opens `DiscardChangesDialog` (Cancel, Discard changes, and
**Save, then continue** where `supportsDirectoryPicker()`, which continues only if `session.save()` resolves true;
not offered while a sprite is unsaved, because saving the project would not keep it).
The confirmation comes before any picker opens. Downloading a zip is a backup and does not clear dirty. Any new command
that replaces the project must use `confirmReplace`.

**Saving into a folder with project files.** When `session.save`/`saveAs` targets a folder other than the open one
(`target !== fs`) and `list()` finds project files in it (`isProjectDataFile` or `isAssetFile`; other files are ignored), the
session dispatches `editorUi.folderConflictAsked` and waits. `FolderConflictDialog` (mounted in `MasterLayout`) reads
`editorUi.folderConflict` and answers through `session.answerFolderConflict(true|false)`; the pending resolver lives in the
session because a promise cannot be kept in Redux. Cancel, Escape and a newer question all answer false, so the save returns
false and **Save, then continue** does not replace the project. Saving never deletes files in a folder the user chose, so the
dialog says which files would stay behind (they would reload as ghost maps and assets).

### Declaration-emit rule

Do not export slice objects or inferred action creators from a module: Immer's unexported
draft types leak into the generated `.d.ts` and `pnpm build` fails (TS4023). Export typed
creators (`ProjectActionCreators`, `HistoryActionCreators`) and reducers instead.

## 3. Project I/O (`src/project/`)

- **`AssetStore`**: in-memory bytes for non-JSON files; `write` validates the path with
  `AssetPathSchema`; publishes `changed` / `removed` / `reset` events; tracks unsaved writes and
  removals until `markSaved()`.
- **`ProjectFileSystem`**: `{ name, list, readFile, writeFile, deleteFile }`. Implementations:
  `createDirectoryHandleFileSystem` (File System Access API; skips `.git`, `node_modules`,
  dot-folders; `supportsDirectoryPicker()`), and `createMemoryFileSystem` (tests).
- **`persistence.ts`**: `loadProject(fs)` reads `project.json`/`data/*`/`maps/*` through
  `filesToProject` and everything under `img/`, `audio/`, `plugins/` as assets, ignoring other
  files. `saveProject(fs, project, assets, cache)` writes only data files whose text changed and
  assets written since the last save, and deletes files for removed maps/assets.
- **`session.ts`**: `createProjectSession(...)` is what the UI calls: `newProject`, `openFolder`,
  `openFileSystem`, `openArchive`, `save`, `saveAs`, `exportGame`, `downloadProjectArchive`.
  It dispatches `projectLoaded` / `projectOpened` / `projectSaved`, mirrors AssetStore events into
  the `assets` slice, reports through `editorUi.status`, and treats a cancelled picker
  (`AbortError`) as a quiet no-op. All dependencies (picker, download, fetch) are injectable.
- **`textures.ts`**: the editor's texture provider reads the AssetStore and calls
  `invalidate()` (→ `Assets.cache.reset()`) on any asset event.

## 4. UI structure

`MasterLayout` renders: `MenuBar` (File/Edit/View, undo/redo, the Assistant button), a left column
(`AssetBrowser` plus _left_ panels), tabs for _workspace_ panels, and a right dock of _right_
panels. It knows nothing about specific features: panels come from the **panel registry**
(`PanelDefinition { id, title, location: workspace|left|right|bottom, order?, when?, component }`). **`bottom` is declared but not rendered yet**: `MasterLayout` shows only workspace, left and right panels.
`when` restricts a docked panel to one workspace panel.

The menu bar's **?** button opens the user guide (`docs/user-guide`, on GitHub) in a new tab, and the assistant's settings link to
their page; both read `src/links.ts` (`USER_GUIDE_URL`, `USER_GUIDE_PAGES`). The guide must be kept
current: see [AGENTS.md](../AGENTS.md#the-user-guide-keep-it-current).

**Compact layout (phones, small tablets).** `useLayoutMode()` (`components/useLayoutMode.ts`) is
`compact` below MUI's `md` breakpoint (900 px) and `portrait` from `(orientation: portrait)`. Compact
mode keeps the workspace on screen and folds the asset browser and every docked panel into one
**bottom sheet** (`CompactBody` in `MasterLayout.tsx`): a `BottomNavigation` bar picks the section
(Assets, plus each visible left and right panel under its own title), tapping the open section collapses
the sheet, and the first left panel (the tile palette) is open until the user chooses. The sheet sits
below the workspace in portrait and beside it in landscape. Panels are unchanged: they still come from
the registry and do not know which layout shows them. Other compact adaptations: the root uses `dvh`,
the menu bar drops its title and shows the Assistant button as an icon, the map toolbar scrolls sideways
and hides zoom buttons (pinch zooms), `viewport-fit=cover` plus safe-area padding for notches, and the
theme enlarges targets to 44 px under `(pointer: coarse)` and sets inputs to 16 px so iOS does not zoom.
Tests fake a screen with `mockViewport(width, height)` from `test/render.tsx`. Keyboard: Ctrl/Cmd+Z undo,
Ctrl+Shift+Z / Ctrl+Y redo (not while typing in a field), Ctrl+S save.

The first-party panels (`plugins/corePlugins.ts`):

| Plugin id                | Registers                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rpgstudio.map-editor`   | workspace `Map` (toolbar + `MapCanvas`), left `Tools` (maps, layers, tileset palette), right `Properties` (map, events, game start, switches and variables, events JSON) |
| `rpgstudio.preview`      | workspace `Play` (`order: 15`, capabilities `ui` and `files:read`): the game, running in the editor (see "Play tab" below)                                               |
| `rpgstudio.database`     | workspace `Database` (`DatabaseEditor`)                                                                                                                                  |
| `rpgstudio.pixel-editor` | workspace `Sprite Editor` (`createPixelPalPanel(createSpriteEditor({ files }))`, `files` from `ctx.readFiles` and `ctx.writeFiles`)                                      |

Patterns to follow:

- **No `setState` in effects** (the React Compiler lint forbids it). Reset local state by
  giving the component a `key` tied to the value (`CommitField`, `EventsEditor`), or set state
  from an async callback.
- **No refs read during render** and no DOM property assignment (use `setAttribute`; reset file
  inputs by bumping a `key`).
- Components read state with `useAppSelector` and dispatch `projectActions`; they never edit
  projects themselves. Pre-check with `applyProjectAction` when you need to show _why_ an edit
  was refused before dispatching (see `DatabaseEditor`, `PropertiesPanel`).

### Play tab (live preview)

[ADR-027](decisions.md#adr-027-the-live-preview-runs-in-process-from-the-same-player-session-as-an-export). The engine runs
in the editor's own page, through the same `createPlayerSession` an exported game uses ([engine.md §7](engine.md#7-the-player-player)).
`src/preview/`:

| File                   | Role                                                                                                                                                                                                       |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `previewController.ts` | The whole behaviour, with no React and no WebGL (the session is injectable): run state, creating the session, live reload, polling the readout, `restart`, `attach`/`detach`. Tested with a fake session.  |
| `previewControls.ts`   | Pure reducer for _why the game is standing still_: `user`, `away` (focus left) and `hidden` are independent flags, so a returning tab never resumes a game the user paused.                                |
| `previewReload.ts`     | `chooseCheckpoint`: the live game's save, or the last one taken between events when a cutscene cannot be saved, or nothing when "Keep my place" is off.                                                    |
| `previewStart.ts`      | The in-memory "Play from here" override, applied by replacing `meta.start*` on a copy of the project; a start that no longer fits is ignored.                                                              |
| `previewAssets.ts`     | Blob URLs for audio, reused while a file is unchanged and revoked when it changes.                                                                                                                         |
| `previewInfo.ts`       | The plain-JSON readout (`PreviewInfo`) used by the status line, the Debug panel and `GET_PREVIEW_STATE`.                                                                                                   |
| `previewHost.ts`       | Connects the controller to the store and the `files:read` capability: a **version token** that changes with the project or any asset, a texture provider of its own, plugin loading (memoised by content). |
| `previewHub.ts`        | Where the open controller is published, for everything that is not the Play tab (`GET_PREVIEW_STATE`, the Debug panel).                                                                                    |
| `PreviewWorkspace.tsx` | The panel: toolbar, overlay, notices, status line. It only renders controller state and forwards input.                                                                                                    |

Behaviours worth knowing before changing it:

- **Plugins need the user's permission.** `previewHost.loadPlugins` rejects with `UntrustedPluginsError` for code that `pluginTrust`
  does not know, and the controller goes to phase `untrusted`: it ends any running game and waits for `allowPlugins()`. What runs is
  the inspected copy of the files, so they cannot change between the question and the answer.
- **Opening the tab focuses the game, and focus is what runs it.** The stage is the session's `root` _and_ its key target
  (`tabIndex=0`), so keys reach the game only while it has focus and the editor's shortcuts are untouched. Focus moving to the
  toolbar does not pause; moving anywhere else does. The session owns the stage's children, so React renders it with none.
- **The version token, not the revision.** `PreviewHost.version()` bumps on any change of the project object or of the assets
  slice's `paths`/`versions`, so undo, asset writes and opening a project all count, and a `projectSaved` that changes neither does not.
  The controller compares it with the version it last applied; equal means nothing to do.
- **Reloads are debounced (300 ms) and never happen while paused.** A change while standing still sets `pendingChange`; on resume
  the controller reloads _before_ calling `session.resume()`, so the first tick is on the new project. A timer that fires after a
  pause re-checks.
- **Assets reload the whole game.** Any asset change invalidates the preview's texture provider first (inside `watch`, before the
  controller hears about it) and then reloads; `renderer.setGame` rebuilds the tiles.
- **The preview has its own `TextureProvider`**, not the map canvas's, so destroying one PixiJS application cannot take textures
  from the other. `Assets.cache` is process-wide but only ever cleared, never destroyed.
- **Imports.** `previewHub.ts` imports the controller type with a whole-statement `import type` on purpose: the console API and the AI tools
  import the hub, and an inline `{ type }` import would drag PixiJS into Node-only tests.
- **"Play from here" is a map tool** (`MapTool` `'play'`), not a Play-tab feature: `createPaintController.pointerDown` dispatches
  `editorUi.previewStartChosen`, which stores the tile in `previewStart`, selects the Play panel and restores `toolBeforePlay`.
  `previewStart` lives in `editorUi` only (never in the project, never dirty, cleared by `projectOpened`) and is applied by
  `applyStart` to a copy of the project when a game is built. The controller reads it once at attach; the tab is not mounted
  while the Map tab is, so it cannot change underneath a running game. Focus is taken a tick after mount for this reason: the
  press on the map canvas that chose the tile is still being handled, and the browser's own focus handling for it would
  otherwise pause the new game at once.
- **The Debug panel** (`PreviewDebugPanel`, right dock, `when` the Play panel) reads the controller through the hub, so it
  shows `PreviewInfo` and nothing else; it is read-only. It is outside the Play tab's frame, so clicking it pauses the game
  like any click outside the game.
- **`GET_PREVIEW_STATE`** is answered from the hub (`describePreview`), so it works from `window.RPGStudio.query` and the
  assistant's `play_state` tool, and says `{ open: false }` when the tab is closed. It calls `controller.refresh()` first, so `game` is
  the game as it is now rather than as of the last 250 ms poll (the Debug panel and status line still show the polled readout).

### Database editor

Columns come from the Zod schema of each table (`schemaColumns.ts`): `describeField` unwraps
`optional`/`default`/`nullable` and maps `string`/`number`/`boolean`/`enum` to editable
cells; everything else (objects, arrays, records, unions) is a JSON cell
(`formatJson`/`parseJsonCell`, which hands invalid text back so Zod explains it). A row edit is
accepted only if `UpsertRecordPayloadSchema` accepts the record **and** `applyProjectAction`
accepts it; otherwise the cell reverts and the reason is shown. `newRecord` builds a valid
record through the table's own schema.

### Event editor

`components/events/`. The canvas part is the `event` map tool: `createPaintController` selects, places (`canvas/events.ts`) and drags
events, and `SelectedEventBar` offers Edit and Delete over the map and listens for the Delete key. `editorUi.selectedEvent` and
`editorUi.eventEditor` are `{ mapId, eventId }`; read the selection through `selectSelectedEvent`, because the event may be gone.

`EventEditorDialog` edits a **draft** in component state, which may be invalid while it is typed (a blank number is `NaN`). Save parses it with
`MapEventSchema`, tries `updateMeta` (names of switches and variables) and `upsertMapEvent` on a copy, and dispatches both in one history
group. While it is open, `MasterLayout` keeps Ctrl+S and undo/redo from acting on the project behind it.

Forms come from the schemas. `schemaForm.ts` (pure) reads `LeafCommandSchema`, `ConditionSchema`, `EventPageSchema` and
`EventGraphicSchema` into `FormField`s (built on `describeField` from the database editor) and makes blank commands, labels and
summaries; `SchemaFields.tsx` draws them, with pickers for `switchId`, `variableId`, `mapId` and the `name` of a `Play…` command, and a
JSON field for anything it has no control for. `CommandList.tsx` is recursive: `branchesOf` lists the command lists inside a command, and `Choices` is the only command it knows by name (for its options). A label can say what an empty list means, as for a lost battle.

### Map canvas

`MapCanvas` creates a `MapScene` (`canvas/mapScene.ts`, imperative Pixi) and wires it to the store
with plain subscriptions, so pointer moves never trigger React renders. The scene keeps one
`CompositeTilemap` per layer and rebuilds a layer only when its object reference, the tileset
texture or the map width changed (reducers keep untouched layers referentially equal). Overlays:
grid (1 screen pixel wide at any zoom), collision (red cells, amber ledge bars), events (boxes, the selected one yellow),
hover preview. Interaction: left-drag paints; middle/right-drag, Space+drag or the **Pan** tool pans; wheel
zooms about the cursor in steps `[1,2,3,4,6,8]`. **Touch:** `canvas/gestures.ts` (`reduceTouch`, pure) turns
fingers into intents: one finger uses the current tool, but only starts a stroke after moving past a 10 px slop
(a tap paints one cell), so a second finger can arrive without the first having painted; two fingers pan by
their midpoint and zoom a level each time the spread changes by 1.35x (zoom levels are whole numbers); a finger
left after a pinch keeps panning rather than painting. `canvas/geometry.ts` (screen↔tile, zoom-about-point,
pan clamp, Bresenham) and `canvas/tools.ts` (`createPaintController`: pencil, eraser, fill,
collision, events; one history group per stroke; a collision stroke's first cell decides paint vs. clear)
are pure and unit-tested.

## 5. Plugins in the editor

`createEditorPluginHost({ handle, assets, panels, logSink? })` → `{ core, manager }`. The editor
host provides, beyond core's `events`/`schemas`/`log`:

| Capability (manifest) | Context property | What it gives                                                                                                                                                                                                                              |
| --------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `store`               | `ctx.store`      | `getProject`, `select`, `dispatchProjectAction(unknown)` (Zod-validated, dry-run, returns `Result`), `registerSlice` (a plain reducer under the state key `plugin_<id>_<name>` (action types `plugin/<id>/<name>/<reducer>`)), `subscribe` |
| `ui`                  | `ctx.ui`         | `registerPanel`, and `kit`: host `React`, a MUI subset, `useSelector`/`useDispatch`                                                                                                                                                        |
| `files:read`          | `ctx.readFiles`  | `list`, `readText`, `readBytes` over the AssetStore                                                                                                                                                                                        |
| `files:write`         | `ctx.writeFiles` | `write`, `remove`, limited to `img/`, `audio/` and `plugins/<own id>/`                                                                                                                                                                     |

See [plugins.md](plugins.md) for the full contract and an example.

## 6. Pixel Pal

The `pixel-pal` npm package exports a React component, `PixelPal`, and `pixelPal`, which controls it. `src/pixelPal/spriteEditor.ts`
connects them to the project's files (no React), `PixelPalPanel.tsx` is the workspace panel, and `textureInvalidation.ts` refreshes the map.
The package and its styles are loaded with a dynamic `import()` when a sprite is first opened.

While `openAssetPath` is null the panel shows `SpriteChooser.tsx`, the project's sprites. `NewSpriteDialog.tsx` checks its input with
`checkNewSprite` (`newSprite.ts`), writes a transparent PNG through the plugin's `ctx.writeFiles` and opens it like any other file. The
assistant's equivalent is `draw_image`.

Flow: the asset browser (or the chooser) dispatches `assetOpened(path)` (png/piskel) → the panel calls `editor.open`, which passes Pixel Pal the
existing `<base>.piskel` if present (layers/frames intact) or else the PNG's bytes. Saving (toolbar button, or Ctrl+S inside
Pixel Pal) always arrives at the component's `onSave` with `{ piskel, png, width, height, frames }`; `editor.store` writes `<base>.png` and
`<base>.piskel` through `ctx.writeFiles`, the AssetStore emits `changed`, `connectTextureInvalidation` resets the texture cache, and
the map canvas redraws. After a failed open nothing is held, so one sprite cannot be written over another.

**The drawing outlives the panel.** Pixel Pal keeps the drawing and its undo history outside the component, and `spriteEditor`
keeps which sprite it is (`held`), so switching tabs loses nothing. A held sprite is identified by its path and `editorUi.projectNumber`,
because another project may have a file with the same path; what an earlier project left is neither shown nor saved.

**Unsaved drawings.** The panel mirrors "this sprite has changes that are not in the project" to `editorUi.unsavedSprite`. It does not
make the project dirty (saving the project would not include it), but `selectHasUnsavedWork` counts it, which the leave-page prompt, the
update notice and **Discard unsaved changes?** use. Choosing another sprite asks first. A sprite changed by something else (compared by
the identity of its bytes in the AssetStore) is only reloaded if the user agrees.

**Sharing the page.** Pixel Pal's styles are scoped to `.pixel-pal`, and the panel sets its `--pixel-pal-*` properties from the MUI theme. It
takes key presses from a press or focus inside it until one outside, and stops the ones it uses, so `MasterLayout`'s
shortcuts do not see them. It lays itself out by the panel's size, not the window's. There can be only one on a page.

The package is documented in its README. To update it: `pnpm --filter @rpgstudio/editor add -E pixel-pal@<version>`, restart the dev
server, and run the `sprite-editor` and `pwa` end-to-end tests. pnpm holds back packages published in the last day; adding a newer one records
it under `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`.

## 7. Export

`buildExportEntries({ project, assets, engine })` → `{ entries, omitted }` (pure), and
`zipEntries` (fflate async `zip`; already-compressed formats stored). `session.exportGame` fetches
`engine/player.js` via `loadEngineFiles(baseUrl)` and downloads `<slug>.zip`.

Included: `index.html`, `game.json`, `project.json`, `data/*`, `maps/*`, images
(`png jpg jpeg gif webp avif` under `img/`), audio (`ogg mp3 m4a wav` under `audio/`), and for
each plugin listed in `meta.plugins`: `manifest.json` plus its `shared` and `engine` entries
only, and `engine/player.js`. Omitted (and reported): `.piskel`, any other file type, and editor-only files of _enabled_ plugins. Files under `plugins/` are silently dropped by `classifyAssets`, so files of plugins that are not enabled are not reported. Refused (`ExportError` with all problems at once): enabled
plugin missing/invalid/mismatched id/missing entry/missing dependency, a map tileset not in the
project, no engine build. The page title is HTML-escaped. `exportProjectArchive` /
`importProjectArchive` round-trip the **whole** project (sources included) for browsers without
the File System Access API; `unzipEntries` rejects traversal paths and archives over 512 MB.

## 8. AI assistant and console API

`src/ai/` and `components/assistant/` are described in [ai-assistant.md](ai-assistant.md). `main.tsx` creates the assistant once and passes it to the
components as `services.assistant`. On a desktop the panel is a column at the far right, open in every workspace; below 1400 px it takes the
place of the right dock so the map keeps its room. In the compact layout it is a full-screen dialog.

`src/scripting/`: `runQuery` (pure), `applyActions` (validates, dry-runs, dispatches under one history group), and `createRPGStudioApi` +
`installRPGStudioGlobal` (`window.RPGStudio.query/dispatch`, non-enumerable).

## 9. PWA

`vite.app.config.ts`: `base: './'`; `enginePlayer()` serves `/engine/player.js` in dev from
`../engine/dist-player` and emits it into the build (it errors if the engine is not built);
`VitePWA` (generateSW, `registerType: 'prompt'`) precaches ~4.3 MB, `navigateFallback: index.html`. **Updates are never applied silently**: reloading would discard unsaved work. When
the new service worker has downloaded, `createAppUpdater` (`pwa/register.ts`) calls `onUpdateReady`, which sets
`editorUi.updateAvailable`; `UpdateNotice` in `MasterLayout` shows "A new version is ready" with **Reload**
(`services.updater.apply()` → `updateSW(true)`) and **Later**, and warns about unsaved changes (the button
becomes "Reload anyway"). The browser is asked to check for a new version hourly. `register()` and `apply()`
are no-ops outside production. `services.tsx` imports the `AppUpdater` type with `import type`, so the module
with the `virtual:pwa-register` import is not pulled into tests. Icons are generated by
`scripts/generate-icons.ts`; `test/pwa.test.ts` checks they exist at the declared sizes.

## 10. Testing the editor

See [testing.md](testing.md). In short: pure logic (`projectOps`, packager, queries, geometry,
columns) is tested directly; the store is tested through real dispatches; components run in jsdom with
RTL against a real store and a real session built from fakes (`test/render.tsx`); WebGL-dependent
code is not unit-tested (its pure parts are); the assistant runs against a scripted model
(`test/fakeModel.ts`). The built editor is
exercised in a real browser by the Playwright suite in `packages/e2e`.
