import {
  type Condition,
  type EventCommand,
  type EventCommandName,
  type MapEvent,
  type Point,
  type Project,
  type Tilemap,
  DIRECTIONS,
  canStep,
  cellIndex,
  flattenCommands,
  inBounds,
  isSolidCell,
  stepTile,
} from '@rpgstudio/core'

import { type AssetReader, findGameProblems } from '../export/packager.ts'
import { readImageSize } from './images.ts'

export interface ProjectFinding {
  /** An `error` breaks the game for the player; a `warning` is probably a mistake. */
  readonly severity: 'error' | 'warning'
  readonly text: string
}

const AUDIO_EXTENSIONS = ['ogg', 'm4a', 'mp3', 'wav'] as const
export type AudioTierName = 'bgm' | 'bgs' | 'me' | 'se'

/** The files a cue may be played from, in the order the engine looks for them. */
export const audioPaths = (tier: AudioTierName, name: string): readonly string[] =>
  AUDIO_EXTENSIONS.map((extension) => `audio/${tier}/${name}.${extension}`)

const error = (text: string): ProjectFinding => ({ severity: 'error', text })
const warning = (text: string): ProjectFinding => ({ severity: 'warning', text })

const placeOf = (map: Tilemap, event?: MapEvent): string =>
  `map ${map.id} "${map.name}"${event ? `, event ${event.id}${event.name ? ` "${event.name}"` : ''}` : ''}`

const commandsOf = (event: MapEvent): readonly EventCommand[] =>
  event.pages.flatMap((page) => flattenCommands(page.commands))

interface Placed {
  readonly map: Tilemap
  readonly event: MapEvent
}
const allEvents = (project: Project): readonly Placed[] =>
  project.maps.flatMap((map) => map.events.map((event) => ({ map, event })))

const TIERS: Readonly<Record<string, AudioTierName>> = {
  PlayBGM: 'bgm',
  PlayBGS: 'bgs',
  PlayME: 'me',
  PlaySE: 'se',
}

const audioFindings = (project: Project, has: (path: string) => boolean): ProjectFinding[] => {
  const missing = (tier: AudioTierName, name: string, where: string): ProjectFinding[] =>
    audioPaths(tier, name).some(has)
      ? []
      : [
          warning(
            `${where}: ${tier.toUpperCase()} "${name}" has no file (looked for audio/${tier}/${name}.ogg, .m4a, .mp3, .wav)`,
          ),
        ]
  return [
    ...project.maps.flatMap((map) => [
      ...(map.bgm ? missing('bgm', map.bgm.name, placeOf(map)) : []),
      ...(map.bgs ? missing('bgs', map.bgs.name, placeOf(map)) : []),
    ]),
    ...allEvents(project).flatMap(({ map, event }) =>
      commandsOf(event).flatMap((command) => {
        const tier = TIERS[command.command]
        return tier && 'name' in command ? missing(tier, command.name, placeOf(map, event)) : []
      }),
    ),
  ]
}

const sheetFindings = (project: Project, assets: AssetReader): ProjectFinding[] => {
  const check = (
    sheet: string,
    where: string,
    frame?: { readonly width: number; readonly height: number; readonly index: number },
  ): ProjectFinding[] => {
    const bytes = assets.readBytes(sheet)
    if (!bytes) return [error(`${where}: the image ${sheet} is not in the project`)]
    const size = readImageSize(bytes)
    if (!size || !frame) return []
    const frames = Math.floor(size.width / frame.width) * Math.floor(size.height / frame.height)
    return frames > frame.index
      ? []
      : [
          error(
            `${where}: ${sheet} is ${size.width}x${size.height}, which has no frame ${frame.index} of ${frame.width}x${frame.height}`,
          ),
        ]
  }
  const { actors, enemies, items } = project.database
  return [
    ...[
      ...actors.map((row) => ({ row, table: 'actor' })),
      ...enemies.map((row) => ({ row, table: 'enemy' })),
    ].flatMap(({ row, table }) =>
      row.sprite
        ? check(row.sprite.sheet, `${table} ${row.id} "${row.name}"`, {
            width: row.sprite.frameWidth,
            height: row.sprite.frameHeight,
            index: 0,
          })
        : [],
    ),
    ...actors.flatMap((actor) =>
      actor.face ? check(actor.face, `actor ${actor.id} "${actor.name}"`) : [],
    ),
    ...items.flatMap((item) =>
      item.icon ? check(item.icon, `item ${item.id} "${item.name}"`) : [],
    ),
    ...allEvents(project).flatMap(({ map, event }) =>
      event.pages.flatMap((page) =>
        page.graphic
          ? check(page.graphic.sheet, placeOf(map, event), {
              width: page.graphic.frameWidth,
              height: page.graphic.frameHeight,
              index: page.graphic.frame,
            })
          : [],
      ),
    ),
  ]
}

const tileFindings = (project: Project, assets: AssetReader): ProjectFinding[] =>
  project.maps.flatMap((map) => {
    const bytes = assets.readBytes(map.tileset)
    const size = bytes && readImageSize(bytes)
    if (!size) return []
    const tiles = Math.floor(size.width / map.tileSize) * Math.floor(size.height / map.tileSize)
    return map.layers.flatMap((layer) => {
      const highest = layer.data.reduce((most, tile) => Math.max(most, tile), 0)
      return highest > tiles
        ? [
            error(
              `${placeOf(map)}: layer "${layer.name}" uses tile ${highest}, but ${map.tileset} has only ${tiles} tiles of ${map.tileSize}px`,
            ),
          ]
        : []
    })
  })

interface Arrival extends Point {
  readonly mapId: number
  readonly from: string
}

/** Every cell the player can be put on: the start, and wherever a transfer leads. */
const arrivals = (project: Project): readonly Arrival[] => [
  {
    mapId: project.meta.startMapId,
    x: project.meta.startX,
    y: project.meta.startY,
    from: 'The game start',
  },
  ...allEvents(project).flatMap(({ map, event }) =>
    commandsOf(event).flatMap((command) =>
      command.command === 'TransferPlayer'
        ? [
            {
              mapId: command.mapId,
              x: command.x,
              y: command.y,
              from: `The transfer in ${placeOf(map, event)}`,
            },
          ]
        : [],
    ),
  ),
]

/** Cells that can be walked to from `entries`, taking events as passable: they may move aside. */
const reachable = (map: Tilemap, entries: readonly Point[]): ReadonlySet<number> => {
  let seen = new Set(entries.map((entry) => cellIndex(map, entry)))
  let edge: readonly Point[] = entries
  while (edge.length > 0) {
    const next = edge.flatMap((cell) =>
      DIRECTIONS.filter((direction) => canStep(map, cell, direction)).map((direction) =>
        stepTile(cell, direction),
      ),
    )
    const fresh = [
      ...new Map(next.map((cell) => [cellIndex(map, cell), cell] as const)).entries(),
    ].filter(([index]) => !seen.has(index))
    seen = new Set([...seen, ...fresh.map(([index]) => index)])
    edge = fresh.map(([, cell]) => cell)
  }
  return seen
}

const movementFindings = (project: Project): ProjectFinding[] => {
  const all = arrivals(project)
  return project.maps.flatMap((map) => {
    const here = all.filter((arrival) => arrival.mapId === map.id && inBounds(map, arrival))
    if (here.length === 0) {
      return [warning(`${placeOf(map)} cannot be reached: nothing transfers the player to it`)]
    }
    const stuck = here
      .filter((arrival) => isSolidCell(map, arrival))
      .map((arrival) =>
        error(
          `${arrival.from} puts the player on the solid cell (${arrival.x}, ${arrival.y}) of ${placeOf(map)}`,
        ),
      )
    const walkable = reachable(map, here)
    const cutOff = map.events
      .filter((event) =>
        event.pages.some((page) => page.trigger === 'action' || page.trigger === 'touch'),
      )
      .filter(
        (event) =>
          ![event, ...DIRECTIONS.map((direction) => stepTile(event, direction))].some(
            (cell) => inBounds(map, cell) && walkable.has(cellIndex(map, cell)),
          ),
      )
      .map((event) =>
        warning(`${placeOf(map, event)}: the player cannot get to (${event.x}, ${event.y})`),
      )
    return [...stuck, ...cutOff]
  })
}

/** What can put a page out of effect: changes to anything a condition checks, or leaving the map. */
const ENDS_AUTORUN: ReadonlySet<EventCommandName> = new Set<EventCommandName>([
  'SetSwitch',
  'SetVariable',
  'ChangeItems',
  'ChangeGold',
  'TransferPlayer',
])

/** Commands that wait for the player, who never gets to answer one in the background. */
const NEEDS_ANSWER: ReadonlySet<EventCommandName> = new Set<EventCommandName>([
  'ShowText',
  'Choices',
  'StartBattle',
])

const parallelFindings = (project: Project): ProjectFinding[] =>
  allEvents(project).flatMap(({ map, event }) =>
    event.pages.flatMap((page, index) => {
      if (page.trigger !== 'parallel') return []
      const stuck = flattenCommands(page.commands).find(({ command }) => NEEDS_ANSWER.has(command))
      return stuck
        ? [
            error(
              `${placeOf(map, event)}, page ${index + 1}: ${stuck.command} in a parallel page waits for ever, because the player cannot answer it; use autorun, action or touch`,
            ),
          ]
        : []
    }),
  )

const autorunFindings = (project: Project): ProjectFinding[] =>
  allEvents(project).flatMap(({ map, event }) =>
    event.pages.flatMap((page, index) => {
      if (page.trigger !== 'autorun') return []
      const ends = flattenCommands(page.commands).some((command) =>
        ENDS_AUTORUN.has(command.command),
      )
      return ends
        ? []
        : [
            error(
              `${placeOf(map, event)}, page ${index + 1}: this autorun never sets a switch or variable, nor changes items or gold, so it repeats for ever and the player can never move`,
            ),
          ]
    }),
  )

const allCommands = (project: Project): readonly EventCommand[] =>
  allEvents(project).flatMap(({ event }) => commandsOf(event))

const allConditions = (project: Project): readonly Condition[] => [
  ...allEvents(project).flatMap(({ event }) => event.pages.flatMap((page) => page.conditions)),
  ...allCommands(project).flatMap((command) =>
    command.command === 'ConditionalBranch' ? [command.condition] : [],
  ),
]

/** Every enemy that some battle can bring. */
const foughtEnemies = (project: Project): ReadonlySet<number> =>
  new Set(
    allCommands(project).flatMap((command) =>
      command.command === 'StartBattle' ? command.enemyIds : [],
    ),
  )

const itemFindings = (project: Project): ProjectFinding[] => {
  if (project.meta.plugins.length > 0) return []
  const fought = foughtEnemies(project)
  const given = new Set([
    ...allCommands(project).flatMap((command) =>
      command.command === 'ChangeItems' && command.operation === 'give' ? [command.itemId] : [],
    ),
    ...project.database.enemies
      .filter((enemy) => fought.has(enemy.id))
      .flatMap((enemy) => enemy.drops.filter(({ chance }) => chance > 0).map((d) => d.itemId)),
  ])
  const checked = new Set(
    allConditions(project).flatMap((c) => (c.type === 'item' ? [c.itemId] : [])),
  )
  return project.database.items
    .filter((item) => checked.has(item.id) && !given.has(item.id))
    .map((item) => warning(`Item ${item.id} "${item.name}" is checked, but nothing ever gives it`))
}

const switchFindings = (project: Project): ProjectFinding[] => {
  const commands = allCommands(project)
  const conditions = allConditions(project)
  // A plugin may set or read anything, so nothing can be said about a project that has one.
  if (project.meta.plugins.length > 0) return []
  const set = new Set(
    commands.flatMap((command) => (command.command === 'SetSwitch' ? [command.switchId] : [])),
  )
  const read = new Set(conditions.flatMap((c) => (c.type === 'switch' ? [c.switchId] : [])))
  const name = (id: number): string =>
    project.meta.switchNames[id] ? `${id} "${project.meta.switchNames[id]}"` : String(id)
  return [
    ...[...read]
      .filter((id) => !set.has(id))
      .map((id) => warning(`Switch ${name(id)} is checked, but nothing ever sets it`)),
    ...[...set]
      .filter((id) => !read.has(id))
      .map((id) => warning(`Switch ${name(id)} is set, but nothing ever checks it`)),
  ]
}

/**
 * Looks for mistakes that a valid project can still contain: missing files, places the player
 * cannot leave or get to, cutscenes that never end. `findGameProblems` (what the exporter
 * refuses) comes first; the rest would only show up while playing.
 */
export const checkProject = (project: Project, assets: AssetReader): readonly ProjectFinding[] => {
  const paths = new Set(assets.list())
  const findings = [
    ...findGameProblems(project, assets).map(error),
    ...movementFindings(project),
    ...autorunFindings(project),
    ...parallelFindings(project),
    ...sheetFindings(project, assets),
    ...tileFindings(project, assets),
    ...audioFindings(project, (path) => paths.has(path)),
    ...switchFindings(project),
    ...itemFindings(project),
  ]
  const unique = [...new Map(findings.map((finding) => [finding.text, finding])).values()]
  return [
    ...unique.filter(({ severity }) => severity === 'error'),
    ...unique.filter(({ severity }) => severity === 'warning'),
  ]
}
