# AGENTS.md: `@rpgstudio/editor`

The authoring app (React 19, MUI, Redux Toolkit, PixiJS, PWA). Read the
[root AGENTS.md](../../AGENTS.md) first, then [docs/editor.md](../../docs/editor.md) (the full description).

## Hard rules for this package

- **Every project edit goes through a project action → `applyProjectAction`** (`src/store/projectOps.ts`). Components,
  plugins, the console API and the AI tools must not write project data any other way. To change what an edit
  does, change `projectOps`, never a component.
- **Operations are pure.** `applyProjectAction` never mutates its input, returns a new project sharing untouched parts,
  or `fail(message)`. A refused action returns the _same state object_ from the reducer.
- **Reducers return new state**; no Immer draft mutation.
- **Bytes stay out of Redux** (`AssetStore`). Redux mirrors only paths and versions.
- **All file writes by plugins/agents go through the `AssetStore`**, so the texture cache is invalidated.
- **No `setState` inside effects, no ref reads during render, no DOM property assignment** (React Compiler and
  immutability lint). Reset local state with a `key`; use `setAttribute`.
- **Do not export inferred Redux slice types** (Immer draft types break declaration emit). Export explicitly typed
  creators/reducers.
- `src/index.ts` (the library entry) must stay React-free.
- Mutation is allowed in `canvas/mapScene.ts` (PixiJS scene graph) and `store/floodFill.ts` (local scratch buffer); nowhere else.

## Map

```
src/main.tsx                  boot and wiring (store, assets, session, plugin host, assistant, render, PWA)
src/App.tsx                   providers + theme
src/store/                    index.ts (createEditorStore, injectReducer), projectOps.ts (the pure ops),
                              history.ts (undo/redo middleware), selectors.ts, floodFill.ts,
                              slices/{project,history,editorUi,assets}.ts
src/project/                  assetStore, fileSystem, persistence, session, textures
src/plugins/                  editorHost (capabilities), panelRegistry, corePlugins (first-party plugins),
                              pluginTrust (which plugin code the user agreed to run)
src/components/               MasterLayout, MenuBar, AssetBrowser, MapEditorWorkspace, MapToolPanel, PropertiesPanel,
                              MapCanvas, services.tsx (context + typed hooks), useLayoutMode, useAssetUrl,
                              database/{DatabaseEditor, schemaColumns, records},
                              events/{EventEditorDialog, CommandList, SchemaFields, schemaForm, EventsSection, …},
                              assistant/{AssistantPanel, AiSettingsDialog, ChatItems, Composer, markdown}
src/canvas/                   mapScene (Pixi), geometry (pure), tools (paint controller), events (pure), gestures (touch reducer)
src/pixelPal/                 spriteEditor (Pixel Pal ↔ project files; no React), PixelPalPanel, SpriteChooser, newSprite + NewSpriteDialog, textureInvalidation
src/export/                   packager (pure; findGameProblems is shared with the preview), zip, archive, engineFiles (+ download helper)
src/preview/                  the Play tab: previewController (run state, live reload), previewControls / previewReload /
                              previewStart / previewAssets / previewInfo (pure), previewHost (editor wiring), previewHub,
                              PreviewWorkspace.tsx
src/ai/                       assistant (the conversation), toolHost, tools/, systemPrompt, guides, aiSettings, checkpoints,
                              projectCheck, images: see docs/ai-assistant.md
src/scripting/                queries, applyActions, global (window.RPGStudio)
src/pwa/register.ts           service worker registration and update flow (production only)
src/links.ts                  USER_GUIDE_URL and the user-guide pages the app links to (docs/user-guide: see root AGENTS.md)
scripts/                      generate-icons.ts, enginePlayerPlugin.ts, pixelPalNotices.ts
public/                       icons/ (generated)
vite.config.ts                library build;  vite.app.config.ts  the PWA app build (dev/build:app/preview)
test/                         see docs/testing.md; render.tsx (RTL harness), fakeModel.ts (a scripted AI model)
```

## Invariants worth knowing

- `RootState` keys: `project`, `history`, `editorUi`, `assets`, plus lazily injected `plugin_<id>_<name>`.
- Undoable actions are exactly the types in `ProjectActionSchema`; `meta.historyGroup` coalesces consecutive actions.
- `selectIsDirty` compares `project.revision` with `editorUi.savedRevision`; snapshots carry their revision.
- `session.save` writes only changed files; `exportGame` refuses broken games (`ExportError`).
- `MapScene` rebuilds a layer only when its object reference, the tileset texture or the map width changed.
- `pixel-pal` is loaded with a dynamic `import()` when a sprite is first opened. Elsewhere use only `import type … from 'pixel-pal'`:
  `import { type … }` keeps a side-effect import and pulls it into the main bundle (an e2e test checks).
- Pixel Pal's drawing outlives the panel, so a held sprite is matched by path **and** `editorUi.projectNumber`: paths repeat between projects.
- `selectIsDirty` is about the project; `selectHasUnsavedWork` adds a sprite not yet saved into it. Guard anything that discards work with the second.
- `applyActions` and the AI tool host validate with `ProjectActionSchema`, dry-run on a copy and apply batches atomically. Everything
  the assistant does for one message shares one history group.
- The API key lives in browser storage only: never in Redux, the project, a log or an error message.
- Text from a model is rendered as React nodes, never as HTML.
- Two layouts: desktop docks and a compact bottom sheet (`useLayoutMode`). New UI must work in both; test the compact one with `mockViewport`. Touch input on the map goes through the pure `canvas/gestures.ts`.
- Service worker updates are prompted, never automatic (reload loses unsaved work); see `UpdateNotice`.
- Core plugins are registered in `corePlugins.ts`; **project plugins (`plugins/<id>/`) are not auto-loaded into the editor yet**
  ([plugins.md](../../docs/plugins.md#status-what-works-and-what-is-not-wired-up-yet)).

## Testing

`pnpm --filter @rpgstudio/editor test`. Pure logic directly; store through real dispatches; components with
`renderInApp` (`test/render.tsx`) in jsdom. No WebGL in tests: stub panels that mount
`MapCanvas`. See [docs/testing.md](../../docs/testing.md) for the lint-friendly test idioms and the manual browser checklist.

## Extending

[project action](../../docs/extending.md#add-a-project-action) ·
[map tool](../../docs/extending.md#add-a-map-editing-tool) ·
[panel/plugin](../../docs/extending.md#add-an-editor-panel-or-first-party-plugin) ·
[database table](../../docs/extending.md#add-a-database-table) ·
[export asset kind](../../docs/extending.md#add-an-asset-kind-to-export) ·
[assistant tool](../../docs/extending.md#add-an-assistant-tool)

## Pitfalls

- `pnpm dev` needs the engine player built (the root script does it; `pnpm --filter @rpgstudio/editor dev` alone will 404
  `/engine/player.js` on export until you build the engine).
- After updating the `pixel-pal` package, restart the Vite dev server.
- `findBy*` in component tests may return a stale element; wait for the new value.
- DataGrid rendering is layout-dependent; its behaviour is covered by testing the pure functions behind it.
- The default new project starts with a status message ("Created …"); `session.newProject()` is called in `main.tsx` before render.
