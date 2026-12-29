import { type EventCommand, EventCommandSchema, ProjectSchema } from '@rpgstudio/core'
import { describe, expect, it } from 'vitest'

import {
  type GameInput,
  PlaytestStepSchema,
  type PlaytestStepInput,
  createHeadlessGame,
  createMenu,
  runPlaytest,
  stepMenu,
} from '../src'
import { buildProject, mapFromAscii, page, text } from './fixtures'

const sprite = (name: string) => ({
  sheet: `img/characters/${name}.png`,
  frameWidth: 16,
  frameHeight: 16,
})

/** An event right in front of the player, in a game with two actors and two items. */
const project = (commands: readonly unknown[], events: readonly unknown[] = []) => {
  const base = buildProject({
    meta: { startX: 1, startY: 2, startDirection: 'up', startGold: 50 },
  })
  const map = mapFromAscii(1, ['.....', '.....', '.....'], {
    events: [
      { id: 1, x: 1, y: 1, pages: [page(EventCommandSchema.array().parse(commands))] },
      ...events,
    ],
  })
  const [hero] = base.database.actors
  const [potion] = base.database.items
  if (!hero || !potion) throw new Error('the starter project changed')
  return ProjectSchema.parse({
    ...base,
    maps: [map],
    database: {
      ...base.database,
      actors: [
        { ...hero, sprite: sprite('hero') },
        { ...hero, id: 2, name: 'Mage', initialLevel: 3, sprite: sprite('mage') },
      ],
      items: [potion, { ...potion, id: 2, name: 'Key', kind: 'key', effects: [] }],
    },
  })
}
const play = (commands: readonly unknown[], events: readonly unknown[] = []) => {
  const headless = createHeadlessGame(project(commands, events))
  headless.pressConfirm()
  return headless
}
const steps = (...inputs: readonly PlaytestStepInput[]) =>
  inputs.map((step) => PlaytestStepSchema.parse(step))

const yesNo = {
  command: 'Choices',
  text: 'Sure?',
  options: [
    { text: 'Yes', commands: [text('Good.')] },
    { text: 'No', commands: [text('Pity.')] },
    { text: 'Later' },
  ],
}

describe('menus', () => {
  const run = (inputs: readonly GameInput[]) => {
    const menu = createMenu(3)
    return inputs.map((input) => {
      stepMenu(menu, input)
      return menu.index
    })
  }
  const down: GameInput = { direction: 'down', confirm: false }
  const up: GameInput = { direction: 'up', confirm: false }
  const none: GameInput = { direction: null, confirm: false }

  it('moves once per press and joins the ends', () => {
    expect(run([none, down, down, none, down, none, down, up])).toEqual([0, 1, 1, 1, 2, 2, 0, 2])
  })

  it('ignores a direction held since before the menu opened', () => {
    expect(run([down, down, none, down])).toEqual([0, 0, 0, 1])
  })

  it('repeats while held, after a pause', () => {
    const indices = run([none, ...Array.from({ length: 40 }, () => down)])
    const moves = indices.flatMap((value, tick) => (value === indices[tick - 1] ? [] : [tick]))
    expect(moves).toEqual([0, 1, 25, 31, 37])
  })
})

describe('Choices', () => {
  it('holds the event until an option is picked, then runs what follows it and goes on', () => {
    const headless = play([yesNo, text('Bye.')])
    expect(headless.game.snapshot()).toMatchObject({
      choices: { options: ['Yes', 'No', 'Later'], index: 0 },
      eventRunning: true,
    })
    headless.simulateTicks(30)
    headless.choose(1)
    // On the same tick, without a second press.
    expect(headless.game.snapshot()).toMatchObject({ choices: null, message: 'Pity.' })
    headless.pressConfirm()
    expect(headless.game.snapshot().message).toBe('Bye.')
    headless.pressConfirm()
    expect(headless.game.snapshot().eventRunning).toBe(false)
  })

  it('does not move the player, nor start the event again, with the keys that answer it', () => {
    const headless = play([{ command: 'Choices', options: [{ text: 'a' }, { text: 'b' }] }])
    headless.choose(1)
    expect(headless.game.snapshot()).toMatchObject({
      eventRunning: false,
      choices: null,
      player: { x: 1, y: 2 },
    })
  })

  it('takes cancel as the marked option, and ignores it when there is none', () => {
    const cancel: GameInput = { direction: null, confirm: false, cancel: true }
    const strict = play([yesNo])
    strict.simulateTicks(1, cancel)
    expect(strict.game.snapshot().choices).not.toBeNull()

    const lenient = play([{ ...yesNo, cancelOption: 2 }])
    lenient.simulateTicks(1, cancel)
    expect(lenient.game.snapshot().message).toBe('Pity.')
  })

  it('may be asked again inside an answer', () => {
    const headless = play([
      { command: 'Choices', options: [{ text: 'Ask me', commands: [yesNo] }, { text: 'Leave' }] },
    ])
    headless.choose(0)
    expect(headless.game.snapshot().choices?.options).toEqual(['Yes', 'No', 'Later'])
    headless.choose(0)
    expect(headless.game.snapshot().message).toBe('Good.')
  })
})

describe('items and gold', () => {
  it('gives and takes items, never fewer than none nor more than 99', () => {
    const give = (count: number) => ({ command: 'ChangeItems', itemId: 1, count })
    expect(play([give(3), { ...give(1), operation: 'take' }]).game.snapshot().items).toEqual({
      1: 2,
    })
    expect(play([give(60), give(60)]).game.snapshot().items).toEqual({ 1: 99 })
    const none = play([give(2), { ...give(5), operation: 'take' }])
    expect(none.game.snapshot().items).toEqual({})
    expect(none.game.serialize().inventory).toEqual({})
  })

  it('gives and takes gold, never below zero', () => {
    const gold = (operation: string, amount: number) => ({
      command: 'ChangeGold',
      operation,
      amount,
    })
    expect(play([gold('give', 25)]).game.snapshot().gold).toBe(75)
    expect(play([gold('take', 80)]).game.snapshot().gold).toBe(0)
  })

  it('changes event pages and branches that check for them', () => {
    const door = {
      id: 2,
      x: 3,
      y: 1,
      pages: [
        page([]),
        page([], { conditions: [{ type: 'item', itemId: 2, count: 1 }], solid: false }),
        page([], { conditions: [{ type: 'gold', amount: 60 }], trigger: 'touch' }),
      ],
    }
    const branch = (condition: object) => ({
      command: 'ConditionalBranch',
      condition,
      then: [text('yes')],
      else: [text('no')],
    })
    const activePage = (commands: readonly unknown[]) => {
      const headless = play(commands, [door])
      headless.simulateTicks(1)
      return [...headless.game.world.with('eventId')].find((e) => e.eventId === 2)?.activePage
    }
    expect(activePage([])).toBe(0)
    expect(activePage([{ command: 'ChangeItems', itemId: 2 }])).toBe(1)
    expect(activePage([{ command: 'ChangeGold', amount: 10 }])).toBe(2)

    const has = (condition: object) => play([branch(condition)]).game.snapshot().message
    expect(has({ type: 'gold', amount: 50 })).toBe('yes')
    expect(has({ type: 'gold', amount: 51 })).toBe('no')
    expect(has({ type: 'item', itemId: 1 })).toBe('no')
  })
})

describe('the party', () => {
  const change = (operation: 'add' | 'remove', actorId: number): EventCommand => ({
    command: 'ChangeParty',
    operation,
    actorId,
  })

  it('takes in actors once, at their own level, and never loses its last member', () => {
    const joined = play([change('add', 2), change('add', 2)]).game
    expect(joined.snapshot().party).toEqual([1, 2])
    expect(joined.state.party[1]).toMatchObject({ actorId: 2, level: 3 })
    expect(play([change('remove', 1)]).game.snapshot().party).toEqual([1])
    expect(play([change('remove', 2)]).game.snapshot().party).toEqual([1])
  })

  it('shows its leader on the map', () => {
    const headless = play([change('add', 2), change('remove', 1)])
    expect(headless.game.snapshot().party).toEqual([2])
    expect(headless.game.state.player.sprite?.sheet).toBe('img/characters/mage.png')

    const restored = createHeadlessGame(project([]))
    expect(restored.game.restore(headless.game.serialize()).success).toBe(true)
    expect(restored.game.state.player.sprite?.sheet).toBe('img/characters/mage.png')
  })

  it('remembers members who leave, through a save as well', () => {
    const headless = play([change('add', 2), change('remove', 1)])
    const [away] = headless.game.state.reserve
    const save = headless.game.serialize()
    const grown = { ...save, reserve: save.reserve.map((member) => ({ ...member, level: 7 })) }

    const later = createHeadlessGame(project([change('add', 1)]))
    expect(later.game.restore(grown).success).toBe(true)
    later.pressConfirm()
    expect(later.game.state.party.map(({ actorId, level }) => [actorId, level])).toEqual([
      [2, 3],
      [1, 7],
    ])
    expect(later.game.state.reserve).toEqual([])
    expect(away?.actorId).toBe(1)

    // Saves from before there was a reserve still load, and unknown actors are still refused.
    const { reserve: _reserve, ...old } = save
    expect(later.game.restore(old).success).toBe(true)
    const [member] = save.party
    expect(later.game.restore({ ...save, reserve: [{ ...member, actorId: 9 }] })).toMatchObject({
      success: false,
    })
  })

  it('heals all or one, everything or a part', () => {
    const hurt = (commands: readonly unknown[]) => {
      const headless = createHeadlessGame(project(commands))
      const save = headless.game.serialize()
      const [hero] = save.party
      if (!hero) throw new Error('no hero')
      const party = [1, 2].map((actorId) => ({ ...hero, actorId, hp: 10, mp: 1 }))
      expect(headless.game.restore({ ...save, party }).success).toBe(true)
      headless.pressConfirm()
      return headless.game.state.party.map(({ hp, mp }) => [hp, mp])
    }
    expect(hurt([{ command: 'Heal' }])).toEqual([
      [120, 20],
      [120, 20],
    ])
    expect(hurt([{ command: 'Heal', actorId: 2, restore: 'hp', amount: 15 }])).toEqual([
      [10, 1],
      [25, 1],
    ])
    expect(hurt([{ command: 'Heal', restore: 'mp', amount: 500 }])).toEqual([
      [10, 20],
      [10, 20],
    ])
  })
})

describe('playtests', () => {
  const shop = [
    text('Welcome!'),
    {
      command: 'Choices',
      face: 'Smith',
      text: 'Buy a key?',
      options: [
        {
          text: 'Yes',
          commands: [
            { command: 'ChangeGold', operation: 'take', amount: 30 },
            { command: 'ChangeItems', itemId: 2 },
            { command: 'ChangeParty', actorId: 2 },
          ],
        },
        { text: 'No' },
      ],
    },
  ]

  it('answer questions and see what the party has', () => {
    const report = runPlaytest(
      project(shop),
      steps(
        { do: 'interact', eventId: 1 },
        { do: 'choose', option: 'Yes' },
        { do: 'finishEvent' },
        { do: 'expect', items: { 2: 1, 1: 4 }, gold: 70, party: [1, 2], eventRunning: false },
      ),
      { items: { 1: 4 }, gold: 100 },
    )
    expect(report.problem).toBeUndefined()
    expect(report.transcript.slice(-7)).toEqual(
      [
        'Message: Welcome!',
        'Question (Smith): Buy a key? [Yes / No]',
        'Chooses: Yes',
        'Gold: now 70',
        'Item 2 "Key": now 1',
        'Party: 1 "Hero", 2 "Mage"',
      ].toSpliced(0, 0, 'Event 1 starts'),
    )
    expect(report.end).toMatchObject({ gold: 70, items: { 1: 4, 2: 1 }, party: [1, 2] })
  })

  it('say what to do about a question, and what is wrong', () => {
    const problem = (...inputs: readonly PlaytestStepInput[]) =>
      runPlaytest(project(shop), steps({ do: 'interact', eventId: 1 }, ...inputs)).problem
    expect(problem({ do: 'finishEvent' })).toMatch(/choose between "Yes", "No"; use choose first/)
    expect(problem({ do: 'choose', option: 'Maybe' })).toMatch(/no option "Maybe"/)
    expect(problem({ do: 'choose', option: 'No' }, { do: 'choose', option: 'No' })).toMatch(
      /no event is asking/,
    )
    expect(
      problem(
        { do: 'choose', option: 'No' },
        { do: 'expect', gold: 1, items: { 2: 1 }, party: [2] },
      ),
    ).toMatch(/has 0 of item 2, not 1; gold is 50, not 1; the party is 1, not 2/)
  })
})
