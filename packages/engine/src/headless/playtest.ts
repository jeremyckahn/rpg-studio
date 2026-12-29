import {
  type Direction,
  type Point,
  type Project,
  DIRECTIONS,
  DirectionSchema,
  IdSchema,
  directionBetween,
  isSolidCell,
  pointsEqual,
  stepTile,
} from '@rpgstudio/core'
import { z } from 'zod'

import { NO_INPUT, TICKS_PER_SECOND } from '../game/types.ts'
import { TACTICS } from './fight.ts'
import { type HeadlessGame, createHeadlessGame } from './harness.ts'

const Cell = z.int().min(0)
const IdKey = z.string().regex(/^[1-9]\d*$/, { error: 'Expected an id' })
const ItemCounts = z.record(IdKey, z.int().min(0)).describe('Item id to how many')

export const PlaytestSetupSchema = z
  .strictObject({
    mapId: IdSchema.optional(),
    x: Cell.optional(),
    y: Cell.optional(),
    direction: DirectionSchema.optional(),
    switches: z.record(IdKey, z.boolean()).optional(),
    variables: z.record(IdKey, z.int()).optional(),
    items: ItemCounts.optional(),
    gold: z.int().min(0).optional(),
  })
  .describe('Where to begin instead of the start of the game, to test one part of it')
export type PlaytestSetup = z.infer<typeof PlaytestSetupSchema>

export const PlaytestStepSchema = z.discriminatedUnion('do', [
  z
    .strictObject({ do: z.literal('walkTo'), x: Cell, y: Cell })
    .describe('Walks the shortest free route'),
  z
    .strictObject({ do: z.literal('interact'), eventId: IdSchema })
    .describe('Walks to an event on this map and uses it (confirm, touch or step on it)'),
  z.strictObject({
    do: z.literal('move'),
    direction: DirectionSchema,
    tiles: z.int().min(1).max(100).default(1),
  }),
  z.strictObject({ do: z.literal('confirm') }).describe('Presses the action button once'),
  z
    .strictObject({ do: z.literal('finishEvent') })
    .describe('Presses confirm through every message until the running event ends'),
  z
    .strictObject({ do: z.literal('choose'), option: z.string().min(1) })
    .describe(
      'Confirms messages until the event asks a question, then picks the option with this text',
    ),
  z
    .strictObject({
      do: z.literal('fight'),
      tactic: z.enum(TACTICS).default('attack'),
      result: z.enum(['win', 'lose', 'flee']).optional(),
    })
    .describe(
      'Confirms messages until a battle starts, then plays it to the end by one rule: attack, skills (the strongest that MP allows), defend (to lose on purpose) or flee. Fails unless it ends with result',
    ),
  z.strictObject({
    do: z.literal('wait'),
    ticks: z
      .int()
      .min(1)
      .max(60 * TICKS_PER_SECOND)
      .describe('60 ticks are one second'),
  }),
  z
    .strictObject({
      do: z.literal('expect'),
      mapId: IdSchema.optional(),
      x: Cell.optional(),
      y: Cell.optional(),
      switches: z.record(IdKey, z.boolean()).optional(),
      variables: z.record(IdKey, z.int()).optional(),
      items: ItemCounts.optional(),
      gold: z.int().min(0).optional(),
      levels: z.record(IdKey, z.int().min(1)).optional().describe('Actor id to level'),
      party: z.array(IdSchema).optional().describe('Exactly these actor ids, the leader first'),
      message: z.string().min(1).optional().describe('Text some message so far must contain'),
      eventRunning: z.boolean().optional(),
    })
    .describe('Fails the playtest unless all of this is true now'),
])
export type PlaytestStep = z.infer<typeof PlaytestStepSchema>
/** A step as written, before defaults are filled in. */
export type PlaytestStepInput = z.input<typeof PlaytestStepSchema>

export interface PlaytestReport {
  readonly passed: boolean
  /** Why it stopped, naming the step; absent when it passed. */
  readonly problem?: string
  readonly stepsRun: number
  /** What a player would have seen and heard, in order. */
  readonly transcript: readonly string[]
  readonly end: {
    readonly mapId: number
    readonly mapName: string
    readonly x: number
    readonly y: number
    readonly direction: Direction
    readonly eventRunning: boolean
    readonly message: string | null
    readonly switchesOn: readonly number[]
    readonly variables: Readonly<Record<number, number>>
    readonly items: Readonly<Record<number, number>>
    readonly gold: number
    readonly party: readonly number[]
    readonly seconds: number
  }
}

/** An event that shows no text and never ends is stuck; a minute is generous. */
const EVENT_LIMIT = 60 * TICKS_PER_SECOND
const MAX_TRANSCRIPT = 400

type Outcome = string | undefined

const listOptions = (options: readonly string[]): string =>
  options.map((option) => `"${option}"`).join(', ')

/** Ticks until the event in control ends, asks a question or starts a battle, pressing confirm at each message. */
const runEvent = (headless: HeadlessGame): Outcome => {
  const { game } = headless
  for (let ticks = 0; game.state.foreground && !game.state.choices && !game.state.battle; ticks++) {
    if (ticks > EVENT_LIMIT) return 'the event is still running after a minute; is it stuck?'
    // Alternate, because a press is one tick long and a held button does not count twice.
    game.tick({ direction: null, confirm: game.state.message !== null && ticks % 2 === 1 })
  }
  return undefined
}

const finishEvent = (headless: HeadlessGame): Outcome => {
  const stuck = runEvent(headless)
  const { choices, battle } = headless.game.state
  if (battle) return 'a battle has started; use fight first'
  return choices
    ? `the event asks to choose between ${listOptions(choices.options)}; use choose first`
    : stuck
}

const choose = (headless: HeadlessGame, option: string): Outcome => {
  const stuck = runEvent(headless)
  if (stuck !== undefined) return stuck
  const { choices, battle } = headless.game.state
  if (battle) return 'a battle has started; use fight first'
  if (!choices) return 'no event is asking anything'
  const index = choices.options.indexOf(option)
  if (index === -1) {
    return `there is no option "${option}"; there are ${listOptions(choices.options)}`
  }
  headless.choose(index)
  return undefined
}

const fightBattle = (
  headless: HeadlessGame,
  { tactic, result }: Extract<PlaytestStep, { do: 'fight' }>,
): Outcome => {
  const stuck = runEvent(headless)
  if (stuck !== undefined) return stuck
  if (!headless.game.state.battle) return 'no battle starts'
  const ended = headless.fight(tactic)
  if (ended === null) return 'the battle is still on after ten minutes; can anybody win it?'
  return result === undefined || result === ended
    ? undefined
    : `the battle ended with ${ended}, not ${result}`
}

const describeWalk = (headless: HeadlessGame, to: Point, reason: string | undefined): string =>
  reason === 'event'
    ? `an event started on the way to (${to.x}, ${to.y})`
    : reason === 'timeout'
      ? `(${to.x}, ${to.y}) was not reached in a minute`
      : `there is no free route to (${to.x}, ${to.y}) on map ${headless.game.state.map.id}`

const interact = (headless: HeadlessGame, eventId: number): Outcome => {
  const { game } = headless
  const entity = [...game.world.with('eventId', 'position')].find((e) => e.eventId === eventId)
  if (!entity) return `map ${game.state.map.id} has no event ${eventId}`
  const trigger = entity.eventTrigger?.trigger
  if (!trigger) return `event ${eventId} has no active page now, so there is nothing to use`
  if (trigger !== 'action' && trigger !== 'touch') {
    return `event ${eventId} is ${trigger}; it runs by itself and cannot be used`
  }
  const at = entity.position

  let started = false
  const stop = game.bus.on('eventStarted', (event) => {
    if (event.eventId === eventId) started = true
  })
  try {
    if (!entity.collision?.solid) {
      const walk = headless.walkTo(at)
      if (!started && !walk.reached) return describeWalk(headless, at, walk.reason)
      if (!started && trigger === 'action') headless.pressConfirm()
      // A touch event starts on the tick after the step that reached it.
      if (!started) game.tick(NO_INPUT)
      return started ? undefined : `event ${eventId} did not start when the player stood on it`
    }

    const { map, player } = game.state
    const beside = DIRECTIONS.map((direction) => stepTile(at, direction))
      .filter((cell) => !isSolidCell(map, cell))
      .toSorted((a, b) => {
        const far = (cell: Point): number =>
          Math.abs(cell.x - (player.position?.x ?? 0)) +
          Math.abs(cell.y - (player.position?.y ?? 0))
        return far(a) - far(b)
      })
    const reached = beside.find((cell) => {
      if (game.state.foreground) return false
      return headless.walkTo(cell).reached
    })
    if (started) return undefined
    if (game.state.foreground) return `another event started on the way to event ${eventId}`
    if (!reached) return `no cell next to event ${eventId} can be reached`
    // Turn to face it. The event blocks the way, so the player turns without moving.
    const facing = directionBetween(reached, at)
    if (facing) headless.hold(facing, 1)
    if (!started && trigger === 'action') headless.pressConfirm()
    if (!started) game.tick(NO_INPUT)
    return started ? undefined : `event ${eventId} did not start`
  } finally {
    stop()
  }
}

const same = (left: unknown, right: unknown): boolean => left === right

const check = (
  headless: HeadlessGame,
  step: Extract<PlaytestStep, { do: 'expect' }>,
  shown: readonly string[],
): Outcome => {
  const now = headless.game.snapshot()
  const problems = [
    ...(step.mapId === undefined || same(step.mapId, now.mapId)
      ? []
      : [`the map is ${now.mapId}, not ${step.mapId}`]),
    ...(step.x === undefined || same(step.x, now.player.x)
      ? []
      : [`x is ${now.player.x}, not ${step.x}`]),
    ...(step.y === undefined || same(step.y, now.player.y)
      ? []
      : [`y is ${now.player.y}, not ${step.y}`]),
    ...Object.entries(step.switches ?? {}).flatMap(([id, wanted]) => {
      const value = now.switches[Number(id)] ?? false
      return value === wanted ? [] : [`switch ${id} is ${value ? 'on' : 'off'}`]
    }),
    ...Object.entries(step.variables ?? {}).flatMap(([id, wanted]) => {
      const value = now.variables[Number(id)] ?? 0
      return value === wanted ? [] : [`variable ${id} is ${value}, not ${wanted}`]
    }),
    ...Object.entries(step.items ?? {}).flatMap(([id, wanted]) => {
      const count = now.items[Number(id)] ?? 0
      return count === wanted ? [] : [`the party has ${count} of item ${id}, not ${wanted}`]
    }),
    ...(step.gold === undefined || same(step.gold, now.gold)
      ? []
      : [`gold is ${now.gold}, not ${step.gold}`]),
    ...Object.entries(step.levels ?? {}).flatMap(([id, wanted]) => {
      const level = headless.game.state.party.find((row) => row.actorId === Number(id))?.level
      return level === wanted ? [] : [`actor ${id} is at level ${level ?? 'none'}, not ${wanted}`]
    }),
    ...(step.party === undefined || step.party.join() === now.party.join()
      ? []
      : [`the party is ${now.party.join(', ')}, not ${step.party.join(', ')}`]),
    ...(step.message === undefined || shown.some((text) => text.includes(step.message ?? ''))
      ? []
      : [`no message so far contains "${step.message}"`]),
    ...(step.eventRunning === undefined || step.eventRunning === now.eventRunning
      ? []
      : [now.eventRunning ? 'an event is running' : 'no event is running']),
  ]
  return problems.length > 0 ? problems.join('; ') : undefined
}

/** Applies the setup by restoring an edited save, so it goes through the engine's own checks. */
const applySetup = (headless: HeadlessGame, setup: PlaytestSetup): Outcome => {
  const { game } = headless
  const { map } = game.state
  const save = game.serialize()
  const mapId = setup.mapId ?? map.id
  const restored = game.restore({
    ...save,
    mapId,
    entities: mapId === map.id ? save.entities : [],
    player: {
      x: setup.x ?? save.player.x,
      y: setup.y ?? save.player.y,
      direction: setup.direction ?? save.player.direction,
    },
    switches: { ...save.switches, ...setup.switches },
    variables: { ...save.variables, ...setup.variables },
    inventory: Object.fromEntries(
      Object.entries({ ...save.inventory, ...setup.items }).filter(([, count]) => count > 0),
    ),
    gold: setup.gold ?? save.gold,
  })
  return restored.success ? undefined : restored.error
}

/**
 * Plays a script against the real game rules without a screen and reports what happened, so
 * that whoever built the game (the AI assistant above all) can tell whether it works. Project
 * plugins are not loaded. Stops at the first step that cannot be done.
 */
export const runPlaytest = (
  project: Project,
  steps: readonly PlaytestStep[],
  setup: PlaytestSetup = {},
): PlaytestReport => {
  const headless = createHeadlessGame(project)
  const { game, audio } = headless
  const mapName = (id: number): string => project.maps.find((map) => map.id === id)?.name ?? '?'
  const label = (names: Readonly<Record<string, string>>, id: number): string =>
    names[id] ? `${id} "${names[id]}"` : String(id)

  const problem = applySetup(headless, setup)
  let transcript: readonly string[] = []
  const note = (line: string): void => {
    transcript = [...transcript, line]
  }
  let heard = 0
  /** Cues are recorded by the harness; copy the new ones in where they happened. */
  const noteAudio = (): void => {
    const calls = audio.calls()
    calls.slice(heard).forEach(({ action, tier, cue }) => {
      note(action === 'play' ? `${tier.toUpperCase()} plays: ${cue?.name ?? '?'}` : `${tier} stops`)
    })
    heard = calls.length
  }

  note(`Starts on map ${game.state.map.id} "${mapName(game.state.map.id)}"`)
  noteAudio()
  game.bus.on('message', ({ face, text }) => {
    noteAudio()
    note(`Message${face ? ` (${face})` : ''}: ${text}`)
  })
  game.bus.on('mapLoaded', ({ mapId }) => {
    note(`Enters map ${mapId} "${mapName(mapId)}"`)
  })
  game.bus.on('eventStarted', ({ eventId }) => {
    const event = game.state.map.events.find((candidate) => candidate.id === eventId)
    note(`Event ${eventId ?? '?'}${event?.name ? ` "${event.name}"` : ''} starts`)
  })
  game.bus.on('switchChanged', ({ switchId, value }) => {
    note(`Switch ${label(project.meta.switchNames, switchId)} turns ${value ? 'on' : 'off'}`)
  })
  game.bus.on('variableChanged', ({ variableId, value }) => {
    note(`Variable ${label(project.meta.variableNames, variableId)} becomes ${value}`)
  })

  const nameOf = (table: 'items' | 'actors', id: number): string =>
    `${id} "${project.database[table].find((row) => row.id === id)?.name ?? '?'}"`
  let asked: readonly string[] = []
  game.bus.on('choices', ({ face, text, options }) => {
    noteAudio()
    asked = options
    note(`Question${face ? ` (${face})` : ''}: ${text ? `${text} ` : ''}[${options.join(' / ')}]`)
  })
  game.bus.on('choicesClosed', ({ index }) => {
    note(`Chooses: ${asked[index] ?? '?'}`)
  })
  game.bus.on('itemsChanged', ({ itemId, count }) => {
    note(`Item ${nameOf('items', itemId)}: now ${count}`)
  })
  game.bus.on('goldChanged', ({ gold }) => {
    note(`Gold: now ${gold}`)
  })
  game.bus.on('partyChanged', ({ actorIds }) => {
    note(`Party: ${actorIds.map((id) => nameOf('actors', id)).join(', ')}`)
  })

  game.bus.on('battleStarted', ({ party, enemies }) => {
    noteAudio()
    const names = (side: typeof party): string => side.map(({ name }) => name).join(', ')
    note(`Battle: ${names(party)} against ${names(enemies)}`)
  })
  game.bus.on('battleMessage', ({ text }) => {
    note(`  ${text}`)
  })
  game.bus.on('battleEnded', ({ result }) => {
    const left = game.state.party.map(
      (member) =>
        `${nameOf('actors', member.actorId)} level ${member.level}, ${member.hp} HP, ${member.mp} MP`,
    )
    note(`Battle ends: ${result}. ${left.join('; ')}`)
  })
  game.bus.on('gameOver', () => {
    note('Game over: the game starts again from the beginning')
  })

  const run = (step: PlaytestStep): Outcome => {
    switch (step.do) {
      case 'walkTo': {
        if (game.state.foreground) return 'an event is running; use finishEvent first'
        const walk = headless.walkTo(step)
        return walk.reached ? undefined : describeWalk(headless, step, walk.reason)
      }
      case 'interact':
        if (game.state.foreground) return 'an event is running; use finishEvent first'
        return interact(headless, step.eventId)
      case 'move': {
        for (let moved = 0; moved < step.tiles; moved++) {
          if (game.state.foreground) return 'an event is running; use finishEvent first'
          const from = game.snapshot().player
          const map = game.state.map.id
          headless.step(step.direction)
          const to = game.snapshot().player
          const blocked = map === game.state.map.id && pointsEqual(from, to)
          if (blocked && !game.state.foreground)
            return `the way ${step.direction} from (${to.x}, ${to.y}) is blocked`
        }
        return undefined
      }
      case 'confirm':
        headless.pressConfirm()
        return undefined
      case 'finishEvent':
        return finishEvent(headless)
      case 'choose':
        return choose(headless, step.option)
      case 'fight':
        return fightBattle(headless, step)
      case 'wait':
        headless.simulateTicks(step.ticks)
        return undefined
      case 'expect':
        return check(
          headless,
          step,
          headless.messages().map((message) => message.text),
        )
    }
  }

  // An autorun event takes control on the first tick; let it, so that steps see it.
  headless.simulateTicks(1)
  let failure = problem === undefined ? undefined : `The setup was refused: ${problem}`
  let stepsRun = 0
  for (const [index, step] of steps.entries()) {
    if (failure !== undefined) break
    let outcome: Outcome
    try {
      outcome = run(step)
    } catch (error) {
      // The engine throws for impossible transfers and the like; that is a finding, not a crash.
      outcome = error instanceof Error ? error.message : String(error)
    }
    noteAudio()
    stepsRun = index + 1
    if (outcome !== undefined) failure = `Step ${index + 1} (${step.do}): ${outcome}`
  }

  const end = game.snapshot()
  const omitted = transcript.length - MAX_TRANSCRIPT
  return {
    passed: failure === undefined,
    ...(failure === undefined ? {} : { problem: failure }),
    stepsRun,
    transcript:
      omitted > 0
        ? [...transcript.slice(0, MAX_TRANSCRIPT), `… and ${omitted} more lines`]
        : transcript,
    end: {
      mapId: end.mapId,
      mapName: mapName(end.mapId),
      x: end.player.x,
      y: end.player.y,
      direction: end.player.direction,
      eventRunning: end.eventRunning,
      message: end.message,
      switchesOn: Object.entries(end.switches).flatMap(([id, on]) => (on ? [Number(id)] : [])),
      variables: end.variables,
      items: end.items,
      gold: end.gold,
      party: end.party,
      seconds: Math.round(end.tick / TICKS_PER_SECOND),
    },
  }
}
