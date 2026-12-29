import { type BattleMenu, type BattleOption, type BattleResult } from '../game/battle/types.ts'
import { type Game } from '../game/game.ts'
import { type Menu } from '../game/menu.ts'
import { NO_INPUT } from '../game/types.ts'

/** How a playtest fights: a rule that answers every menu, since it cannot look and think. */
export const TACTICS = ['attack', 'skills', 'defend', 'flee'] as const
export type Tactic = (typeof TACTICS)[number]

/** A battle that takes longer than ten minutes of play is one that nobody can end. */
const FIGHT_LIMIT = 36_000

/** Moves the cursor of `menu` to `index` and confirms. Returns the ticks it took. */
export const pickOption = (game: Game, menu: Menu, index: number): number => {
  let ticks = 0
  // A direction has to be let go before it counts again, as with a real key.
  while (menu.index !== index) {
    game.tick({ direction: ticks % 2 === 1 ? 'down' : null, confirm: false })
    ticks += 1
  }
  game.tick({ direction: null, confirm: true })
  return ticks + 1
}

const damageOf = (option: BattleOption): number =>
  option.pick.kind === 'skill' && option.enabled
    ? option.pick.skill.effects.reduce(
        (sum, effect) => sum + (effect.type === 'damageHp' ? effect.value : 0),
        0,
      )
    : 0

/** The option a tactic picks. Targets are always the first in the list. */
const answer = ({ member, options }: BattleMenu, tactic: Tactic): number => {
  const strongest = options.toSorted((a, b) => damageOf(b) - damageOf(a))[0]
  if (strongest && damageOf(strongest) > 0) return options.indexOf(strongest)
  const harmful = member.skills.some(
    (skill) =>
      skill.mpCost <= member.mp && skill.effects.some((e) => e.type === 'damageHp' && e.value > 0),
  )
  const wanted = tactic === 'skills' ? (harmful ? 'skills' : 'attack') : tactic
  // A battle that cannot be fled from has no such option; the first one is to attack.
  return Math.max(
    0,
    options.findIndex((option) => option.pick.kind === wanted),
  )
}

/** Plays the battle that is on to its end. Null when it did not end in time. */
export const fight = (game: Game, tactic: Tactic): BattleResult | null => {
  let result: BattleResult | null = null
  const stop = game.bus.on('battleEnded', (event) => {
    result = event.result
  })
  const until = game.state.tick + FIGHT_LIMIT
  while (game.state.battle && game.state.tick < until) {
    const { menus, message } = game.state.battle.state
    const menu = menus.at(-1)
    if (menu) pickOption(game, menu.menu, answer(menu, tactic))
    else if (message === null) game.tick(NO_INPUT)
    else game.tick({ direction: null, confirm: true })
  }
  stop()
  return result
}
