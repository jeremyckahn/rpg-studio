# AI assistant

RPG Studio is the **harness**: the user brings a model (an endpoint, a key, a name) and the editor gives it instructions, tools and
a loop. Everything runs in the browser; there is no server of ours. For using it see the
[user guide](user-guide/ai-assistant.md); for why it is built this way see
[ADR-028](decisions.md#adr-028-the-editor-is-the-ai-harness).

## 1. The parts

```mermaid
graph LR
  Panel["AssistantPanel<br/>(React)"] --> A["createAssistant<br/>editor/src/ai/assistant.ts"]
  A --> Loop["createAgent<br/>@rpgstudio/harness"]
  Loop --> P["Provider<br/>anthropic · openai"]
  P -->|HTTPS, streamed| M["the user's endpoint"]
  Loop --> T["Tools<br/>editor/src/ai/tools"]
  T -->|project actions| Store
  T -->|write| Assets["AssetStore"]
  T -->|headless| Engine["runPlaytest"]
```

| Part                                       | Knows about                              | Does not know about        |
| ------------------------------------------ | ---------------------------------------- | -------------------------- |
| `packages/harness`                         | models, messages, tool calls, the loop   | RPG Studio, the DOM, React |
| `packages/editor/src/ai/tools`             | the project, assets, the engine          | models, the chat           |
| `packages/editor/src/ai/assistant.ts`      | the conversation, approvals, checkpoints | React                      |
| `packages/editor/src/components/assistant` | how it looks                             | everything but `Assistant` |

## 2. The harness (`packages/harness`)

- **Messages** (`messages.ts`) are provider-neutral. An assistant message also keeps its provider's `native` form (Claude's
  thinking blocks, for one), which is sent back unchanged to the same provider and model and left out for any other.
- **Providers** (`providers/`) turn a conversation into a request and a stream into events. `anthropic` uses the official SDK,
  loaded on first use. `openai` speaks the chat-completions format that OpenAI, OpenRouter, Ollama, LM Studio, vLLM and others
  share, and tolerates their differences: plain JSON instead of a stream, tool calls without ids or indexes, rejected optional
  parameters (dropped and retried).
- **`ProviderError`** has a `kind` that decides what happens: retry (rate limit, overload, network), compact (too long), or tell the user.
- **Tools** (`tool.ts`): `defineTool({ name, description, kind, parameters, summarize, execute })`. The Zod schema makes the JSON
  Schema sent to the model **and** validates what comes back. Invalid input never reaches `execute`; the model gets the issues with
  their paths. Throw `ToolError` for an expected refusal.
- **`createAgent`** (`agent.ts`) loops: compact if needed, ask, run the tool calls in order, repeat until the model stops calling.
  Every call gets a result even when stopped or refused, so the conversation is always valid to resume. It has a step limit.
- **Compaction** (`compaction.ts`) has the model write notes and replaces the whole conversation with them, plus the user's latest request word for word. Long tool output is shortened
  in the transcript the notes are written from. The wording is general here; the editor passes its own (`COMPACTION_PROMPTS` in `systemPrompt.ts`).

The history is only ever appended to between compactions, and the system prompt and tool list never change within a chat: that keeps
provider prompt caches valid, which is most of the cost of a long run. Put anything that changes (the selected map, unsaved work) in
`editorContext`, which is attached to the user's message.

## 3. Tools (`packages/editor/src/ai/tools`)

| File          | Tools                                                                                                                                                    |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project.ts`  | `get_project_overview`, `update_project`, `new_project`, `save_project`, `export_game`, `check_project`, `open_in_editor`, `update_plan`                 |
| `database.ts` | `read_records`, `save_records`, `delete_records`                                                                                                         |
| `maps.ts`     | `read_map`, `read_events`, `view_map`, `find_path`, `create_map`, `update_map`, `delete_map`, `edit_layers`, `paint_map`, `save_events`, `delete_events` |
| `art.ts`      | `list_assets`, `draw_image`, `view_image`, `copy_asset`, `delete_asset`, `save_attachment`                                                               |
| `sound.ts`    | `compose_music`, `create_sound`                                                                                                                          |
| `play.ts`     | `playtest`, `play_state`                                                                                                                                 |
| `plugins.ts`  | `read_plugin`, `write_plugin`, `remove_plugin`                                                                                                           |

Plus `read_guide` (`guides.ts`): longer instructions the model fetches when a job needs them, so that every request does not carry them.

**`kind` decides who is asked:** `read` never; `edit` if the user chose to approve every change; `risky` (cannot be undone, or leaves the
editor) unless they chose never; `guarded` (runs code) always.

**Rules for a tool.**

1. Change project data only with `host.apply(actions)`: a dry run of the whole batch, then dispatches in the turn's history group. Assets
   go through the `AssetStore`.
2. All or nothing. A refused call has changed nothing, and says so.
3. Errors are read by a model: name the field, the limit and the way out ("Layer 5 does not exist. Layers: 0 Ground, 1 Objects").
4. Return text a model can use: compact, and with what it is likely to need next (the new map's id, a warning that the start is now solid).
5. Do not offer pictures to a model that cannot see (`host.seesImages()`); offer a text alternative.
6. Keep schemas plain: no recursion, tuples or top-level unions. Many servers reject them. `aiTools.test.ts` checks, and also limits the total size.

**Adding one:** write it with `defineTool` in the file for its area, include it in `createEditorTools`, add it to the table above, test
it in `packages/editor/test/aiTools.test.ts` (what it does, what it refuses), and mention it in a guide if the model must know when to use it.

## 4. The conversation (`assistant.ts`)

`createAssistant` is a plain object with `getState` / `subscribe`; React reads it with `useSyncExternalStore`. It lives outside the
panel, so work goes on when the panel closes, and outside Redux, because a chat is not project state and is not serialisable.

- **One user message is one history group**, `assistant-<turn>`, so it is one undo step.
- **Checkpoints** (`checkpoints.ts`): each message remembers the project and the asset bytes (by reference, so it is cheap). Revert
  dispatches `projectReverted`, itself undoable, and restores the files.
- Opening another project stops the run, drops the checkpoints and is reported to the model with the next message, as are edits by the user.
- **Plugins** are tried in a headless game before they are stored. `write_plugin` is refused if they fail to load, initialise or tick.

## 5. Settings and the key

`aiSettings.ts` keeps the settings in `localStorage` and the key apart from them: in `sessionStorage`, or in `localStorage` if the user asks to be
remembered. They never enter the Redux store or the project. `meta.notes` (the design notes) is in the project, and is stripped from exports.

## 6. Security

- Requests go from the page to the endpoint the user entered, and nowhere else. The key is sent only in a header. The dialog warns before
  sending one over plain http to another computer, and clears it when the provider changes.
- **Text from the model is data.** `components/assistant/markdown.ts` parses it into nodes; no HTML is ever made from it, and links must be http(s).
- **Text from the project is data too.** A shared project could contain instructions for the model. The tools cannot reach the network or files
  outside the project, and code needs the user's approval every time, which bounds what such text could achieve.
- **Plugins share the page** in the Play tab and could read a stored key; the capability sandbox is not a security boundary. So the Play tab
  runs only code the user has agreed to ([ADR-030](decisions.md#adr-030-plugin-code-runs-in-the-editor-only-after-the-user-agrees)). Approving
  `write_plugin` counts as agreeing to that code, and no tool can agree on the user's behalf.

## 7. Testing

No test talks to a real model. `packages/harness/test` feeds recorded wire formats to the providers; `packages/editor/test/fakeModel.ts`
scripts one for the assistant and the panel; `packages/e2e/support/fakeModel.ts` does the same over HTTP for `ai-assistant.e2e.ts`. How well
real models use the tools has to be tried by hand: connect one, ask for a small game, and read the tool lines for refusals. Repeated refusals of the
same kind mean a description needs work.

## 8. The console API

`packages/editor/src/scripting` installs `window.RPGStudio` with `query(query)` and `dispatch(action)`. It needs no model, and is what the end-to-end
tests read the project with. Both validate their input; `dispatch` accepts one [project action](editor.md#project-actions) or an array, applied all or nothing.

| Query                 | Fields                | Answer                                                                                                                                                 |
| --------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET_PROJECT_SUMMARY` |                       | Name, revision, start, maps, record counts                                                                                                             |
| `GET_MAP_DATA`        | `id`                  | The whole map                                                                                                                                          |
| `GET_TABLE`           | `table`               | Every record of `actors`, `classes`, `items`, `skills` or `enemies`                                                                                    |
| `GET_RECORD`          | `table`, `id`         | One record                                                                                                                                             |
| `GET_SCHEMA`          | `name`                | JSON Schema for one of: `project`, `map`, `actor`, `class`, `item`, `skill`, `enemy`, `mapEvent`, `eventPage`, `eventCommand`, `action`, `pixelMatrix` |
| `FIND_PATH`           | `mapId`, `from`, `to` | The walkable path, both ends included, or `null`                                                                                                       |
| `LIST_ASSETS`         |                       | Path and size of each file                                                                                                                             |
| `GET_PREVIEW_STATE`   |                       | What the Play tab is doing, or `{ open: false }`                                                                                                       |

To add a query: extend `QuerySchema` in `packages/core/src/schemas/query.ts`, answer it in `packages/editor/src/scripting/queries.ts`, test both, and add a row here
(the docs test checks).
