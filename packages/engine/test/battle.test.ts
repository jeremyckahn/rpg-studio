/* eslint-disable functional/immutable-data -- the simulation state is mutable by design; tests put it where they need it */
import { EventCommandSchema, ProjectSchema, createRng } from '@rpgstudio/core'
import { describe, expect, it } from 'vitest'

import {
  type BattleResult,
  PlaytestStepSchema,
  type PlaytestStepInput,
  createHeadlessGame,
  experienceToNext,
  fleeChance,
  runPlaytest,
  strike,
} from '../src'
import { buildProject, mapFromAscii, page, text } from './fixtures'

const stats = (values: Readonly<Record<string, number>> = {}) => ({
  maxHp: 100,
  maxMp: 20,
  attack: 10,
  defense: 5,
  magic: 5,
  speed: 10,
  luck: 0,
  ...values,
})
const NO_GROWTH = { maxHp: 0, maxMp: 0, attack: 0, defense: 0, magic: 0, speed: 0, luck: 0 }

const enemy = (id: number, name: string, values: object = {}, more: object = {}) => ({
  id,
  name,
  stats: stats({ maxHp: 30, attack: 5, speed: 5, ...values }),
  ...more,
})

const ENEMIES = [
  enemy(
    1,
    'Bat',
    {},
    {
      experience: 60,
      gold: 7,
      drops: [
        { itemId: 1, chance: 1 },
        { itemId: 2, chance: 0 },
      ],
    },
  ),
  enemy(2, 'Dragon', { maxHp: 9_999, attack: 999, speed: 99 }),
  enemy(3, 'Shaman', { attack: 0 }, { skillIds: [3] }),
  enemy(5, 'Bat', { maxHp: 60 }),
  enemy(4, 'Snail', { maxHp: 9_999, attack: 0, speed: 0 }),
]

const SKILLS = [
  { id: 1, name: 'Fire', mpCost: 8, target: 'enemy', effects: [{ type: 'damageHp', value: 40 }] },
  {
    id: 2,
    name: 'Blaze',
    mpCost: 6,
    target: 'allEnemies',
    effects: [{ type: 'damageHp', value: 40 }],
  },
  { id: 3, name: 'Mend', mpCost: 5, target: 'ally', effects: [{ type: 'recoverHp', value: 20 }] },
]

interface Options {
  readonly enemyIds?: readonly number[]
  readonly battle?: object
  readonly party?: readonly number[]
  readonly hero?: Readonly<Record<string, number>>
  readonly before?: readonly unknown[]
  readonly seed?: number
}

/** The player faces an event that starts a battle; every end sets its own switch. */
const project = ({
  enemyIds = [1],
  battle = {},
  party = [1],
  hero = {},
  before = [],
}: Options = {}) => {
  const base = buildProject({
    meta: { startX: 1, startY: 2, startDirection: 'up', startGold: 50, startParty: [1] },
  })
  const commands = EventCommandSchema.array().parse([
    { command: 'SetSwitch', switchId: 9, value: true },
    ...before,
    {
      command: 'StartBattle',
      enemyIds,
      win: [{ command: 'SetSwitch', switchId: 1, value: true }],
      lose: [{ command: 'SetSwitch', switchId: 2, value: true }],
      flee: [{ command: 'SetSwitch', switchId: 3, value: true }],
      ...battle,
    },
    text('It is over.'),
  ])
  const [actor] = base.database.actors
  const [actorClass] = base.database.classes
  const [potion] = base.database.items
  if (!actor || !actorClass || !potion) throw new Error('the starter project changed')
  return ProjectSchema.parse({
    meta: { ...base.meta, startParty: party },
    maps: [
      mapFromAscii(1, ['.....', '.....', '.....'], {
        events: [{ id: 1, x: 1, y: 1, pages: [page(commands)] }],
      }),
    ],
    database: {
      ...base.database,
      actors: [
        { ...actor, name: 'Hero', classId: 1, initialLevel: 1, maxLevel: 5 },
        { ...actor, id: 2, name: 'Mage', classId: 2, initialLevel: 1 },
      ],
      classes: [
        {
          ...actorClass,
          id: 1,
          baseStats: stats(hero),
          growth: { ...NO_GROWTH, maxHp: 10 },
          learnings: [{ level: 2, skillId: 1 }],
        },
        {
          ...actorClass,
          id: 2,
          baseStats: stats({ speed: 1 }),
          growth: NO_GROWTH,
          learnings: [{ level: 1, skillId: 2 }],
        },
      ],
      items: [
        { ...potion, effects: [{ type: 'recoverHp', value: 30 }] },
        { ...potion, id: 2, name: 'Key', kind: 'key' },
      ],
      skills: SKILLS,
      enemies: ENEMIES,
    },
  })
}

const start = (options: Options = {}) => {
  const headless = createHeadlessGame(project(options), { seed: options.seed ?? 1 })
  headless.pressConfirm()
  return headless
}
type Headless = ReturnType<typeof start>

/** Confirms every line until a menu opens or the battle ends. Returns the lines, from the one on show. */
const read = (headless: Headless): readonly string[] => {
  const { game } = headless
  const shown = game.state.battle?.state.message
  let lines: readonly string[] = shown ? [shown] : []
  const stop = game.bus.on('battleMessage', ({ text: line }) => {
    lines = [...lines, line]
  })
  for (let tick = 0; tick < 500 && game.state.battle; tick++) {
    if (game.state.battle.state.menus.length > 0) break
    headless.pressConfirm()
  }
  stop()
  return lines
}
const battleOf = (headless: Headless) => headless.game.snapshot().battle
const switches = (headless: Headless) =>
  Object.entries(headless.game.snapshot().switches).flatMap(([id, on]) => (on ? [Number(id)] : []))

describe('the arithmetic of battles', () => {
  it('varies a blow by a tenth, and halves it when defended', () => {
    const rng = createRng(3)
    const blows = Array.from({ length: 300 }, () => strike(rng, 100, 0, false).damage)
    expect(Math.min(...blows)).toBeGreaterThanOrEqual(90)
    expect(Math.max(...blows)).toBeLessThanOrEqual(110)
    expect(new Set(blows).size).toBeGreaterThan(10)
    const open = strike(createRng(3), 1_000, 0, false).damage
    const defended = strike(createRng(3), 1_000, 0, true).damage
    expect(Math.abs(defended - open / 2)).toBeLessThanOrEqual(1)
  })

  it('never does less than 1 damage', () => {
    expect(strike(createRng(1), -50, 0, true).damage).toBe(1)
  })

  it('gives lucky fighters critical hits, but not always', () => {
    const rng = createRng(5)
    const share = (luck: number): number =>
      Array.from({ length: 1_000 }, () => strike(rng, 100, luck, false)).filter((b) => b.critical)
        .length / 1_000
    expect(share(0)).toBe(0)
    expect(share(9_999)).toBeGreaterThan(0.2)
    expect(share(9_999)).toBeLessThan(0.4)
  })

  it('makes flight easier for the fast, and with every try', () => {
    const slow = stats({ speed: 1 })
    const fast = stats({ speed: 50 })
    expect(fleeChance([slow], [slow], 0)).toBe(0.5)
    expect(fleeChance([fast], [slow], 0)).toBeGreaterThan(0.9)
    expect(fleeChance([slow], [fast], 0)).toBeLessThan(0.1 + 0.05)
    expect(fleeChance([slow], [fast], 5)).toBe(1)
  })

  it('asks for more experience at each level', () => {
    expect([1, 2, 10].map(experienceToNext)).toEqual([50, 100, 500])
  })
})

describe('a battle that is won', () => {
  it('gives experience, gold and drops, then runs the win branch and goes on', () => {
    const headless = start()
    expect(headless.fight('attack')).toBe<BattleResult>('win')
    const { gold, items } = headless.game.snapshot()
    expect(gold).toBe(57)
    expect(items).toEqual({ 1: 1 })
    expect(switches(headless)).toEqual([1, 9])
    expect(headless.game.state.message?.text).toBe('It is over.')
  })

  it('levels the party up, keeps the rest of the experience and teaches skills', () => {
    const headless = start({ hero: { attack: 500 } })
    let lines: readonly string[] = []
    headless.game.bus.on('battleMessage', ({ text: line }) => {
      lines = [...lines, line]
    })
    headless.fight('attack')
    const [hero] = headless.game.state.party
    expect(hero).toMatchObject({ level: 2, experience: 10 })
    // The 10 HP the level brings are there at once.
    expect(hero?.hp).toBe(110)
    expect(lines.slice(-3)).toEqual([
      'Victory! The party gains 60 experience, 7 gold, Potion.',
      'Hero reaches level 2!',
      'Hero learns Fire.',
    ])
  })

  it('stops growing at the highest level', () => {
    const headless = start({ enemyIds: [1, 1, 1, 1, 1, 1], hero: { attack: 500, maxHp: 9_999 } })
    const [hero] = headless.game.state.party
    if (!hero) throw new Error('no hero')
    hero.level = 4
    hero.experience = 199
    headless.fight('attack')
    expect(headless.game.state.party[0]).toMatchObject({ level: 5, experience: 0 })
  })

  it('brings fallen members back with 1 HP, keeping what the others have left', () => {
    const headless = start({ party: [1, 2], hero: { attack: 500 } })
    const mage = headless.game.state.battle?.state.party[1]
    if (!mage) throw new Error('no mage')
    mage.hp = 0
    expect(headless.fight('attack')).toBe('win')
    expect(headless.game.state.party.map((member) => member.hp > 1)).toEqual([true, false])
    expect(headless.game.state.party[1]?.hp).toBe(1)
  })
})

describe('a battle that is lost', () => {
  it('runs the lose branch with the whole party at 1 HP', () => {
    const headless = start({ enemyIds: [2], party: [1, 2] })
    expect(headless.fight('attack')).toBe('lose')
    expect(switches(headless)).toEqual([2, 9])
    expect(headless.game.state.party.map((member) => member.hp)).toEqual([1, 1])
    expect(headless.game.state.message?.text).toBe('It is over.')
  })

  it('is game over without a lose branch: the game starts again', () => {
    const headless = start({
      enemyIds: [2],
      battle: { lose: [] },
      before: [
        { command: 'ChangeGold', operation: 'give', amount: 5 },
        { command: 'ChangeItems', itemId: 1 },
      ],
    })
    let over = 0
    headless.game.bus.on('gameOver', () => {
      over += 1
    })
    headless.fight('attack')
    const { snapshot } = headless.simulateTicks(5)
    expect(over).toBe(1)
    expect(snapshot).toMatchObject({
      player: { x: 1, y: 2 },
      gold: 50,
      items: {},
      switches: {},
      message: null,
      battle: null,
      eventRunning: false,
    })
    expect(headless.game.state.party[0]).toMatchObject({ level: 1, hp: 100 })
    // The new game can be played, and saved.
    expect(headless.game.canSave()).toBe(true)
    headless.pressConfirm()
    expect(headless.game.state.battle).not.toBeNull()
  })
})

describe('a battle that is fled from', () => {
  it('runs the flee branch and gives nothing', () => {
    const headless = start({ hero: { speed: 999 } })
    expect(headless.fight('flee')).toBe('flee')
    expect(switches(headless)).toEqual([3, 9])
    expect(headless.game.snapshot()).toMatchObject({ gold: 50, items: {} })
  })

  it('costs the round when it fails', () => {
    // Seeds differ in whether the first try works; take one where it does not.
    const failed = Array.from({ length: 20 }, (_, seed) => {
      const headless = start({ seed, hero: { speed: 5 } })
      read(headless)
      headless.battleOption('Flee')
      return { headless, lines: read(headless) }
    }).find(({ lines }) => lines[0] === 'There is no way out!')
    if (!failed) throw new Error('every first flight worked')
    expect(failed.lines).toContain('Bat attacks.')
    expect(failed.lines).not.toContain('Hero attacks.')
    expect(battleOf(failed.headless)?.menu?.member).toBe('Hero')
  })

  it('is not offered when the event forbids it', () => {
    const headless = start({ battle: { canFlee: false } })
    read(headless)
    expect(battleOf(headless)?.menu?.options).toEqual(['Attack', 'Skill', 'Item', 'Defend'])
  })
})

describe('a round', () => {
  it('asks every member first, then everyone acts in order of speed', () => {
    const headless = start({ enemyIds: [4], party: [2, 1] })
    expect(read(headless)).toEqual(['Snail attacks!'])
    expect(battleOf(headless)?.menu?.member).toBe('Mage')
    headless.battleOption('Attack')
    headless.battleOption('Snail')
    expect(battleOf(headless)?.menu?.member).toBe('Hero')
    headless.battleOption('Attack')
    headless.battleOption('Snail')
    const acting = read(headless).filter((line) => line.endsWith(' attacks.'))
    expect(acting).toEqual(['Hero attacks.', 'Mage attacks.', 'Snail attacks.'])
    expect(battleOf(headless)?.menu?.member).toBe('Mage')
  })

  it('goes back with cancel: out of a list, and to the member before', () => {
    const headless = start({ enemyIds: [4], party: [1, 2] })
    const cancel = () =>
      headless.simulateTicks(1, { direction: null, confirm: false, cancel: true })
    read(headless)
    cancel()
    expect(battleOf(headless)?.menu).toMatchObject({ member: 'Hero', title: 'Hero' })
    headless.battleOption('Attack')
    expect(battleOf(headless)?.menu?.title).toBe('Target')
    cancel()
    expect(battleOf(headless)?.menu?.title).toBe('Hero')
    headless.battleOption('Defend')
    expect(battleOf(headless)?.menu?.member).toBe('Mage')
    cancel()
    expect(battleOf(headless)?.menu?.member).toBe('Hero')
  })

  it('tells enemies of the same kind apart, and hits the one that was chosen', () => {
    const headless = start({ enemyIds: [1, 4, 1], hero: { attack: 500 } })
    read(headless)
    headless.battleOption('Attack')
    expect(battleOf(headless)?.menu?.options).toEqual(['Bat A', 'Snail', 'Bat B'])
    headless.battleOption('Bat B')
    read(headless)
    expect(battleOf(headless)?.enemies.map(({ hp }) => hp > 0)).toEqual([true, true, false])
    headless.battleOption('Attack')
    expect(battleOf(headless)?.menu?.options).toEqual(['Bat A', 'Snail'])
  })

  it('tells different enemies with one name apart too', () => {
    const headless = start({ enemyIds: [1, 5] })
    expect(battleOf(headless)?.enemies.map(({ name }) => name)).toEqual(['Bat A', 'Bat B'])
  })

  it('spends MP on skills, and does not offer what there is no MP for', () => {
    const headless = start({ enemyIds: [4, 4], party: [2] })
    const cast = (): readonly string[] => {
      headless.battleOption('Skill')
      headless.battleOption('Blaze')
      return read(headless)
    }
    read(headless)
    const lines = cast()
    expect(lines[0]).toMatch(/^Mage uses Blaze|Snail/)
    expect(lines.filter((line) => /^Snail [AB] takes \d+ damage/.test(line))).toHaveLength(2)
    expect(battleOf(headless)?.party[0]?.mp).toBe(14)
    cast()
    cast()
    expect(battleOf(headless)?.party[0]?.mp).toBe(2)
    headless.battleOption('Skill')
    expect(() => headless.battleOption('Blaze')).toThrow(/no option/)
    // Pressing confirm on it does nothing either.
    headless.pressConfirm()
    expect(battleOf(headless)?.menu?.title).toBe('Skill')
  })

  it('uses up items, and promises each only once a round', () => {
    const headless = start({
      enemyIds: [4],
      party: [1, 2],
      before: [
        { command: 'ChangeItems', itemId: 1 },
        { command: 'ChangeItems', itemId: 2 },
      ],
    })
    const hero = headless.game.state.battle?.state.party[0]
    if (!hero) throw new Error('no hero')
    hero.hp = 50
    read(headless)
    headless.battleOption('Item')
    // The key cannot be used up.
    expect(battleOf(headless)?.menu?.options).toEqual(['Potion'])
    headless.battleOption('Potion')
    headless.battleOption('Hero')
    expect(() => headless.battleOption('Item')).toThrow(/no option/)
    headless.battleOption('Defend')
    expect(read(headless)).toContain('Hero recovers 30 HP.')
    expect(headless.game.snapshot().items).toEqual({ 2: 1 })
  })

  it('protects who defends, even from faster enemies', () => {
    const damage = (order: string): number => {
      const headless = start({ enemyIds: [2], hero: { maxHp: 9_999 } })
      read(headless)
      headless.battleOption(order)
      if (order === 'Attack') headless.battleOption('Dragon')
      read(headless)
      return 9_999 - (battleOf(headless)?.party[0]?.hp ?? 0)
    }
    expect(damage('Defend')).toBeLessThan(damage('Attack') * 0.65)
  })

  it('lets enemies use their skills when they help', () => {
    const headless = start({ enemyIds: [3], hero: { attack: 8 } })
    let lines: readonly string[] = []
    headless.game.bus.on('battleMessage', ({ text: line }) => {
      lines = [...lines, line]
    })
    headless.fight('attack')
    expect(lines.some((line) => line === 'Shaman uses Mend.')).toBe(true)
  })

  it('goes on by itself when nobody presses anything, but waits for an order', () => {
    const headless = start()
    headless.simulateTicks(60)
    expect(battleOf(headless)?.menu?.member).toBe('Hero')
    headless.simulateTicks(600)
    expect(battleOf(headless)?.menu?.member).toBe('Hero')
  })
})

describe('battles and the rest of the game', () => {
  it('is the same with the same seed, and different with another', () => {
    const outcome = (seed: number) => {
      const headless = start({ enemyIds: [1, 1], hero: { luck: 20 }, seed })
      headless.fight('attack')
      return JSON.stringify([headless.game.snapshot(), headless.game.state.party])
    }
    expect(outcome(4)).toBe(outcome(4))
    expect(new Set([1, 2, 3, 4, 5].map(outcome)).size).toBeGreaterThan(1)
  })

  it('cannot be saved, and stops the player from walking', () => {
    const headless = start()
    expect(headless.game.canSave()).toBe(false)
    headless.hold('down', 30)
    expect(headless.game.snapshot().player).toMatchObject({ x: 1, y: 2, moving: false })
  })

  it('is dropped when a save is loaded', () => {
    const save = createHeadlessGame(project()).game.serialize()
    const headless = start()
    expect(headless.game.restore(save).success).toBe(true)
    expect(battleOf(headless)).toBeNull()
  })

  it('refuses an enemy that does not exist', () => {
    expect(() => project({ enemyIds: [77] })).toThrow(/refers to missing enemy 77/)
  })
})

describe('battles in a playtest', () => {
  const run = (options: Options, ...inputs: readonly PlaytestStepInput[]) =>
    runPlaytest(
      project(options),
      inputs.map((step) => PlaytestStepSchema.parse(step)),
    )

  it('plays to the end and says what happened', () => {
    const report = run(
      {},
      { do: 'interact', eventId: 1 },
      { do: 'fight', result: 'win' },
      { do: 'finishEvent' },
      { do: 'expect', gold: 57, levels: { 1: 2 }, items: { 1: 1 } },
    )
    expect(report.problem).toBeUndefined()
    expect(report.transcript).toContain('Battle: Hero against Bat')
    expect(
      report.transcript.some((line) => /^Battle ends: win\. 1 "Hero" level 2/.test(line)),
    ).toBe(true)
  })

  it('can lose on purpose, flee and cast', () => {
    const begin = { do: 'interact', eventId: 1 } as const
    expect(
      run({ enemyIds: [2] }, begin, { do: 'fight', tactic: 'defend', result: 'lose' }).problem,
    ).toBeUndefined()
    expect(
      run({ hero: { speed: 999 } }, begin, { do: 'fight', tactic: 'flee', result: 'flee' }).problem,
    ).toBeUndefined()
    const cast = run({ party: [2] }, begin, { do: 'fight', tactic: 'skills' })
    expect(cast.transcript.join('\n')).toContain('Mage uses Blaze.')
  })

  it('names what went wrong', () => {
    const begin = { do: 'interact', eventId: 1 } as const
    expect(run({}, begin, { do: 'finishEvent' }).problem).toMatch(/use fight first/)
    expect(run({}, { do: 'fight' }).problem).toMatch(/no battle starts/)
    expect(run({}, begin, { do: 'fight', result: 'lose' }).problem).toMatch(/ended with win/)
    expect(
      run({ enemyIds: [4], hero: { maxHp: 99_999 } }, begin, { do: 'fight', tactic: 'defend' })
        .problem,
    ).toMatch(/still on after ten minutes/)
    const over = run({ enemyIds: [2], battle: { lose: [] } }, begin, { do: 'fight' })
    expect(over.transcript.at(-1)).toMatch(/^Game over/)
  })
})
