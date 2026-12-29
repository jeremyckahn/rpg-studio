import { EventCommandSchema, MapEventSchema, createEmptyMap } from '@rpgstudio/core'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  COMMAND_NAMES,
  type Names,
  audioTier,
  blankCommand,
  blankCondition,
  collectIds,
  commandFields,
  describeCommand,
  describeProblem,
  formFields,
  humanize,
  knownIds,
  setField,
  withName,
} from '../src/components/events/schemaForm'

const map = createEmptyMap({ id: 4, name: 'Cave', width: 5, height: 5 })
const names: Names = { switches: { 1: 'Met king' }, variables: {}, maps: [map] }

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
      (name) => !EventCommandSchema.safeParse(blankCommand(name, map)).success,
    )
    expect(invalid).toEqual(['ShowText', 'PlaySE', 'PlayBGM', 'PlayBGS', 'PlayME'])
    expect(COMMAND_NAMES).toContain('ConditionalBranch')
    expect(blankCommand('TransferPlayer', map)).toEqual({
      command: 'TransferPlayer',
      mapId: 4,
      x: 0,
      y: 0,
    })
    expect(commandFields(blankCommand('Wait', map))).toMatchObject([{ min: 1, max: 36_000 }])
  })

  it('makes blank conditions of either type', () => {
    expect(blankCondition('switch')).toEqual({ type: 'switch', switchId: 1, equals: true })
    expect(blankCondition('variable')).toMatchObject({ comparator: '==', value: 0 })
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
    expect(describeCommand(blankCommand('TransferPlayer', map), names)).toBe(
      'Transfer player to Cave (0, 0)',
    )
    expect(describeCommand(blankCommand('PlaySE', map), names)).toBe(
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
              condition: blankCondition('switch'),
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

describe('switches and variables', () => {
  it('finds the ids used anywhere, in branches and conditions', () => {
    const branch = {
      ...blankCommand('ConditionalBranch', map),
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
