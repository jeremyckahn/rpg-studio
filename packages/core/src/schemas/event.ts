import { z } from 'zod'

import { AssetPathSchema, DirectionSchema, IdSchema } from './common.ts'
import { EventTriggerKindSchema } from './components.ts'

/**
 * Semantic event commands. This is the representation AI agents and humans
 * write, e.g. `{ "command": "ShowText", "face": "Actor1", "text": "Hi" }`.
 * `events/compact.ts` translates to and from the compact runtime format.
 */

/** The most of one item, and the most gold, a party can carry. */
export const MAX_ITEM_COUNT = 99
export const MAX_GOLD = 9_999_999

export const ConditionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('switch'),
    switchId: IdSchema,
    equals: z.boolean().default(true),
  }),
  z.strictObject({
    type: z.literal('variable'),
    variableId: IdSchema,
    comparator: z.enum(['==', '!=', '>', '>=', '<', '<=']),
    value: z.int(),
  }),
  /** The party carries at least `count` of the item. */
  z.strictObject({
    type: z.literal('item'),
    itemId: IdSchema,
    count: z.int().min(1).max(MAX_ITEM_COUNT).default(1),
  }),
  /** The party has at least `amount` gold. */
  z.strictObject({
    type: z.literal('gold'),
    amount: z.int().min(1).max(MAX_GOLD),
  }),
])
export type Condition = z.infer<typeof ConditionSchema>

const volume = z.int().min(0).max(100).default(90)
const pitch = z.int().min(50).max(150).default(100)

const audioCommand = <const C extends string>(command: C) =>
  z.strictObject({
    command: z.literal(command),
    name: z.string().min(1).max(128),
    volume,
    pitch,
  })

/** A branch without its two (recursive) command lists: the part a form can be derived from. */
export const ConditionalBranchHeadSchema = z.strictObject({
  command: z.literal('ConditionalBranch'),
  condition: ConditionSchema,
})

export const MIN_CHOICES = 2
export const MAX_CHOICES = 6

/** A question without its options, each of which holds a (recursive) command list. */
export const ChoicesHeadSchema = z.strictObject({
  command: z.literal('Choices'),
  face: z.string().max(128).optional(),
  /** Shown above the options. */
  text: z.string().max(2000).optional(),
  /** Which option (from 1) the cancel button picks. Without it, the player must choose. */
  cancelOption: z.int().min(1).max(MAX_CHOICES).optional(),
})

export const MAX_BATTLE_ENEMIES = 6

/** A battle without its three (recursive) command lists. */
export const StartBattleHeadSchema = z.strictObject({
  command: z.literal('StartBattle'),
  /** Who the party fights; the same enemy may come more than once. */
  enemyIds: z.array(IdSchema).min(1).max(MAX_BATTLE_ENEMIES),
  canFlee: z.boolean().default(true),
})

const ChoiceTextSchema = z.string().min(1).max(64)

/** Every command that holds no other commands. The event editor builds its menu and forms from these options. */
export const LeafCommandSchema = z.discriminatedUnion('command', [
  z.strictObject({
    command: z.literal('ShowText'),
    face: z.string().max(128).optional(),
    text: z.string().min(1).max(2000),
  }),
  z.strictObject({
    command: z.literal('TransferPlayer'),
    mapId: IdSchema,
    x: z.int().min(0),
    y: z.int().min(0),
    direction: DirectionSchema.optional(),
  }),
  z.strictObject({
    command: z.literal('SetSwitch'),
    switchId: IdSchema,
    value: z.boolean(),
  }),
  z.strictObject({
    command: z.literal('SetVariable'),
    variableId: IdSchema,
    operation: z.enum(['set', 'add', 'subtract', 'multiply']).default('set'),
    value: z.int(),
  }),
  audioCommand('PlaySE'),
  audioCommand('PlayBGM'),
  audioCommand('PlayBGS'),
  audioCommand('PlayME'),
  z.strictObject({
    command: z.literal('Wait'),
    frames: z.int().min(1).max(36_000),
  }),
  z.strictObject({
    command: z.literal('ChangeItems'),
    operation: z.enum(['give', 'take']).default('give'),
    itemId: IdSchema,
    count: z.int().min(1).max(MAX_ITEM_COUNT).default(1),
  }),
  z.strictObject({
    command: z.literal('ChangeGold'),
    operation: z.enum(['give', 'take']).default('give'),
    amount: z.int().min(1).max(MAX_GOLD),
  }),
  z.strictObject({
    command: z.literal('ChangeParty'),
    operation: z.enum(['add', 'remove']).default('add'),
    actorId: IdSchema,
  }),
  z.strictObject({
    command: z.literal('Heal'),
    /** One party member; everyone when left out. */
    actorId: IdSchema.optional(),
    restore: z.enum(['all', 'hp', 'mp']).default('all'),
    /** How much; fully when left out. */
    amount: z.int().min(1).max(999_999).optional(),
  }),
])
export type LeafCommand = z.infer<typeof LeafCommandSchema>

/**
 * The recursive nodes. TypeScript's declaration emit cannot spell out a
 * recursive Zod schema (it elides the type after a few levels), so the types of
 * these nodes alone are written out; everything else is inferred, and the
 * annotation on `EventCommandSchema` makes the compiler verify the two agree.
 */
export type ConditionalBranchCommand = z.infer<typeof ConditionalBranchHeadSchema> & {
  then: EventCommand[]
  else: EventCommand[]
}
export interface ChoiceOption {
  text: string
  commands: EventCommand[]
}
export type ChoicesCommand = z.infer<typeof ChoicesHeadSchema> & { options: ChoiceOption[] }
export type StartBattleCommand = z.infer<typeof StartBattleHeadSchema> & {
  win: EventCommand[]
  /** An empty list means that losing is the end of the game. */
  lose: EventCommand[]
  flee: EventCommand[]
}
export type EventCommand =
  LeafCommand | ConditionalBranchCommand | ChoicesCommand | StartBattleCommand

const ConditionalBranchSchema = ConditionalBranchHeadSchema.extend({
  then: z.array(z.lazy((): z.ZodType<EventCommand> => EventCommandSchema)),
  else: z.array(z.lazy((): z.ZodType<EventCommand> => EventCommandSchema)).default([]),
})

const ChoicesSchema = ChoicesHeadSchema.extend({
  options: z
    .array(
      z.strictObject({
        text: ChoiceTextSchema,
        commands: z.array(z.lazy((): z.ZodType<EventCommand> => EventCommandSchema)).default([]),
      }),
    )
    .min(MIN_CHOICES)
    .max(MAX_CHOICES),
}).refine(({ cancelOption, options }) => (cancelOption ?? 1) <= options.length, {
  path: ['cancelOption'],
  error: 'There is no such option',
})

const StartBattleSchema = StartBattleHeadSchema.extend({
  win: z.array(z.lazy((): z.ZodType<EventCommand> => EventCommandSchema)).default([]),
  lose: z.array(z.lazy((): z.ZodType<EventCommand> => EventCommandSchema)).default([]),
  flee: z.array(z.lazy((): z.ZodType<EventCommand> => EventCommandSchema)).default([]),
})

export const EventCommandSchema: z.ZodType<EventCommand> = z.discriminatedUnion('command', [
  ...LeafCommandSchema.options,
  ConditionalBranchSchema,
  ChoicesSchema,
  StartBattleSchema,
])
export type EventCommandName = EventCommand['command']

export const EventGraphicSchema = z.strictObject({
  sheet: AssetPathSchema,
  frameWidth: z.int().min(1).max(512),
  frameHeight: z.int().min(1).max(512),
  frame: z.int().min(0),
})
export type EventGraphic = z.infer<typeof EventGraphicSchema>

export const EventPageSchema = z.strictObject({
  /** Every condition must hold for the page to be active. */
  conditions: z.array(ConditionSchema).default([]),
  trigger: EventTriggerKindSchema.default('action'),
  graphic: EventGraphicSchema.nullable().default(null),
  /** Solid events block movement. */
  solid: z.boolean().default(true),
  commands: z.array(EventCommandSchema).default([]),
})
export type EventPage = z.infer<typeof EventPageSchema>

export const MapEventSchema = z.strictObject({
  id: IdSchema,
  name: z.string().max(64).default(''),
  x: z.int().min(0),
  y: z.int().min(0),
  pages: z.array(EventPageSchema).min(1).max(32),
})
export type MapEvent = z.infer<typeof MapEventSchema>
