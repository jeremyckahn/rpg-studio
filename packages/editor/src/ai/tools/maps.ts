import {
  AudioRefSchema,
  CollisionFlags,
  DEFAULT_TILESET_PATH,
  DEFAULT_TILES,
  DEFAULT_TILESET_COLUMNS,
  IdSchema,
  MAX_COLLISION_FLAGS,
  MAX_LAYERS,
  MAX_MAP_DIMENSION,
  MapEventSchema,
  NameSchema,
  type RgbaImage,
  type Tilemap,
  TileIdSchema,
  TileSizeSchema,
  canStep,
  createRng,
  findPath,
  inBounds,
  isSolidCell,
  renderMapImage,
} from '@rpgstudio/core'
import { type Tool, ToolError, defineTool, describeIssues } from '@rpgstudio/harness'
import { z } from 'zod'

import { floodFillCells } from '../../store/floodFill.ts'
import { readImageSize } from '../images.ts'
import { type ToolHost, defined, nextId, toText } from '../toolHost.ts'

const Cell = z
  .int()
  .min(0)
  .max(MAX_MAP_DIMENSION - 1)
const Size = z.int().min(1).max(MAX_MAP_DIMENSION)
const Layer = z
  .int()
  .min(0)
  .max(MAX_LAYERS - 1)
  .default(0)
  .describe('Layer index; 0 is the ground')
const Region = z.strictObject({ x: Cell, y: Cell, width: Size, height: Size })
type Area = z.infer<typeof Region>

/** The most cells one `read_map` returns, so a big map cannot flood the conversation. */
const MAX_READ_SIDE = 64

const area = { x: Cell, y: Cell, width: Size, height: Size }
const solid = z
  .boolean()
  .optional()
  .describe('Also makes the cells solid (true) or walkable (false). Leave out to keep collision')

export const PaintOpSchema = z.discriminatedUnion('op', [
  z
    .strictObject({ op: z.literal('rect'), layer: Layer, ...area, tile: TileIdSchema, solid })
    .describe('Fills a rectangle. Tile 0 empties it'),
  z
    .strictObject({
      op: z.literal('grid'),
      layer: Layer,
      x: Cell.default(0),
      y: Cell.default(0),
      rows: z.array(z.string().max(MAX_MAP_DIMENSION)).min(1).max(MAX_MAP_DIMENSION),
      legend: z
        .record(z.string().regex(/^.$/u), TileIdSchema)
        .describe('Character to tile id, e.g. {"#":6,".":5}'),
      solid: z
        .string()
        .optional()
        .describe('Characters whose cells are solid; the other legend characters become walkable'),
    })
    .describe('Draws an area as text, one character per cell. A space leaves the cell alone'),
  z.strictObject({
    op: z.literal('cells'),
    layer: Layer,
    cells: z.array(z.array(Cell).length(2)).min(1).max(5_000).describe('[x, y] pairs'),
    tile: TileIdSchema,
    solid,
  }),
  z
    .strictObject({ op: z.literal('flood'), layer: Layer, x: Cell, y: Cell, tile: TileIdSchema })
    .describe('Replaces the connected area of one tile'),
  z
    .strictObject({
      op: z.literal('scatter'),
      layer: Layer,
      ...area,
      tiles: z.array(TileIdSchema).min(1).max(16),
      density: z.number().min(0).max(1).default(0.1),
      onGround: z
        .array(TileIdSchema)
        .optional()
        .describe('Only over cells whose layer 0 tile is one of these'),
      seed: z.int().min(0).default(1),
      solid,
    })
    .describe('Sprinkles tiles at random: flowers, trees, rubble. Skips events and solid cells'),
  z
    .strictObject({
      op: z.literal('collision'),
      ...area,
      flags: z.int().min(0).max(MAX_COLLISION_FLAGS),
    })
    .describe(
      `Sets collision only. 0 walkable, ${CollisionFlags.SOLID} solid, or a sum of closed edges: ${CollisionFlags.BLOCK_UP} up, ${CollisionFlags.BLOCK_DOWN} down, ${CollisionFlags.BLOCK_LEFT} left, ${CollisionFlags.BLOCK_RIGHT} right (ledges, counters)`,
    ),
])
type PaintOp = z.infer<typeof PaintOpSchema>

interface Canvas {
  readonly layers: readonly (readonly number[])[]
  readonly collision: readonly number[]
}

interface CellChange {
  readonly index: number
  readonly tile?: number
  readonly flags?: number
}

const cellsOf = (map: Tilemap, { x, y, width, height }: Area, what: string) => {
  if (x + width > map.width || y + height > map.height) {
    throw new ToolError(
      `${what} reaches (${x + width - 1}, ${y + height - 1}), outside the ${map.width}x${map.height} map. Nothing was changed.`,
    )
  }
  return Array.from({ length: width * height }, (_, i) => ({
    x: x + (i % width),
    y: y + Math.floor(i / width),
  }))
}

const flagsFor = (isSolid: boolean | undefined): Pick<CellChange, 'flags'> =>
  isSolid === undefined ? {} : { flags: isSolid ? CollisionFlags.SOLID : CollisionFlags.PASSABLE }

/** What one step changes, given the map as the steps before it left it. */
const changesOf = (map: Tilemap, canvas: Canvas, op: PaintOp): readonly CellChange[] => {
  const at = ({ x, y }: { readonly x: number; readonly y: number }): number => y * map.width + x
  switch (op.op) {
    case 'rect':
      return cellsOf(map, op, 'The rect').map((cell) => ({
        index: at(cell),
        tile: op.tile,
        ...flagsFor(op.solid),
      }))
    case 'grid': {
      const width = Math.max(...op.rows.map((row) => [...row].length), 1)
      cellsOf(map, { x: op.x, y: op.y, width, height: op.rows.length }, 'The grid')
      return op.rows.flatMap((row, dy) =>
        [...row].flatMap((char, dx): readonly CellChange[] => {
          if (char === ' ') return []
          const tile = op.legend[char]
          if (tile === undefined) {
            throw new ToolError(`"${char}" in row ${dy} is not in the legend. Nothing was changed.`)
          }
          const index = at({ x: op.x + dx, y: op.y + dy })
          return [
            {
              index,
              tile,
              ...flagsFor(op.solid === undefined ? undefined : op.solid.includes(char)),
            },
          ]
        }),
      )
    }
    case 'cells':
      return op.cells.map(([x = 0, y = 0]) => {
        cellsOf(map, { x, y, width: 1, height: 1 }, 'A cell')
        return { index: at({ x, y }), tile: op.tile, ...flagsFor(op.solid) }
      })
    case 'flood': {
      cellsOf(map, { x: op.x, y: op.y, width: 1, height: 1 }, 'The flood')
      return floodFillCells(map, canvas.layers[op.layer] ?? [], op).map((index) => ({
        index,
        tile: op.tile,
      }))
    }
    case 'scatter': {
      const rng = createRng(op.seed)
      const events = new Set(map.events.map(at))
      return cellsOf(map, op, 'The scatter').flatMap((cell): readonly CellChange[] => {
        const index = at(cell)
        // Drawn for every cell, so the pattern does not depend on what is in the way.
        const [roll, pick] = [rng.next(), rng.next()]
        const ground = canvas.layers[0]?.[index] ?? 0
        const blocked =
          events.has(index) || ((canvas.collision[index] ?? 0) & CollisionFlags.SOLID) !== 0
        if (roll >= op.density || blocked) return []
        if (op.onGround && !op.onGround.includes(ground)) return []
        const tile = op.tiles[Math.floor(pick * op.tiles.length)] ?? 0
        return [{ index, tile, ...flagsFor(op.solid) }]
      })
    }
    case 'collision':
      return cellsOf(map, op, 'The collision area').map((cell) => ({
        index: at(cell),
        flags: op.flags,
      }))
  }
}

const replaceAt = (
  values: readonly number[],
  changes: ReadonlyMap<number, number>,
): readonly number[] =>
  changes.size === 0 ? values : values.map((value, index) => changes.get(index) ?? value)

const paint = (map: Tilemap, ops: readonly PaintOp[]): Canvas =>
  ops.reduce<Canvas>(
    (canvas, op) => {
      const layer = 'layer' in op ? op.layer : 0
      if (layer >= map.layers.length) {
        const names = map.layers.map(({ name }, index) => `${index} ${name}`).join(', ')
        throw new ToolError(`There is no layer ${layer}. The layers are: ${names}`)
      }
      const changes = changesOf(map, canvas, op)
      const tiles = new Map(
        changes.flatMap(({ index, tile }) => (tile === undefined ? [] : [[index, tile] as const])),
      )
      const flags = new Map(
        changes.flatMap(({ index, flags: set }) =>
          set === undefined ? [] : [[index, set] as const],
        ),
      )
      return {
        layers: canvas.layers.map((data, index) =>
          index === layer ? replaceAt(data, tiles) : data,
        ),
        collision: replaceAt(canvas.collision, flags),
      }
    },
    { layers: map.layers.map(({ data }) => data), collision: map.collision },
  )

/** The project actions that turn `map` into `canvas`: changed cells only. */
const paintActions = (map: Tilemap, canvas: Canvas): readonly unknown[] => {
  const point = (index: number) => ({ x: index % map.width, y: Math.floor(index / map.width) })
  const tiles = canvas.layers.flatMap((data, layer) => {
    const before = map.layers[layer]?.data ?? []
    const cells = data.flatMap((tile, index) =>
      tile === before[index] ? [] : [{ ...point(index), tile }],
    )
    return cells.length === 0
      ? []
      : [{ type: 'project/setTiles', payload: { mapId: map.id, layer, cells } }]
  })
  const cells = canvas.collision.flatMap((flags, index) =>
    flags === map.collision[index] ? [] : [{ ...point(index), flags }],
  )
  return cells.length === 0
    ? tiles
    : [...tiles, { type: 'project/setCollision', payload: { mapId: map.id, cells } }]
}

/** How many tiles the map's tileset has, or undefined when the image cannot be measured. */
const tileCount = (host: ToolHost, map: Tilemap): number | undefined => {
  const bytes = host.assets.readBytes(map.tileset)
  const size = bytes && readImageSize(bytes)
  return size && Math.floor(size.width / map.tileSize) * Math.floor(size.height / map.tileSize)
}

export const DEFAULT_TILE_LEGEND = DEFAULT_TILES.map(
  ({ name, solid: isSolid }, index) => `${index + 1} ${name}${isSolid ? ' (solid)' : ''}`,
).join(', ')

const legendOf = (host: ToolHost, map: Tilemap): string => {
  const count = tileCount(host, map)
  return map.tileset === DEFAULT_TILESET_PATH && count === DEFAULT_TILES.length
    ? `Tiles of ${map.tileset} (${DEFAULT_TILESET_COLUMNS} columns): ${DEFAULT_TILE_LEGEND}`
    : `${map.tileset} has ${count ?? 'an unknown number of'} tiles; view_image with tileSize ${map.tileSize} shows them, and the design notes may say what they are`
}

const grid = (map: Tilemap, data: readonly number[], region: Area): string =>
  Array.from({ length: region.height }, (_, dy) => {
    const from = (region.y + dy) * map.width + region.x
    return data.slice(from, from + region.width).join(' ')
  }).join('\n')

const regionOf = (map: Tilemap, region: Area | undefined, most: number): Area => {
  const wanted = region ?? { x: 0, y: 0, width: map.width, height: map.height }
  if (wanted.x >= map.width || wanted.y >= map.height) {
    throw new ToolError(`The region is outside the ${map.width}x${map.height} map`)
  }
  return {
    ...wanted,
    width: Math.min(wanted.width, map.width - wanted.x, most),
    height: Math.min(wanted.height, map.height - wanted.y, most),
  }
}

const describeRegion = (map: Tilemap, region: Area): string =>
  region.width === map.width && region.height === map.height
    ? 'the whole map'
    : `x ${region.x}-${region.x + region.width - 1}, y ${region.y}-${region.y + region.height - 1} of ${map.width}x${map.height}`

/**
 * What an event looks like on the way in. Conditions and commands are left loose here, because
 * the real schema is recursive and many model servers refuse recursive JSON Schemas; the
 * `events` guide describes them, and `MapEventSchema` checks everything before it is stored.
 */
const Loose = z.record(z.string(), z.unknown())
const EventInputSchema = z.strictObject({
  id: IdSchema.optional().describe('An existing event to change; leave out to add one'),
  name: z.string().max(64).optional(),
  x: Cell.optional(),
  y: Cell.optional(),
  pages: z
    .array(
      z.strictObject({
        conditions: z.array(Loose).optional(),
        trigger: z.enum(['action', 'touch', 'autorun', 'parallel']).optional(),
        graphic: z
          .strictObject({
            sheet: z.string(),
            frameWidth: z.int().min(1),
            frameHeight: z.int().min(1),
            frame: z.int().min(0),
          })
          .nullable()
          .optional(),
        solid: z.boolean().optional(),
        commands: z.array(Loose).optional(),
      }),
    )
    .min(1)
    .optional()
    .describe('All pages of the event; they replace the old ones'),
})

const musicFields = {
  bgm: AudioRefSchema.nullable().optional().describe('Music: a name in audio/bgm, or null'),
  bgs: AudioRefSchema.nullable().optional().describe('Ambience: a name in audio/bgs, or null'),
}

export const mapTools = (host: ToolHost): readonly Tool[] => {
  const mapName = (id: number): string => {
    const map = host.project().maps.find((candidate) => candidate.id === id)
    return map ? `map ${id} "${map.name}"` : `map ${id}`
  }
  return [
    defineTool({
      name: 'read_map',
      description: `Tile ids of every layer and the collision of a map, as grids of numbers with (0, 0) at the top left. At most ${MAX_READ_SIDE}x${MAX_READ_SIDE} cells at a time. view_map is quicker for judging how it looks.`,
      kind: 'read',
      parameters: z.strictObject({
        mapId: IdSchema,
        region: Region.optional(),
        layers: z.array(z.int().min(0)).optional().describe('Only these layers'),
      }),
      execute: ({ mapId, region, layers }) => {
        const map = host.map(mapId)
        const shown = regionOf(map, region, MAX_READ_SIDE)
        const { layers: all, collision, events, ...facts } = map
        const { startMapId, startX, startY } = host.project().meta
        return [
          toText(facts),
          `Showing ${describeRegion(map, shown)}`,
          legendOf(host, map),
          ...all.flatMap((layer, index) => {
            if (layers && !layers.includes(index)) return []
            const title = `Layer ${index} "${layer.name}"${layer.above ? ', drawn above characters' : ''}${layer.visible ? '' : ', hidden'}`
            return layer.data.every((tile) => tile === 0)
              ? [`${title}: empty`]
              : [`${title}:\n${grid(map, layer.data, shown)}`]
          }),
          collision.every((flags) => flags === 0)
            ? 'Collision: everything is walkable'
            : `Collision (0 walkable, 1 solid, others closed edges):\n${grid(map, collision, shown)}`,
          `Events: ${events.map((event) => `${event.id} "${event.name}" at (${event.x}, ${event.y})`).join('; ') || 'none'}`,
          ...(startMapId === mapId ? [`The game starts here at (${startX}, ${startY})`] : []),
        ].join('\n')
      },
    }),
    defineTool({
      name: 'read_events',
      description: 'The events of a map in full: pages, conditions, graphics and commands.',
      kind: 'read',
      parameters: z.strictObject({ mapId: IdSchema, ids: z.array(IdSchema).optional() }),
      execute: ({ mapId, ids }) =>
        host
          .map(mapId)
          .events.filter((event) => ids?.includes(event.id) ?? true)
          .map(toText)
          .join('\n') || 'No events',
    }),
    defineTool({
      name: 'view_map',
      description:
        'A picture of a map. Annotated, it marks solid cells in red, events in yellow and the start in cyan, with row and column numbers. Look after painting, and fix what looks wrong.',
      kind: 'read',
      parameters: z.strictObject({
        mapId: IdSchema,
        region: Region.optional(),
        annotate: z.boolean().default(true),
      }),
      execute: async ({ mapId, region, annotate }) => {
        const map = host.map(mapId)
        if (!host.seesImages()) {
          throw new ToolError('This model is not sent pictures. Use read_map instead.')
        }
        const shown = regionOf(map, region, MAX_MAP_DIMENSION)
        const sheets = [
          map.tileset,
          ...map.events.flatMap((event) => event.pages[0]?.graphic?.sheet ?? []),
        ]
        const images = new Map<string, RgbaImage | undefined>(
          await Promise.all(
            [...new Set(sheets)].map(
              async (path) => [path, await host.image(path).catch(() => undefined)] as const,
            ),
          ),
        )
        const { startMapId, startX: x, startY: y } = host.project().meta
        const picture = renderMapImage(map, {
          image: (path) => images.get(path),
          region: shown,
          annotate,
          ...(startMapId === mapId ? { start: { x, y } } : {}),
        })
        return host.withPicture(
          `${mapName(mapId)}, ${describeRegion(map, shown)}. Magenta means a missing image.`,
          picture,
        )
      },
    }),
    defineTool({
      name: 'find_path',
      description:
        'The shortest way between two cells of a map, minding collision but not events. Tells you whether a place can be reached.',
      kind: 'read',
      parameters: z.strictObject({
        mapId: IdSchema,
        from: z.strictObject({ x: Cell, y: Cell }),
        to: z.strictObject({ x: Cell, y: Cell }),
      }),
      execute: ({ mapId, from, to }) => {
        const map = host.map(mapId)
        if (!inBounds(map, from) || !inBounds(map, to)) {
          throw new ToolError(`Both cells must be inside the ${map.width}x${map.height} map`)
        }
        const path = findPath({
          width: map.width,
          height: map.height,
          start: from,
          goal: to,
          goalReachable: (goal) => !isSolidCell(map, goal),
          canStep: (cell, direction) => canStep(map, cell, direction),
        })
        return path
          ? `${path.length - 1} steps: ${path.map((cell) => `${cell.x},${cell.y}`).join(' ')}`
          : `There is no way from (${from.x}, ${from.y}) to (${to.x}, ${to.y})`
      },
    }),
    defineTool({
      name: 'create_map',
      description:
        'Adds a map with three layers: 0 Ground (filled with one tile), 1 Objects, 2 Overlay (drawn above characters: treetops, roofs). Paint it with paint_map.',
      kind: 'edit',
      parameters: z.strictObject({
        name: NameSchema,
        width: Size.describe('In tiles. The screen shows about 20x15'),
        height: Size,
        tileset: z.string().default(DEFAULT_TILESET_PATH),
        tileSize: TileSizeSchema.default(16),
        ground: TileIdSchema.default(1).describe('Tile that fills the ground layer'),
        ...musicFields,
      }),
      summarize: ({ name, width, height }) => `Creates the map "${name}" (${width}x${height})`,
      execute: ({ ground, bgm, bgs, ...map }) => {
        if (!host.assets.has(map.tileset)) {
          throw new ToolError(`${map.tileset} is not in the project. Draw or pick a tileset first.`)
        }
        const id = nextId(host.project().maps)
        const { width, height } = map
        host.apply([
          { type: 'project/createMap', payload: { id, ...map } },
          ...(ground === 1
            ? []
            : [
                {
                  type: 'project/fillArea',
                  payload: {
                    mapId: id,
                    layer: 0,
                    tile: ground,
                    startX: 0,
                    startY: 0,
                    endX: width - 1,
                    endY: height - 1,
                  },
                },
              ]),
          ...(bgm || bgs
            ? [{ type: 'project/setMapProps', payload: { mapId: id, ...defined({ bgm, bgs }) } }]
            : []),
        ])
        return `Created map ${id} "${map.name}". ${legendOf(host, host.map(id))}`
      },
    }),
    defineTool({
      name: 'update_map',
      description:
        'Changes a map: name, size (cells outside the new size are lost, with their events), tileset, tile size, music and ambience. Send only what changes.',
      kind: 'edit',
      parameters: z.strictObject({
        mapId: IdSchema,
        name: NameSchema.optional(),
        width: Size.optional(),
        height: Size.optional(),
        tileset: z.string().optional(),
        tileSize: TileSizeSchema.optional(),
        ...musicFields,
      }),
      summarize: ({ mapId }) => `Changes ${mapName(mapId)}`,
      execute: ({ mapId, name, width, height, ...rest }) => {
        const map = host.map(mapId)
        if (rest.tileset !== undefined && !host.assets.has(rest.tileset)) {
          throw new ToolError(`${rest.tileset} is not in the project`)
        }
        const props = defined(rest)
        const actions = [
          ...(name === undefined ? [] : [{ type: 'project/renameMap', payload: { mapId, name } }]),
          ...(width === undefined && height === undefined
            ? []
            : [
                {
                  type: 'project/resizeMap',
                  payload: { mapId, width: width ?? map.width, height: height ?? map.height },
                },
              ]),
          ...(Object.keys(props).length === 0
            ? []
            : [{ type: 'project/setMapProps', payload: { mapId, ...props } }]),
        ]
        if (actions.length === 0) throw new ToolError('Say what to change')
        host.apply(actions)
        return `Changed ${mapName(mapId)}`
      },
    }),
    defineTool({
      name: 'delete_map',
      description: 'Deletes a map and its events. Refused while anything still leads to it.',
      kind: 'edit',
      parameters: z.strictObject({ mapId: IdSchema }),
      summarize: ({ mapId }) => `Deletes ${mapName(mapId)}`,
      execute: ({ mapId }) => {
        host.apply([{ type: 'project/deleteMap', payload: { mapId } }])
        return `Deleted map ${mapId}`
      },
    }),
    defineTool({
      name: 'edit_layers',
      description: `Adds, changes or removes one layer of a map (at most ${MAX_LAYERS}). Later layers are drawn over earlier ones.`,
      kind: 'edit',
      parameters: z.strictObject({
        mapId: IdSchema,
        do: z.enum(['add', 'change', 'remove']),
        layer: z.int().min(0).optional().describe('Index of the layer to change or remove'),
        name: NameSchema.optional(),
        above: z.boolean().optional().describe('Drawn above characters'),
        visible: z.boolean().optional(),
      }),
      summarize: ({ mapId, do: action }) => `Layers of ${mapName(mapId)}: ${action}`,
      execute: ({ mapId, do: action, layer, name, above, visible }) => {
        const map = host.map(mapId)
        if (action === 'add') {
          if (name === undefined) throw new ToolError('A new layer needs a name')
          const props = defined({ above, visible })
          host.apply([
            { type: 'project/addLayer', payload: { mapId, name } },
            ...(Object.keys(props).length === 0
              ? []
              : [
                  {
                    type: 'project/setLayerProps',
                    payload: { mapId, layer: map.layers.length, ...props },
                  },
                ]),
          ])
          return `Added layer ${map.layers.length} "${name}"`
        }
        if (layer === undefined) throw new ToolError('Say which layer')
        host.apply([
          action === 'remove'
            ? { type: 'project/removeLayer', payload: { mapId, layer } }
            : {
                type: 'project/setLayerProps',
                payload: { mapId, layer, ...defined({ name, above, visible }) },
              },
        ])
        return action === 'remove' ? `Removed layer ${layer}` : `Changed layer ${layer}`
      },
    }),
    defineTool({
      name: 'paint_map',
      description:
        'Paints tiles and collision on a map in one go; the steps run in order. Prefer one grid for a room, a house or a whole small map. Collision is separate from tiles: a wall does not block anyone unless you say solid. Layers 1 and up show the ground through their transparent pixels.',
      kind: 'edit',
      parameters: z.strictObject({ mapId: IdSchema, ops: z.array(PaintOpSchema).min(1).max(100) }),
      summarize: ({ mapId }) => `Paints ${mapName(mapId)}`,
      execute: ({ mapId, ops }) => {
        const map = host.map(mapId)
        const canvas = paint(map, ops)
        const most = tileCount(host, map)
        const highest = Math.max(
          0,
          ...canvas.layers.map((data) => data.reduce((a, b) => Math.max(a, b), 0)),
        )
        if (most !== undefined && highest > most) {
          throw new ToolError(
            `Tile ${highest} does not exist: ${map.tileset} has ${most} tiles. Nothing was changed.`,
          )
        }
        const actions = paintActions(map, canvas)
        if (actions.length === 0) return 'The map already looked like that'
        host.apply(actions)
        const count = canvas.layers.reduce(
          (sum, data, layer) =>
            sum + data.filter((tile, index) => tile !== map.layers[layer]?.data[index]).length,
          0,
        )
        const { startMapId, startX, startY } = host.project().meta
        const after = host.map(mapId)
        const startBlocked =
          startMapId === mapId && isSolidCell(after, { x: startX, y: startY })
            ? ` The game's start (${startX}, ${startY}) is now solid: move it with update_project or clear it.`
            : ''
        return `Changed ${count} tiles and ${canvas.collision.filter((flags, index) => flags !== map.collision[index]).length} collision cells.${startBlocked}`
      },
    }),
    defineTool({
      name: 'save_events',
      description:
        'Adds or changes events on a map: people, doors, chests, signs, cutscenes. For an existing id, only the fields you send change (pages are replaced as a whole). Read the `events` guide before your first one.',
      kind: 'edit',
      parameters: z.strictObject({
        mapId: IdSchema,
        events: z.array(EventInputSchema).min(1).max(50),
      }),
      summarize: ({ mapId, events }) =>
        `Saves ${events.map(({ name, id }) => name ?? `event ${id ?? ''}`).join(', ')} on ${mapName(mapId)}`,
      execute: ({ mapId, events }) => {
        const map = host.map(mapId)
        let free = nextId(map.events)
        const saved = events.map((sent) => {
          const id = sent.id ?? free
          free = Math.max(free, id + 1)
          const old = map.events.find((event) => event.id === id)
          const parsed = MapEventSchema.safeParse({ ...old, ...defined(sent), id })
          if (!parsed.success) {
            throw new ToolError(
              `Nothing was changed. Event ${id}${sent.name ? ` "${sent.name}"` : ''} is not valid:\n${describeIssues(parsed.error)}`,
            )
          }
          const event = parsed.data
          const missing = event.pages.flatMap((page) =>
            page.graphic && !host.assets.has(page.graphic.sheet) ? [page.graphic.sheet] : [],
          )
          if (missing[0] !== undefined) {
            throw new ToolError(
              `Nothing was changed. Event ${id} uses ${missing[0]}, which is not in the project. Draw it first.`,
            )
          }
          return event
        })
        host.apply(
          saved.map((event) => ({ type: 'project/upsertMapEvent', payload: { mapId, event } })),
        )
        return `Saved ${saved.map((event) => `${event.id} "${event.name}" at (${event.x}, ${event.y})`).join(', ')}`
      },
    }),
    defineTool({
      name: 'delete_events',
      description: 'Deletes events from a map.',
      kind: 'edit',
      parameters: z.strictObject({ mapId: IdSchema, ids: z.array(IdSchema).min(1) }),
      summarize: ({ mapId, ids }) => `Deletes events ${ids.join(', ')} from ${mapName(mapId)}`,
      execute: ({ mapId, ids }) => {
        host.apply(
          ids.map((eventId) => ({ type: 'project/removeMapEvent', payload: { mapId, eventId } })),
        )
        return `Deleted events ${ids.join(', ')}`
      },
    }),
  ]
}
