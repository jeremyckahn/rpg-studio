import { z } from 'zod'

import { ProjectActionSchema } from './actions.ts'
import { ActorSchema, ClassSchema } from './actor.ts'
import { IdSchema, PointSchema } from './common.ts'
import { EventCommandSchema, EventPageSchema, MapEventSchema } from './event.ts'
import { EnemySchema, ItemSchema, SkillSchema } from './item.ts'
import { ProjectSchema } from './project.ts'
import { TilemapSchema } from './tilemap.ts'
import { PixelMatrixSchema } from '../pixel/matrix.ts'

/** Names a script can pass to `GET_SCHEMA` to learn the shape of a model. */
export const SCHEMA_NAMES = [
  'project',
  'map',
  'actor',
  'class',
  'item',
  'skill',
  'enemy',
  'mapEvent',
  'eventPage',
  'eventCommand',
  'action',
  'pixelMatrix',
] as const
export type SchemaName = (typeof SCHEMA_NAMES)[number]

const SCHEMAS: Readonly<Record<SchemaName, z.ZodType>> = {
  project: ProjectSchema,
  map: TilemapSchema,
  actor: ActorSchema,
  class: ClassSchema,
  item: ItemSchema,
  skill: SkillSchema,
  enemy: EnemySchema,
  mapEvent: MapEventSchema,
  eventPage: EventPageSchema,
  eventCommand: EventCommandSchema,
  action: ProjectActionSchema,
  pixelMatrix: PixelMatrixSchema,
}

/** JSON Schema (draft 2020-12) of what a writer must send: defaults are optional. */
export const jsonSchemaFor = (name: SchemaName): unknown =>
  z.toJSONSchema(SCHEMAS[name], { io: 'input', unrepresentable: 'any', cycles: 'ref' })

/** Read-only questions the browser console API answers: `RPGStudio.query({ type: 'GET_MAP_DATA', id: 1 })`. */
export const QuerySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('GET_PROJECT_SUMMARY') }),
  z.strictObject({ type: z.literal('GET_MAP_DATA'), id: IdSchema }),
  z.strictObject({
    type: z.literal('GET_TABLE'),
    table: z.enum(['actors', 'classes', 'items', 'skills', 'enemies']),
  }),
  z.strictObject({
    type: z.literal('GET_RECORD'),
    table: z.enum(['actors', 'classes', 'items', 'skills', 'enemies']),
    id: IdSchema,
  }),
  z.strictObject({ type: z.literal('GET_SCHEMA'), name: z.enum(SCHEMA_NAMES) }),
  z.strictObject({
    type: z.literal('FIND_PATH'),
    mapId: IdSchema,
    from: PointSchema,
    to: PointSchema,
  }),
  z.strictObject({ type: z.literal('LIST_ASSETS') }),
  z.strictObject({ type: z.literal('GET_PREVIEW_STATE') }),
])
export type Query = z.infer<typeof QuerySchema>
