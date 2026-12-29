import { EventCommandSchema, MapEventSchema, createEmptyMap } from '@rpgstudio/core'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  COMMAND_NAMES,
  type Names,
  audioTier,
  blankCommand,
  branchesOf,
  blankCondition,
  collectIds,
  commandFields,
  describeCommand,
  describeProblem,
  formFields,
  humanize,
  knownIds,
  removeOption,
  setField,
  withName,
} from '../src/components/events/schemaForm'

const map = createEmptyMap({ id: 4, name: 'Cave', width: 5, height: 5 })
const names: Names = {
  switches: { 1: 'Met king' },
  variables: {},
  maps: [map],
  items: [{ id: 3, name: 'Potion' }],
  actors: [{ id: 1, name: 'Hero' }],
  enemies: [{ id: 1, name: 'Bat' }],
}

describe('forms from the event schemas', () => {
  it('reads limits, defaults and optional fields, and skips the literal', () => {
    const schema = z.strictObject({
      command: z.literal('New'),
      count: z.int().min(2).max(9),
      total: z.int(),
      loud: z.int().max(10).default(5),
      side: z.enum(['left', 'right']).optional(),
      extra: z.array(z.string()),
    })
    expect(formFields(schema)).toMatchObject([
      { field: 'count', kind: 'number', min: 2, max: 9, omittable: false },
      { field: 'total', kind: 'number', min: undefined, max: undefined },
      { field: 'loud', max: 10, fallback: 5, omittable: false },
      { field: 'side', kind: 'enum', options: ['left', 'right'], omittable: true },
      { field: 'extra', kind: 'json' },
    ])
  })

  it('offers every command, with valid defaults for all but what the author must supply', () => {
    const invalid = COMMAND_NAMES.filter(
      (name) => !EventCommandSchema.safeParse(blankCommand(name, map, names)).success,
    )
    expect(invalid).toEqual(['ShowText', 'PlaySE', 'PlayBGM', 'PlayBGS', 'PlayME'])
    expect(COMMAND_NAMES).toContain('ConditionalBranch')
    expect(blankCommand('TransferPlayer', map, names)).toEqual({
      command: 'TransferPlayer',
      mapId: 4,
      x: 0,
      y: 0,
    })
    expect(commandFields(blankCommand('Wait', map, names))).toMatchObject([{ min: 1, max: 36_000 }])
  })

  it('makes blank conditions of either type', () => {
    expect(blankCondition('switch', names)).toEqual({ type: 'switch', switchId: 1, equals: true })
    expect(blankCondition('variable', names)).toMatchObject({ comparator: '==', value: 0 })
  })

  it('takes a field out rather than storing undefined', () => {
    expect(Object.keys(setField({ a: 1, b: 2 }, 'b', undefined))).toEqual(['a'])
  })
})

describe('wording', () => {
  it('turns schema names into labels', () => {
    expect(['TransferPlayer', 'frameWidth', 'PlaySE', 'PlayBGM'].map(humanize)).toEqual([
      'Transfer player',
      'Frame width',
      'Play sound effect',
      'Play music',
    ])
    expect(audioTier('PlayBGS')).toBe('bgs')
    expect(audioTier('ShowText')).toBeUndefined()
  })

  it('sums commands up with names', () => {
    expect(describeCommand({ command: 'SetSwitch', switchId: 1, value: true }, names)).toBe(
      'Turn switch 1 (Met king) on',
    )
    expect(describeCommand(blankCommand('TransferPlayer', map, names), names)).toBe(
      'Transfer player to Cave (0, 0)',
    )
    expect(describeCommand(blankCommand('PlaySE', map, names), names)).toBe(
      'Play sound effect: (none), volume 90, pitch 100',
    )
  })

  it('says where a problem is, inside branches too', () => {
    const parsed = MapEventSchema.safeParse({
      id: 1,
      x: 0,
      y: 0,
      pages: [
        {
          commands: [
            {
              command: 'ConditionalBranch',
              condition: blankCondition('switch', names),
              then: [{ command: 'ShowText', text: '' }],
            },
          ],
        },
      ],
    })
    expect(parsed.error?.issues.map(describeProblem)[0]).toMatch(
      /^Page 1, command 1, then 1, text: /,
    )
  })
})

describe('items, gold, party and choices', () => {
  const parse = (command: object) => EventCommandSchema.parse(command)

  it('starts with a record that exists', () => {
    expect(blankCommand('ChangeItems', map, names)).toEqual({
      command: 'ChangeItems',
      operation: 'give',
      itemId: 3,
      count: 1,
    })
    expect(blankCondition('item', names)).toEqual({ type: 'item', itemId: 3, count: 1 })
    expect(blankCommand('Heal', map, names)).toEqual({ command: 'Heal', restore: 'all' })
  })

  it('sums them up in words', () => {
    const lines = [
      { command: 'ChangeItems', itemId: 3, count: 2 },
      { command: 'ChangeItems', operation: 'take', itemId: 9 },
      { command: 'ChangeGold', amount: 50 },
      { command: 'ChangeParty', actorId: 1 },
      { command: 'Heal' },
      { command: 'Heal', actorId: 1, restore: 'mp', amount: 5 },
      { command: 'Choices', text: 'Well?', options: [{ text: 'Yes' }, { text: 'No' }] },
      { command: 'ConditionalBranch', condition: { type: 'item', itemId: 3 }, then: [] },
      { command: 'ConditionalBranch', condition: { type: 'gold', amount: 10 }, then: [] },
    ].map((command) => describeCommand(parse(command), names))
    expect(lines).toEqual([
      'Give 2 × Potion',
      'Take 1 × item 9',
      'Give 50 gold',
      'Hero joins the party',
      'Heal the party: all HP and MP',
      'Heal Hero: 5 MP',
      'Choices: Well? Yes / No',
      'If the party has 1 × Potion',
      'If the party has 10 gold',
    ])
  })

  it('keeps the cancel button on its option when another is deleted', () => {
    const command = parse({
      command: 'Choices',
      cancelOption: 2,
      options: [{ text: 'a' }, { text: 'b' }, { text: 'c' }],
    })
    if (command.command !== 'Choices') throw new Error('not a question')
    expect([0, 1, 2].map((index) => removeOption(command, index).cancelOption)).toEqual([
      1,
      undefined,
      2,
    ])
  })
})

describe('switches and variables', () => {
  it('finds the ids used anywhere, in branches and conditions', () => {
    const branch = {
      ...blankCommand('ConditionalBranch', map, names),
      else: [{ command: 'SetSwitch', switchId: 8, value: false }],
    }
    expect(collectIds([{ pages: [{ commands: [branch] }] }], 'switchId')).toEqual([1, 8])
    expect(knownIds({ 3: 'Rain' }, [8, 1, 8, Number.NaN])).toEqual([1, 3, 8])
  })

  it('adds, changes and removes names', () => {
    expect(withName({ 1: 'a' }, 2, 'b')).toEqual({ 1: 'a', 2: 'b' })
    expect(withName({ 1: 'a', 2: 'b' }, 1, ' ')).toEqual({ 2: 'b' })
  })
})

describe('battles', () => {
  it('has a list for each end, and says that losing without one is game over', () => {
    const battle = blankCommand('StartBattle', map, names)
    expect(battle).toMatchObject({ enemyIds: [1], canFlee: true })
    expect(describeCommand(battle, names)).toBe('Battle: Bat')
    expect(branchesOf(battle).map(({ label }) => label)).toEqual([
      'When won',
      'When lost (empty: game over)',
      'When fled',
    ])
    const [, lose] = branchesOf(battle)
    const answered = lose?.replace([{ command: 'Wait', frames: 1 }])
    expect(answered && branchesOf(answered)[1]?.label).toBe('When lost')
  })

  it('drops the list for fleeing when nobody can, unless it would hide commands', () => {
    const battle = EventCommandSchema.parse({
      command: 'StartBattle',
      enemyIds: [1],
      canFlee: false,
    })
    const keys = (command: typeof battle) => branchesOf(command).map(({ key }) => key)
    expect(keys(battle)).toEqual(['win', 'lose'])
    expect(keys({ ...battle, flee: [{ command: 'Wait', frames: 1 }] } as typeof battle)).toEqual([
      'win',
      'lose',
      'flee',
    ])
  })
})
