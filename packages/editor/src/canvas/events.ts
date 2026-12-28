import { type MapEvent, type Point, type Tilemap } from '@rpgstudio/core'

/** The event drawn on top at a cell: the last one, if several share it. */
export const eventAt = (map: Tilemap, cell: Point): MapEvent | undefined =>
  map.events.findLast((event) => event.x === cell.x && event.y === cell.y)

/** A blank event for a cell, with the next free id on its map. */
export const newEvent = (map: Tilemap, cell: Point): MapEvent => {
  const id = Math.max(0, ...map.events.map((event) => event.id)) + 1
  return {
    id,
    name: `Event ${id}`,
    x: cell.x,
    y: cell.y,
    pages: [{ conditions: [], trigger: 'action', graphic: null, solid: true, commands: [] }],
  }
}

/** The free cell nearest the middle of the map, for adding an event without pointing at one. */
export const freeCell = (map: Tilemap): Point | undefined => {
  const taken = new Set(map.events.map((event) => event.y * map.width + event.x))
  const middle = { x: Math.floor(map.width / 2), y: Math.floor(map.height / 2) }
  const away = (cell: Point): number => Math.abs(cell.x - middle.x) + Math.abs(cell.y - middle.y)
  return Array.from({ length: map.width * map.height }, (_, index) => index)
    .filter((index) => !taken.has(index))
    .map((index) => ({ x: index % map.width, y: Math.floor(index / map.width) }))
    .reduce<Point | undefined>(
      (best, cell) => (best && away(best) <= away(cell) ? best : cell),
      undefined,
    )
}
