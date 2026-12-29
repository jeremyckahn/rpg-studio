import {
  type ChoicesCommand,
  ChoicesHeadSchema,
  ConditionSchema,
  ConditionalBranchHeadSchema,
  type Condition,
  type EventCommand,
  type EventCommandName,
  LeafCommandSchema,
  MAX_CHOICES,
  type StartBattleCommand,
  StartBattleHeadSchema,
  type Tilemap,
} from '@rpgstudio/core'
import { z } from 'zod'

import { type FieldSpec, describeField, unwrap } from '../database/schemaColumns.ts'

/**
 * Turns the event schemas into descriptions a form can be drawn from, so a command added to
 * `LeafCommandSchema` appears in the editor without any work here. Pure: no React.
 */

/** A command, condition or graphic while it is being edited; it may not be valid yet. */
export type FormRecord = Readonly<Record<string, unknown>>

export interface FormField extends FieldSpec {
  readonly min: number | undefined
  readonly max: number | undefined
  readonly maxLength: number | undefined
  /** May be left out altogether (as opposed to being filled in by a default). */
  readonly omittable: boolean
  /** What the schema fills in when the field is absent. */
  readonly fallback: unknown
}

/** `z.int()` reports the safe-integer range when no limit was set, which is no use to a person. */
const limit = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' && Math.abs(value) < Number.MAX_SAFE_INTEGER ? value : undefined

const describeFormField = (field: string, schema: z.ZodType): FormField => {
  const { inner } = unwrap(schema)
  const absent = schema.safeParse(undefined)
  return {
    ...describeField(field, schema),
    min: inner instanceof z.ZodNumber ? limit(inner.minValue) : undefined,
    max: inner instanceof z.ZodNumber ? limit(inner.maxValue) : undefined,
    maxLength: inner instanceof z.ZodString ? (inner.maxLength ?? undefined) : undefined,
    omittable: absent.success && absent.data === undefined,
    fallback: absent.success ? absent.data : undefined,
  }
}

/** The editable fields of an object schema; the literal that names a union member is not one. */
export const formFields = (schema: z.ZodObject): readonly FormField[] =>
  Object.entries(schema.shape)
    .filter(([, field]) => !(field instanceof z.ZodLiteral))
    .map(([name, field]) => describeFormField(name, field as z.ZodType))

/** The value a field starts with in a new record. */
const startValue = (field: FormField): unknown => {
  if (field.fallback !== undefined) return field.fallback
  switch (field.kind) {
    case 'number':
      return Math.max(field.min ?? 0, Math.min(0, field.max ?? 0))
    case 'boolean':
      return true
    case 'enum':
      return field.options[0]
    case 'string':
      return ''
    default:
      return undefined
  }
}

const blankRecord = (schema: z.ZodObject): FormRecord =>
  Object.fromEntries(
    formFields(schema)
      .filter((field) => !field.omittable)
      .map((field) => [field.field, startValue(field)]),
  )

/** Sets a field, or takes it out when the value is undefined (an absent key, as in the files). */
export const setField = <T extends object>(record: T, field: string, value: unknown): T => {
  const others = Object.entries(record).filter(([name]) => name !== field)
  return value === undefined ? (Object.fromEntries(others) as T) : { ...record, [field]: value }
}

const WORDS: Readonly<Record<string, string>> = {
  SE: 'sound effect',
  BGM: 'music',
  BGS: 'ambience',
  ME: 'jingle',
}

/** `TransferPlayer` → `Transfer player`, `frameWidth` → `Frame width`, `PlaySE` → `Play sound effect`. */
export const humanize = (name: string): string => {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(' ')
    .map((word) => WORDS[word] ?? word.toLowerCase())
    .join(' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const literalOf = (schema: z.ZodObject, field: string): string => {
  const literal: unknown = schema.shape[field]
  return literal instanceof z.ZodLiteral ? String(literal.value) : ''
}

const byLiteral = (
  schemas: readonly z.ZodObject[],
  field: string,
): Readonly<Record<string, z.ZodObject>> =>
  Object.fromEntries(schemas.map((schema) => [literalOf(schema, field), schema]))

const COMMAND_SCHEMAS = byLiteral(
  [
    ...LeafCommandSchema.options,
    ConditionalBranchHeadSchema,
    ChoicesHeadSchema,
    StartBattleHeadSchema,
  ],
  'command',
)
export const COMMAND_NAMES = Object.keys(COMMAND_SCHEMAS) as readonly EventCommandName[]

const CONDITION_SCHEMAS = byLiteral(ConditionSchema.options, 'type')
export const CONDITION_TYPES = Object.keys(CONDITION_SCHEMAS) as readonly Condition['type'][]

const fieldsByName = (
  schemas: Readonly<Record<string, z.ZodObject>>,
): Readonly<Record<string, readonly FormField[]>> =>
  Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, formFields(schema)]))

const COMMAND_FIELDS = fieldsByName(COMMAND_SCHEMAS)
const CONDITION_FIELDS = fieldsByName(CONDITION_SCHEMAS)

export const commandFields = (command: EventCommand): readonly FormField[] =>
  COMMAND_FIELDS[command.command] ?? []

export const conditionFields = (condition: Condition): readonly FormField[] =>
  CONDITION_FIELDS[condition.type] ?? []

/** A database record as the pickers list it. */
export interface NamedRecord {
  readonly id: number
  readonly name: string
}

export interface Names {
  readonly switches: Readonly<Record<string, string>>
  readonly variables: Readonly<Record<string, string>>
  readonly maps: readonly NamedRecord[]
  readonly items: readonly NamedRecord[]
  readonly actors: readonly NamedRecord[]
  readonly enemies: readonly NamedRecord[]
}

/** The table a field picks its record from. */
export const recordTable = (field: string): 'items' | 'actors' | undefined =>
  field === 'itemId' ? 'items' : field === 'actorId' ? 'actors' : undefined

/** Points new item and actor fields at a record that exists: number 1 may have been deleted. */
const pickRecords = (record: FormRecord, names: Names): FormRecord =>
  Object.fromEntries(
    Object.entries(record).map(([field, value]) => {
      const table = recordTable(field)
      return [field, table ? (names[table][0]?.id ?? value) : value]
    }),
  )

export const blankCondition = (type: Condition['type'], names: Names): Condition => {
  const schema = CONDITION_SCHEMAS[type]
  return { type, ...(schema ? pickRecords(blankRecord(schema), names) : {}) } as Condition
}

/** A new command with every default filled in. Text and sounds are left for the author to supply. */
export const blankCommand = (name: EventCommandName, map: Tilemap, names: Names): EventCommand => {
  if (name === 'ConditionalBranch') {
    return { command: name, condition: blankCondition('switch', names), then: [], else: [] }
  }
  if (name === 'Choices') {
    return {
      command: name,
      options: [
        { text: 'Yes', commands: [] },
        { text: 'No', commands: [] },
      ],
    }
  }
  if (name === 'StartBattle') {
    const first = names.enemies[0]?.id ?? 1
    return { command: name, enemyIds: [first], canFlee: true, win: [], lose: [], flee: [] }
  }
  const schema = COMMAND_SCHEMAS[name]
  const blank = {
    command: name,
    ...(schema ? pickRecords(blankRecord(schema), names) : {}),
  } as EventCommand
  // The lowest valid values are not useful ones here: map 1 may not exist, and a 1-frame wait is nothing.
  if (blank.command === 'TransferPlayer') return { ...blank, mapId: map.id }
  if (blank.command === 'Wait') return { ...blank, frames: 60 }
  return blank
}

/** The audio folder a `Play…` command reads from. */
export const audioTier = (command: string): string | undefined =>
  /^Play(BGM|BGS|ME|SE)$/.exec(command)?.[1]?.toLowerCase()

/** A list of commands inside a command, and how to put a changed list back. */
export interface Branch {
  /** Where the list is inside the command, e.g. `then` or `options.0`. */
  readonly key: string
  readonly label: string
  readonly commands: readonly EventCommand[]
  readonly replace: (commands: EventCommand[]) => EventCommand
}

/** `lose` says what an empty list means, because it is not "nothing happens". */
const battleArmLabel = (arm: 'win' | 'lose' | 'flee', { lose }: StartBattleCommand): string =>
  arm === 'win'
    ? 'When won'
    : arm === 'flee'
      ? 'When fled'
      : lose.length === 0
        ? 'When lost (empty: game over)'
        : 'When lost'

export const branchesOf = (command: EventCommand): readonly Branch[] => {
  switch (command.command) {
    case 'ConditionalBranch':
      return (['then', 'else'] as const).map((arm) => ({
        key: arm,
        label: humanize(arm),
        commands: command[arm],
        replace: (commands) => ({ ...command, [arm]: commands }),
      }))
    case 'Choices':
      return command.options.map((option, index) => ({
        key: `options.${index}`,
        label: `When ${option.text || `option ${index + 1}`}`,
        commands: option.commands,
        replace: (commands) => ({
          ...command,
          options: command.options.toSpliced(index, 1, { ...option, commands }),
        }),
      }))
    case 'StartBattle':
      return (['win', 'lose', 'flee'] as const)
        .filter((arm) => arm !== 'flee' || command.canFlee || command.flee.length > 0)
        .map((arm) => ({
          key: arm,
          label: battleArmLabel(arm, command),
          commands: command[arm],
          replace: (commands) => ({ ...command, [arm]: commands }),
        }))
    default:
      return []
  }
}

export const addOption = (command: ChoicesCommand): ChoicesCommand =>
  command.options.length >= MAX_CHOICES
    ? command
    : { ...command, options: [...command.options, { text: '', commands: [] }] }

/** Removes an option; the cancel button keeps meaning the option it meant, or nothing. */
export const removeOption = (command: ChoicesCommand, index: number): ChoicesCommand => {
  const { cancelOption, ...rest } = command
  const cancel =
    cancelOption === undefined || cancelOption === index + 1
      ? undefined
      : cancelOption > index + 1
        ? cancelOption - 1
        : cancelOption
  return {
    ...rest,
    ...(cancel === undefined ? {} : { cancelOption: cancel }),
    options: command.options.toSpliced(index, 1),
  }
}

const named = (kind: string, id: number, name: string | undefined): string =>
  name ? `${kind} ${id} (${name})` : `${kind} ${id}`

const recordName = (records: readonly NamedRecord[], kind: string, id: number): string =>
  records.find((record) => record.id === id)?.name ?? `${kind} ${id}`

export const describeCondition = (condition: Condition, names: Names): string => {
  switch (condition.type) {
    case 'switch':
      return `${named('switch', condition.switchId, names.switches[condition.switchId])} is ${condition.equals ? 'on' : 'off'}`
    case 'variable':
      return `${named('variable', condition.variableId, names.variables[condition.variableId])} ${condition.comparator} ${condition.value}`
    case 'item':
      return `the party has ${condition.count} × ${recordName(names.items, 'item', condition.itemId)}`
    case 'gold':
      return `the party has ${condition.amount} gold`
  }
}

/** One line that says what a command does, for the command list. */
export const describeCommand = (command: EventCommand, names: Names): string => {
  switch (command.command) {
    case 'ShowText':
      return `Show text: ${command.face ? `${command.face}: ` : ''}${command.text || '(empty)'}`
    case 'TransferPlayer': {
      const map = names.maps.find((candidate) => candidate.id === command.mapId)
      return `Transfer player to ${map?.name ?? `map ${command.mapId}`} (${command.x}, ${command.y})`
    }
    case 'SetSwitch':
      return `Turn ${named('switch', command.switchId, names.switches[command.switchId])} ${command.value ? 'on' : 'off'}`
    case 'SetVariable':
      return `${named('Variable', command.variableId, names.variables[command.variableId])}: ${command.operation} ${command.value}`
    case 'Wait':
      return `Wait ${command.frames} frames`
    case 'ConditionalBranch':
      return `If ${describeCondition(command.condition, names)}`
    case 'Choices':
      return `Choices: ${command.text ? `${command.text} ` : ''}${command.options.map((option) => option.text || '(empty)').join(' / ')}`
    case 'StartBattle':
      return `Battle: ${command.enemyIds.map((id) => recordName(names.enemies, 'enemy', id)).join(', ')}`
    case 'ChangeItems':
      return `${humanize(command.operation)} ${command.count} × ${recordName(names.items, 'item', command.itemId)}`
    case 'ChangeGold':
      return `${humanize(command.operation)} ${command.amount} gold`
    case 'ChangeParty': {
      const actor = recordName(names.actors, 'actor', command.actorId)
      return command.operation === 'add' ? `${actor} joins the party` : `${actor} leaves the party`
    }
    case 'Heal': {
      const who =
        command.actorId === undefined
          ? 'the party'
          : recordName(names.actors, 'actor', command.actorId)
      const what = command.restore === 'all' ? 'HP and MP' : command.restore.toUpperCase()
      return `Heal ${who}: ${command.amount === undefined ? 'all' : command.amount} ${what}`
    }
    default: {
      // Sounds, and any command added later: its name and what is filled in.
      const { command: name, ...fields } = command
      const details = Object.entries(fields).flatMap(([field, value]) => {
        if (typeof value === 'string') return [value || '(none)']
        return typeof value === 'object' ? [] : [`${field} ${String(value)}`]
      })
      return `${humanize(name)}: ${details.join(', ')}`
    }
  }
}

/** Every value stored under `field` anywhere inside `value` (the switch ids of all events, say). */
export const collectIds = (value: unknown, field: 'switchId' | 'variableId'): readonly number[] => {
  if (Array.isArray(value)) return value.flatMap((item) => collectIds(item, field))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([name, inner]) =>
    name === field && typeof inner === 'number' ? [inner] : collectIds(inner, field),
  )
}

/** The ids that mean something in a project: named, or used by an event. Sorted. */
export const knownIds = (
  names: Readonly<Record<string, string>>,
  used: readonly number[],
): readonly number[] =>
  [...new Set([...Object.keys(names).map(Number), ...used])]
    .filter((id) => Number.isInteger(id) && id > 0)
    .toSorted((a, b) => a - b)

export const nextFreeId = (known: readonly number[]): number => Math.max(0, ...known) + 1

/** Gives an id a name, or takes the name away when it is blank. */
export const withName = (
  names: Readonly<Record<string, string>>,
  id: number,
  name: string,
): Record<string, string> => setField({ ...names }, String(id), name.trim() ? name : undefined)

/** Where a problem is, counted from 1 as the dialog shows it: `Page 1, command 2, text`. */
export const describeProblem = (issue: {
  readonly path: readonly PropertyKey[]
  readonly message: string
}): string => {
  const SINGULAR: Readonly<Record<string, string>> = {
    pages: 'page',
    commands: 'command',
    conditions: 'condition',
    options: 'option',
    enemyIds: 'enemy',
  }
  const place = issue.path.reduce<readonly string[]>((parts, step) => {
    if (typeof step !== 'number')
      return [...parts, SINGULAR[String(step)] ?? humanize(String(step)).toLowerCase()]
    const last = parts.at(-1) ?? ''
    return [...parts.slice(0, -1), `${last} ${step + 1}`]
  }, [])
  const text = place.join(', ')
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}: ${issue.message}` : issue.message
}
