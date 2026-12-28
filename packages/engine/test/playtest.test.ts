import {
  type EventCommand,
  type Project,
  ProjectSchema,
  createStarterProject,
} from '@rpgstudio/core'
import { describe, expect, it } from 'vitest'

import { PlaytestStepSchema, type PlaytestStepInput, runPlaytest } from '../src'
import { mapFromAscii } from './fixtures'

const event = (
  id: number,
  x: number,
  y: number,
  commands: readonly EventCommand[],
  page: Record<string, unknown> = {},
) => ({ id, name: `Event ${id}`, x, y, pages: [{ commands, ...page }] })

/** A room with a talking guard, a touch door to a second map, and a walled-off corner. */
const project = (events: readonly unknown[] = []): Project => {
  const starter = createStarterProject('Playtest')
  return ProjectSchema.parse({
    ...starter,
    meta: { ...starter.meta, startX: 0, startY: 0, switchNames: { 1: 'Met guard' } },
    maps: [
      mapFromAscii(1, ['......', '......', '....##', '....#.'], {
        name: 'Hall',
        bgm: { name: 'hall' },
        events: [
          event(1, 3, 1, [
            { command: 'ShowText', text: 'Halt!' },
            { command: 'ShowText', text: 'Oh, it is you.' },
            { command: 'SetSwitch', switchId: 1, value: true },
            { command: 'SetVariable', variableId: 2, operation: 'add', value: 5 },
            { command: 'PlaySE', name: 'chime', volume: 90, pitch: 100 },
          ]),
          event(2, 0, 3, [{ command: 'TransferPlayer', mapId: 2, x: 1, y: 1 }], {
            trigger: 'touch',
            solid: false,
          }),
          ...events,
        ],
      }),
      mapFromAscii(2, ['...', '...'], { name: 'Garden' }),
    ],
  })
}

const steps = (...inputs: readonly PlaytestStepInput[]) =>
  inputs.map((step) => PlaytestStepSchema.parse(step))

describe('runPlaytest', () => {
  it('plays a conversation and a map change and tells what happened, in order', () => {
    const report = runPlaytest(
      project(),
      steps(
        { do: 'interact', eventId: 1 },
        { do: 'expect', eventRunning: true, message: 'Halt' },
        { do: 'finishEvent' },
        { do: 'expect', switches: { 1: true }, variables: { 2: 5 }, eventRunning: false },
        { do: 'interact', eventId: 2 },
        { do: 'expect', mapId: 2, x: 1, y: 1 },
      ),
    )
    expect(report.problem).toBeUndefined()
    expect(report).toMatchObject({ passed: true, stepsRun: 6 })
    expect(report.transcript).toEqual([
      'Starts on map 1 "Hall"',
      'BGM plays: hall',
      'Event 1 "Event 1" starts',
      'Message: Halt!',
      'Message: Oh, it is you.',
      'Switch 1 "Met guard" turns on',
      'Variable 2 becomes 5',
      'SE plays: chime',
      'Event 2 "Event 2" starts',
      'Enters map 2 "Garden"',
    ])
    expect(report.end).toMatchObject({ mapName: 'Garden', switchesOn: [1], eventRunning: false })
  })

  it('stops at the first step that fails and says why', () => {
    const cases: readonly (readonly [PlaytestStepInput, RegExp])[] = [
      [{ do: 'walkTo', x: 5, y: 3 }, /Step 1 \(walkTo\): there is no free route to \(5, 3\)/],
      [{ do: 'interact', eventId: 9 }, /has no event 9/],
      [{ do: 'move', direction: 'up' }, /blocked/],
      [{ do: 'expect', mapId: 2, switches: { 1: true } }, /the map is 1, not 2; switch 1 is off/],
      [{ do: 'expect', message: 'Hello' }, /no message so far contains "Hello"/],
    ]
    cases.forEach(([step, problem]) => {
      const report = runPlaytest(project(), steps(step, { do: 'wait', ticks: 1 }))
      expect(report.passed, step.do).toBe(false)
      expect(report.problem).toMatch(problem)
      expect(report.stepsRun).toBe(1)
    })
  })

  it('refuses to walk while an event has control', () => {
    const report = runPlaytest(
      project(),
      steps({ do: 'interact', eventId: 1 }, { do: 'walkTo', x: 0, y: 0 }),
    )
    expect(report.problem).toMatch(/finishEvent first/)
  })

  it('reports an event that never ends instead of hanging', () => {
    const stuck = event(3, 5, 0, [{ command: 'Wait', frames: 30_000 }], { trigger: 'autorun' })
    const report = runPlaytest(project([stuck]), steps({ do: 'finishEvent' }))
    expect(report.problem).toMatch(/still running after a minute/)
  })

  it('starts anywhere, with any switches and variables, through the engine’s own checks', () => {
    const setup = { mapId: 2, x: 2, y: 0, switches: { 1: true }, variables: { 2: 9 } }
    const report = runPlaytest(
      project(),
      steps({ do: 'expect', mapId: 2, x: 2, y: 0, switches: { 1: true }, variables: { 2: 9 } }),
      setup,
    )
    expect(report.passed).toBe(true)
    expect(runPlaytest(project(), [], { mapId: 7 }).problem).toMatch(/map 7, which does not exist/)
    expect(runPlaytest(project(), [], { x: 50 }).problem).toMatch(/outside the map/)
  })

  it('explains events that cannot be used', () => {
    const hidden = event(3, 5, 0, [], { conditions: [{ type: 'switch', switchId: 4 }] })
    const parallel = event(4, 5, 1, [{ command: 'Wait', frames: 5 }], { trigger: 'parallel' })
    const world = project([hidden, parallel])
    expect(runPlaytest(world, steps({ do: 'interact', eventId: 3 })).problem).toMatch(
      /no active page/,
    )
    expect(runPlaytest(world, steps({ do: 'interact', eventId: 4 })).problem).toMatch(/by itself/)
  })
})
