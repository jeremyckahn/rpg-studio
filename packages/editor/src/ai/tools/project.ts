import {
  DATABASE_TABLES,
  DirectionSchema,
  IdSchema,
  MAX_NOTES_LENGTH,
  NameSchema,
  flattenCommands,
} from '@rpgstudio/core'
import { type Tool, ToolError, defineTool } from '@rpgstudio/harness'
import { z } from 'zod'

import { PANEL_IDS } from '../../plugins/panelIds.ts'
import { selectIsDirty } from '../../store/index.ts'
import { editorUiSlice } from '../../store/slices/editorUi.ts'
import { checkProject } from '../projectCheck.ts'
import { type ToolHost, defined, toText } from '../toolHost.ts'

const NamesSchema = z.record(z.string().regex(/^[1-9]\d*$/), z.string().max(64))

const overview = (host: ToolHost): string => {
  const { meta, maps, database } = host.project()
  const state = host.handle.store.getState()
  const { format: _format, formatVersion: _version, notes, ...settings } = meta
  const assets = host.assets.list()
  return [
    `Project: ${toText(settings)}`,
    `Unsaved changes: ${selectIsDirty(state) ? 'yes' : 'no'}. Folder: ${state.editorUi.folderName ?? 'none, never saved'}`,
    'Maps:',
    ...maps.map((map) => {
      const exits = map.events.flatMap((event) =>
        event.pages.flatMap((page) =>
          flattenCommands(page.commands).flatMap((command) =>
            command.command === 'TransferPlayer' ? [command.mapId] : [],
          ),
        ),
      )
      const layers = map.layers.map((layer, index) => `${index} ${layer.name}`).join(', ')
      return [
        `- ${map.id} "${map.name}" ${map.width}x${map.height}, ${map.tileset} at ${map.tileSize}px, layers: ${layers}`,
        `${map.events.length} events`,
        ...(map.bgm ? [`bgm ${map.bgm.name}`] : []),
        ...(map.bgs ? [`bgs ${map.bgs.name}`] : []),
        ...(exits.length > 0 ? [`leads to map ${[...new Set(exits)].join(', ')}`] : []),
      ].join('; ')
    }),
    'Database:',
    ...DATABASE_TABLES.map(
      (table) =>
        `- ${table}: ${database[table].map((row) => `${row.id} ${row.name}`).join(', ') || 'none'}`,
    ),
    `Assets (${assets.length}): ${assets.slice(0, 60).join(', ')}${assets.length > 60 ? ', … (use list_assets)' : ''}`,
    notes ? `Design notes:\n${notes}` : 'Design notes: none yet',
  ].join('\n')
}

const StepSchema = z.strictObject({
  title: z.string().min(1).max(120),
  status: z.enum(['pending', 'active', 'done']),
})

export const projectTools = (host: ToolHost): readonly Tool[] => {
  const { session, handle } = host
  const { store } = handle
  return [
    defineTool({
      name: 'get_project_overview',
      description:
        'The whole project at a glance: settings, maps and how they connect, database records, assets, and the design notes. Start here.',
      kind: 'read',
      parameters: z.strictObject({}),
      execute: () => overview(host),
    }),
    defineTool({
      name: 'update_project',
      description:
        'Changes project settings; send only what changes. Names for switches and variables are added to the ones there are (an empty name removes one). `notes` replaces the design notes: keep the story, the plan, the art style, and what each switch, variable and custom tile means there, because it is what you will remember in later conversations.',
      kind: 'edit',
      parameters: z.strictObject({
        name: NameSchema.optional(),
        startMapId: IdSchema.optional(),
        startX: z.int().min(0).optional(),
        startY: z.int().min(0).optional(),
        startDirection: DirectionSchema.optional(),
        startParty: z
          .array(IdSchema)
          .optional()
          .describe('Actor ids; the first one is the hero on screen'),
        startGold: z.int().min(0).optional(),
        switchNames: NamesSchema.optional().describe('For example {"1":"Met the king"}'),
        variableNames: NamesSchema.optional(),
        notes: z.string().max(MAX_NOTES_LENGTH).optional().describe('Markdown'),
      }),
      summarize: (input) => `Changes ${Object.keys(input).join(', ')}`,
      execute: (input) => {
        const { meta } = host.project()
        const merge = (
          old: Readonly<Record<string, string>>,
          added: Readonly<Record<string, string>> | undefined,
        ) =>
          added &&
          Object.fromEntries(Object.entries({ ...old, ...added }).filter(([, name]) => name !== ''))
        const changes = defined({
          ...input,
          switchNames: merge(meta.switchNames, input.switchNames),
          variableNames: merge(meta.variableNames, input.variableNames),
        })
        if (Object.keys(changes).length === 0) throw new ToolError('Say what to change')
        host.apply([{ type: 'project/updateMeta', payload: { changes } }])
        return `Changed ${Object.keys(changes).join(', ')}`
      },
    }),
    defineTool({
      name: 'new_project',
      description:
        'Throws the open project away and starts an empty one: a 20x15 grass map, a hero, and the built-in tileset. Unsaved work is lost and cannot be undone. Not needed to begin a game in a project that is still new.',
      kind: 'risky',
      parameters: z.strictObject({ name: NameSchema }),
      summarize: ({ name }) => `Replaces the open project with a new one, "${name}"`,
      execute: ({ name }) => {
        session.newProject(name)
        return `Started "${name}". ${overview(host)}`
      },
    }),
    defineTool({
      name: 'save_project',
      description:
        'Saves to the folder the project was opened from or last saved to. A project without a folder can only be saved by the user, because the browser must ask them for one.',
      kind: 'risky',
      parameters: z.strictObject({}),
      summarize: () => {
        const { folderName } = store.getState().editorUi
        return folderName ? `Saves to the folder "${folderName}"` : 'Saves the project'
      },
      execute: async () => {
        if (store.getState().editorUi.folderName === null) {
          throw new ToolError(
            'This project has no folder yet. Ask the user to choose File ▸ Save, or File ▸ Download project (.zip) if their browser cannot open folders.',
          )
        }
        if (await session.save()) return 'Saved'
        throw new ToolError(store.getState().editorUi.status?.text ?? 'The project was not saved')
      },
    }),
    defineTool({
      name: 'export_game',
      description:
        'Builds the finished game and downloads it as a .zip that runs on itch.io or any web host.',
      kind: 'risky',
      parameters: z.strictObject({}),
      summarize: () => 'Downloads the finished game as a .zip',
      execute: async () => {
        if (await session.exportGame()) return 'The game was exported and is downloading'
        throw new ToolError(store.getState().editorUi.status?.text ?? 'The export failed')
      },
    }),
    defineTool({
      name: 'check_project',
      description:
        'Looks for mistakes: missing images and sounds, transfers onto solid cells, places the player cannot reach, cutscenes that never end, switches nothing sets. Run it before you say a piece of work is finished.',
      kind: 'read',
      parameters: z.strictObject({}),
      execute: () => {
        const findings = checkProject(host.project(), host.assets)
        return findings.length === 0
          ? 'No problems found'
          : findings.map(({ severity, text }) => `${severity.toUpperCase()}: ${text}`).join('\n')
      },
    }),
    defineTool({
      name: 'open_in_editor',
      description:
        'Shows the user something in the editor: a map, a database table, an image in the sprite editor, or the running game (from the start, or from a cell).',
      kind: 'read',
      parameters: z.strictObject({
        show: z.enum(['map', 'database', 'image', 'play']),
        mapId: IdSchema.optional().describe('For map (required) and play'),
        x: z.int().min(0).optional().describe('For play: the cell to start on'),
        y: z.int().min(0).optional(),
        table: z.enum(DATABASE_TABLES).optional().describe('For database'),
        path: z.string().optional().describe('For image: a .png asset'),
      }),
      summarize: ({ show }) => `Opens the ${show === 'play' ? 'Play tab' : show}`,
      execute: ({ show, mapId, x = 0, y = 0, table, path }) => {
        const { actions } = editorUiSlice
        if (mapId !== undefined) host.map(mapId)
        switch (show) {
          case 'map':
            if (mapId === undefined) throw new ToolError('Say which map')
            store.dispatch(actions.mapSelected(mapId))
            store.dispatch(actions.workspacePanelSelected(PANEL_IDS.map))
            break
          case 'database':
            if (table) store.dispatch(actions.databaseTableSelected(table))
            store.dispatch(actions.workspacePanelSelected(PANEL_IDS.database))
            break
          case 'image':
            if (path === undefined || !host.assets.has(path)) {
              throw new ToolError(`${path ?? 'An image'} is not in the project`)
            }
            store.dispatch(actions.assetOpened(path))
            break
          case 'play':
            if (mapId === undefined) {
              store.dispatch(actions.previewStartSet(null))
              store.dispatch(actions.workspacePanelSelected(PANEL_IDS.preview))
            } else {
              store.dispatch(actions.previewStartChosen({ mapId, x, y }))
            }
        }
        return 'Opened'
      },
    }),
    defineTool({
      name: 'update_plan',
      description:
        'Shows the user a checklist of the work. Send the whole list each time. Use it for anything that takes several steps, and keep exactly one step active until the end.',
      kind: 'read',
      parameters: z.strictObject({ steps: z.array(StepSchema).max(30) }),
      execute: ({ steps }) => {
        host.setPlan(steps)
        return 'Shown'
      },
    }),
  ]
}
