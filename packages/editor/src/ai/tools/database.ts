import {
  DATABASE_RECORD_SCHEMAS,
  DATABASE_TABLES,
  type DatabaseTableName,
  IdSchema,
} from '@rpgstudio/core'
import { type Tool, ToolError, defineTool } from '@rpgstudio/harness'
import { z } from 'zod'

import { type ToolHost, nextId, toText } from '../toolHost.ts'

const STATS = 'maxHp, maxMp, attack, defense, magic, speed, luck'

/**
 * The fields of each table, in fewer words than their JSON Schemas (which Zod still enforces).
 * A test checks that every field of every schema is mentioned.
 */
export const RECORD_FIELDS: Readonly<Record<DatabaseTableName, string>> = {
  actors:
    'name, nickname, classId (required), initialLevel (1-99), maxLevel, description, sprite {sheet, frameWidth, frameHeight} (what the hero looks like on maps), face (image path), extensions (plugin data)',
  classes: `name, description, baseStats {${STATS}} (required, whole numbers at level 1), growth {same keys} (required, added per level, may be fractions), learnings [{level, skillId}], extensions`,
  items:
    'name, description, kind (required: consumable, weapon, armor or key), price, icon (image path), effects [{type: recoverHp, recoverMp or damageHp, value}], statBonuses {any stats}, extensions',
  skills:
    'name, description, mpCost, target (required: self, ally, allAllies, enemy or allEnemies), element (none, fire, ice, lightning, earth, light or dark), effects [as items], extensions',
  enemies: `name, description, stats {${STATS}} (required), sprite {sheet, frameWidth, frameHeight}, experience, gold, skillIds, drops [{itemId, chance 0-1}], extensions`,
}

const TableSchema = z.enum(DATABASE_TABLES)
type Row = Readonly<Record<string, unknown>> & { readonly id: number }

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Lays the sent fields over the old record. Groups such as `baseStats` merge key by key. */
const mergeRecord = (
  old: Row | undefined,
  sent: Readonly<Record<string, unknown>>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries({ ...old, ...sent })
      .map(([key, value]): [string, unknown] => {
        const before = old?.[key]
        return [
          key,
          isPlainObject(value) && isPlainObject(before) ? { ...before, ...value } : value,
        ]
      })
      // Null takes an optional field away: JSON has no undefined.
      .filter(([, value]) => value !== null),
  )

export const databaseTools = (host: ToolHost): readonly Tool[] => {
  const rowsOf = (table: DatabaseTableName): readonly Row[] => host.project().database[table]
  return [
    defineTool({
      name: 'read_records',
      description: 'Reads database records in full.',
      kind: 'read',
      parameters: z.strictObject({
        table: TableSchema,
        ids: z.array(IdSchema).optional().describe('All of them when left out'),
      }),
      execute: ({ table, ids }) =>
        rowsOf(table)
          .filter((row) => ids?.includes(row.id) ?? true)
          .map(toText)
          .join('\n') || 'No records',
    }),
    defineTool({
      name: 'save_records',
      description: [
        'Adds or changes database records, all in one table. With the id of an existing record, only the fields you send change; null removes an optional field. Without an id, a new record gets the next free one. Order matters across tables: skills before classes that learn them, classes before actors, items before enemies that drop them.',
        ...DATABASE_TABLES.map((table) => `${table}: ${RECORD_FIELDS[table]}`),
        'The engine shows actors on maps and tracks their levels, HP and MP. Events give, take and check items, and start battles, which use the stats of actors and enemies, the skills that classes have learned, the consumable items the party carries, and what enemies give and drop. Not used yet: element, statBonuses, icon, face and price.',
      ].join('\n'),
      kind: 'edit',
      parameters: z.strictObject({
        table: TableSchema,
        records: z.array(z.record(z.string(), z.unknown())).min(1).max(100),
      }),
      summarize: ({ table, records }) =>
        `Saves ${table}: ${records.map(({ name, id }) => (typeof name === 'string' ? name : `#${typeof id === 'number' ? id : '?'}`)).join(', ')}`,
      execute: ({ table, records }) => {
        const existing = rowsOf(table)
        let free = nextId(existing)
        const actions = records.map((sent) => {
          const id = sent['id'] ?? free
          if (typeof id === 'number') free = Math.max(free, id + 1)
          const old = existing.find((row) => row.id === id)
          const record = mergeRecord(old, { ...sent, id })
          // Checked here as well as in the action, whose message does not name the record.
          const parsed = DATABASE_RECORD_SCHEMAS[table].safeParse(record)
          if (!parsed.success) {
            const issues = parsed.error.issues
              .map((issue) => `${issue.path.join('.') || 'record'}: ${issue.message}`)
              .join('; ')
            throw new ToolError(
              `Nothing was changed. Record ${typeof id === 'number' ? id : 'without a numeric id'}: ${issues}`,
            )
          }
          return {
            type: 'project/upsertRecord',
            payload: { table, record: parsed.data },
          }
        })
        host.apply(actions)
        return `Saved ${table} ${actions.map(({ payload }) => `${payload.record.id} "${payload.record.name}"`).join(', ')}`
      },
    }),
    defineTool({
      name: 'delete_records',
      description: 'Deletes database records. Refused while something still refers to one.',
      kind: 'edit',
      parameters: z.strictObject({ table: TableSchema, ids: z.array(IdSchema).min(1) }),
      summarize: ({ table, ids }) => `Deletes ${table} ${ids.join(', ')}`,
      execute: ({ table, ids }) => {
        host.apply(ids.map((id) => ({ type: 'project/deleteRecord', payload: { table, id } })))
        return `Deleted ${table} ${ids.join(', ')}`
      },
    }),
  ]
}
