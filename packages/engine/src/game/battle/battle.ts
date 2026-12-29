import {
  type Effect,
  type Enemy,
  type StartBattleCommand,
  type Skill,
  type Target,
} from '@rpgstudio/core'

import { changeGold, changeItems } from '../inventory.ts'
import { createMenu, stepMenu } from '../menu.ts'
import { partyMemberStats } from '../party.ts'
import { type GameInput, type PartyMember, type Runtime } from '../types.ts'
import {
  attackPower,
  experienceToNext,
  fleeChance,
  harms,
  skillPower,
  skillsAtLevel,
  strike,
  usableItem,
} from './rules.ts'
import {
  type BattleMenu,
  type BattleOption,
  type BattlePick,
  type BattleResult,
  type BattleState,
  type Battler,
  type Order,
} from './types.ts'

/** How long a line of a round is shown when nobody presses confirm. */
const LINE_TICKS = 50

const alive = (battler: Battler): boolean => battler.hp > 0

/** The battler's own side, and the other one. */
const sidesOf = (battle: BattleState, battler: Battler) =>
  battler.side === 'party'
    ? { friends: battle.party, foes: battle.enemies }
    : { friends: battle.enemies, foes: battle.party }

const partyBattler = (rt: Runtime, member: PartyMember): readonly Battler[] => {
  const actor = rt.project.database.actors.find((row) => row.id === member.actorId)
  const stats = partyMemberStats(rt.project, member)
  if (!actor || !stats) return []
  return [
    {
      side: 'party',
      name: actor.name,
      recordId: actor.id,
      level: member.level,
      stats,
      skills: skillsAtLevel(rt.project, actor.classId, member.level),
      sprite: actor.sprite,
      hp: Math.min(member.hp, stats.maxHp),
      mp: Math.min(member.mp, stats.maxMp),
      defending: false,
    },
  ]
}

const enemyBattlers = (rt: Runtime, ids: readonly number[]): readonly Battler[] => {
  const { enemies, skills } = rt.project.database
  const rows = ids.flatMap((id) => enemies.find((row) => row.id === id) ?? [])
  return rows.map((row, index): Battler => {
    const twins = rows.filter((other) => other.name === row.name).length
    const letter = 'ABCDEF'[rows.slice(0, index).filter((other) => other.name === row.name).length]
    return {
      side: 'enemy',
      name: twins > 1 ? `${row.name} ${letter ?? ''}` : row.name,
      recordId: row.id,
      level: 1,
      stats: row.stats,
      skills: row.skillIds.flatMap((id) => skills.find((skill) => skill.id === id) ?? []),
      sprite: row.sprite,
      hp: row.stats.maxHp,
      mp: row.stats.maxMp,
      defending: false,
    }
  })
}

export interface Battle {
  readonly state: BattleState
  /** Advances by one tick. Returns the result once everything has been shown. */
  step: (input: GameInput) => BattleResult | null
}

/** Starts a battle, or returns null when there is nobody to fight on one of the sides. */
export const createBattle = (rt: Runtime, command: StartBattleCommand): Battle | null => {
  const { rng } = rt.state
  const party = rt.state.party.flatMap((member) => partyBattler(rt, member))
  const enemies = enemyBattlers(rt, command.enemyIds)
  if (!party.some(alive) || enemies.length === 0) return null

  const battle: BattleState = {
    party,
    enemies,
    canFlee: command.canFlee,
    menus: [],
    message: null,
    result: null,
  }
  const changed = (): void => {
    rt.bus.emit('battleChanged', battle)
  }

  /** What is still to be said or done, in order. Each may put more in front of the rest. */
  let queue: readonly (() => void)[] = []
  let lineTicks = 0
  let mustConfirm = false
  let orders: readonly { readonly by: Battler; readonly order: Order }[] = []
  let failedFlights = 0

  const next = (...steps: readonly (() => void)[]): void => {
    queue = [...steps, ...queue]
  }
  /** Shows a line. Lines of a round pass by themselves; those that matter wait for confirm. */
  const say = (message: string, wait = false): void => {
    battle.message = message
    lineTicks = LINE_TICKS
    mustConfirm = wait
    rt.bus.emit('battleMessage', { text: message })
    changed()
  }

  // ---- Choosing orders ----

  const option = (label: string, pick: BattlePick, detail = '', enabled = true): BattleOption => ({
    label,
    detail,
    enabled,
    pick,
  })
  const openMenu = (member: Battler, title: string, options: readonly BattleOption[]): void => {
    battle.menus = [...battle.menus, { member, title, options, menu: createMenu(options.length) }]
    battle.message = null
    changed()
  }
  const openTargets = (member: Battler, targets: readonly Battler[]): void => {
    openMenu(
      member,
      'Target',
      targets
        .filter(alive)
        .map((target) =>
          option(
            target.name,
            { kind: 'target', target },
            target.side === 'party' ? `${target.hp}/${target.stats.maxHp}` : '',
          ),
        ),
    )
  }
  const openOrders = (member: Battler): void => {
    battle.menus = []
    openMenu(member, member.name, [
      option('Attack', { kind: 'attack' }),
      option('Skill', { kind: 'skills' }, '', member.skills.length > 0),
      option('Item', { kind: 'items' }, '', carriedItems().length > 0),
      option('Defend', { kind: 'defend' }),
      ...(battle.canFlee ? [option('Flee', { kind: 'flee' })] : []),
    ])
  }

  /** What the party has that can be used, less what has been promised to someone this round. */
  const carriedItems = () =>
    rt.project.database.items.filter(usableItem).flatMap((item) => {
      const promised = orders.filter(
        ({ order }) => order.kind === 'item' && order.itemId === item.id,
      ).length
      const count = (rt.state.inventory[item.id] ?? 0) - promised
      return count > 0 ? [{ item, count }] : []
    })

  const chooseNext = (): void => {
    const waiting = party.filter(alive).find((member) => !orders.some(({ by }) => by === member))
    if (waiting) openOrders(waiting)
    else playRound()
  }
  const give = (by: Battler, order: Order): void => {
    orders = [...orders, { by, order }]
    chooseNext()
  }
  /** Cancel closes the innermost menu, or takes back the order given before this one. */
  const back = (): void => {
    if (battle.menus.length > 1) {
      battle.menus = battle.menus.slice(0, -1)
      const top = battle.menus.at(-1)
      // As after opening: the key that is still held must not move the cursor.
      if (top) top.menu.held = undefined
      changed()
      return
    }
    if (orders.length === 0) return
    orders = orders.slice(0, -1)
    chooseNext()
  }

  const targetsOf = (target: Target, by: Battler): readonly Battler[] => {
    const { friends, foes } = sidesOf(battle, by)
    if (target === 'self') return [by]
    return target === 'ally' || target === 'allAllies' ? friends : foes
  }

  const choose = (menu: BattleMenu, { pick, enabled }: BattleOption): void => {
    if (!enabled) return
    const { member } = menu
    switch (pick.kind) {
      case 'attack':
        openTargets(member, enemies)
        return
      case 'skills':
        openMenu(
          member,
          'Skill',
          member.skills.map((skill) =>
            option(
              skill.name,
              { kind: 'skill', skill },
              `${skill.mpCost} MP`,
              member.mp >= skill.mpCost,
            ),
          ),
        )
        return
      case 'items':
        openMenu(
          member,
          'Item',
          carriedItems().map(({ item, count }) =>
            option(item.name, { kind: 'item', itemId: item.id }, `×${count}`),
          ),
        )
        return
      case 'defend':
        give(member, { kind: 'defend' })
        return
      case 'flee':
        flee()
        return
      case 'skill':
        if (pick.skill.target === 'ally' || pick.skill.target === 'enemy') {
          openTargets(member, targetsOf(pick.skill.target, member))
        } else give(member, { kind: 'skill', skill: pick.skill, target: undefined })
        return
      case 'item': {
        const item = rt.project.database.items.find((row) => row.id === pick.itemId)
        openTargets(member, harms(item?.effects ?? []) ? enemies : party)
        return
      }
      case 'target': {
        const { target } = pick
        const asked = battle.menus.at(-2)
        const reason = asked?.options[asked.menu.index]?.pick
        if (reason?.kind === 'skill') give(member, { kind: 'skill', skill: reason.skill, target })
        else if (reason?.kind === 'item')
          give(member, { kind: 'item', itemId: reason.itemId, target })
        else give(member, { kind: 'attack', target })
      }
    }
  }

  // ---- Playing a round ----

  const hurt = (target: Battler, damage: number, critical: boolean): void => {
    target.hp = Math.max(0, target.hp - damage)
    const fate = alive(target) ? '' : ' and falls'
    say(`${critical ? 'A critical hit! ' : ''}${target.name} takes ${damage} damage${fate}.`)
  }

  /** Applies one effect of a skill (`by` adds their strength) or an item (which has only its own). */
  const applyEffect = (effect: Effect, target: Battler, by: Battler | null): void => {
    if (!alive(target)) return
    if (effect.type === 'damageHp') {
      const blow = by
        ? strike(
            rng,
            skillPower(effect.value, by.stats, target.stats),
            by.stats.luck,
            target.defending,
          )
        : { damage: effect.value, critical: false }
      hurt(target, blow.damage, blow.critical)
      return
    }
    const [now, most, unit] =
      effect.type === 'recoverHp'
        ? ([target.hp, target.stats.maxHp, 'HP'] as const)
        : ([target.mp, target.stats.maxMp, 'MP'] as const)
    const gained = Math.max(
      0,
      Math.min(most - now, Math.floor(effect.value + (by?.stats.magic ?? 0))),
    )
    if (unit === 'HP') target.hp += gained
    else target.mp += gained
    say(`${target.name} recovers ${gained} ${unit}.`)
  }
  const applyEffects = (
    effects: readonly Effect[],
    targets: readonly Battler[],
    by: Battler | null,
  ): void => {
    next(
      ...targets.flatMap((target) =>
        effects.map((effect) => () => {
          applyEffect(effect, target, by)
        }),
      ),
      ...(effects.length === 0
        ? [
            () => {
              say('Nothing happens.')
            },
          ]
        : []),
    )
  }

  /** The chosen target, or another on its side when it fell earlier in the round. */
  const standing = (target: Battler): Battler | undefined =>
    alive(target) ? target : (target.side === 'party' ? party : enemies).find(alive)

  const useSkill = (by: Battler, skill: Skill, chosen: Battler | undefined): void => {
    if (by.mp < skill.mpCost) {
      say(`${by.name} has too little MP for ${skill.name}.`)
      return
    }
    const target = chosen && standing(chosen)
    const targets = target ? [target] : targetsOf(skill.target, by).filter(alive)
    by.mp -= skill.mpCost
    say(`${by.name} uses ${skill.name}.`)
    applyEffects(skill.effects, targets, by)
  }

  const act = (by: Battler, order: Order): void => {
    if (!alive(by)) return
    switch (order.kind) {
      case 'defend':
        say(`${by.name} defends.`)
        return
      case 'attack': {
        const target = standing(order.target)
        if (!target) return
        say(`${by.name} attacks.`)
        next(() => {
          const power = attackPower(by.stats, target.stats)
          const { damage, critical } = strike(rng, power, by.stats.luck, target.defending)
          hurt(target, damage, critical)
        })
        return
      }
      case 'skill':
        useSkill(by, order.skill, order.target)
        return
      case 'item': {
        const item = rt.project.database.items.find((row) => row.id === order.itemId)
        const target = standing(order.target)
        if (!item || !target || !(rt.state.inventory[item.id] ?? 0)) return
        changeItems(rt, item.id, -1)
        say(`${by.name} uses ${item.name}.`)
        applyEffects(item.effects, [target], null)
      }
    }
  }

  /** An enemy picks at random between its attack and the skills that would do something now. */
  const enemyOrder = (by: Battler): Order => {
    const useful = by.skills.filter((skill) => {
      if (by.mp < skill.mpCost || skill.effects.length === 0) return false
      const targets = targetsOf(skill.target, by).filter(alive)
      return (
        (harms(skill.effects) && !targets.includes(by)) ||
        skill.effects.some(
          (effect) =>
            (effect.type === 'recoverHp' && targets.some((t) => t.hp < t.stats.maxHp)) ||
            (effect.type === 'recoverMp' && targets.some((t) => t.mp < t.stats.maxMp)),
        )
      )
    })
    const skill = rng.pick([null, ...useful])
    const foe = rng.pick(party.filter(alive))
    if (!skill) return { kind: 'attack', target: foe }
    // A single friend to help is the one who is worst off.
    const friend = enemies
      .filter(alive)
      .toSorted((a, b) => a.hp / a.stats.maxHp - b.hp / b.stats.maxHp)[0]
    const target = skill.target === 'enemy' ? foe : skill.target === 'ally' ? friend : undefined
    return { kind: 'skill', skill, target }
  }

  const finish = (result: BattleResult, ...lines: readonly (() => void)[]): void => {
    battle.result = result
    queue = [...lines]
  }

  const decided = (): boolean => battle.result !== null
  /** Ends the battle as soon as one side is down. Runs after everything anybody does. */
  const judge = (): void => {
    if (decided()) return
    if (!enemies.some(alive)) finish('win', ...victory())
    else if (!party.some(alive))
      finish('lose', () => {
        say('The party has fallen.', true)
      })
  }

  const endRound = (): void => {
    party.concat(enemies).forEach((battler) => {
      battler.defending = false
    })
    orders = []
    chooseNext()
  }
  const playRound = (): void => {
    battle.menus = []
    const all = [...orders, ...enemies.filter(alive).map((by) => ({ by, order: enemyOrder(by) }))]
    // Defending counts from the start of the round, however slow the defender is.
    all.forEach(({ by, order }) => {
      by.defending = order.kind === 'defend'
    })
    // The sort is stable, so at equal speed the party goes first, in its own order.
    const turns = all.toSorted((a, b) => b.by.stats.speed - a.by.stats.speed)
    queue = [
      ...turns.map(({ by, order }) => () => {
        act(by, order)
      }),
      endRound,
    ]
  }
  /** The whole party runs. If that fails, only the enemies act this round. */
  const flee = (): void => {
    const escaped =
      rng.next() <
      fleeChance(
        party.filter(alive).map(({ stats }) => stats),
        enemies.filter(alive).map(({ stats }) => stats),
        failedFlights,
      )
    battle.menus = []
    if (escaped) {
      finish('flee', () => {
        say('The party gets away.', true)
      })
      return
    }
    failedFlights += 1
    orders = []
    playRound()
    next(() => {
      say('There is no way out!')
    })
  }

  // ---- After the battle ----

  const growth = (member: PartyMember, experience: number): readonly string[] => {
    const actor = rt.project.database.actors.find((row) => row.id === member.actorId)
    const highest = actor?.maxLevel ?? member.level
    if (!actor || member.level >= highest) return []
    const before = partyMemberStats(rt.project, member)
    const known = skillsAtLevel(rt.project, actor.classId, member.level)
    const from = member.level
    member.experience += experience
    while (member.level < highest && member.experience >= experienceToNext(member.level)) {
      member.experience -= experienceToNext(member.level)
      member.level += 1
    }
    if (member.level >= highest) member.experience = 0
    if (member.level === from) return []
    const after = partyMemberStats(rt.project, member)
    // The new strength is there to be used at once.
    member.hp += Math.max(0, (after?.maxHp ?? 0) - (before?.maxHp ?? 0))
    member.mp += Math.max(0, (after?.maxMp ?? 0) - (before?.maxMp ?? 0))
    const learned = skillsAtLevel(rt.project, actor.classId, member.level).filter(
      (skill) => !known.includes(skill),
    )
    return [
      `${actor.name} reaches level ${member.level}!`,
      ...learned.map((skill) => `${actor.name} learns ${skill.name}.`),
    ]
  }

  /** Writes HP and MP back to the party. Whoever fell is on their feet again with 1 HP. */
  const recordParty = (): void => {
    party.forEach((battler) => {
      const member = rt.state.party.find((row) => row.actorId === battler.recordId)
      if (!member) return
      member.hp = Math.max(1, battler.hp)
      member.mp = battler.mp
    })
  }

  const victory = (): readonly (() => void)[] => {
    const rows = enemies.flatMap(({ recordId }): readonly Enemy[] =>
      rt.project.database.enemies.filter((row) => row.id === recordId),
    )
    const experience = rows.reduce((sum, row) => sum + row.experience, 0)
    const gold = rows.reduce((sum, row) => sum + row.gold, 0)
    const drops = rows.flatMap((row) =>
      row.drops.filter((drop) => rng.next() < drop.chance).map((drop) => drop.itemId),
    )
    recordParty()
    changeGold(rt, gold)
    drops.forEach((itemId) => {
      changeItems(rt, itemId, 1)
    })
    const itemName = (id: number): string =>
      rt.project.database.items.find((row) => row.id === id)?.name ?? `item ${id}`
    const spoils = [
      ...(experience > 0 ? [`${experience} experience`] : []),
      ...(gold > 0 ? [`${gold} gold`] : []),
      ...drops.map(itemName),
    ]
    return [
      `Victory!${spoils.length > 0 ? ` The party gains ${spoils.join(', ')}.` : ''}`,
      ...rt.state.party.flatMap((member) => growth(member, experience)),
    ].map((line) => () => {
      say(line, true)
    })
  }

  // ---- Time ----

  queue = [
    () => {
      say(`${enemies.map(({ name }) => name).join(', ')} attack${enemies.length > 1 ? '' : 's'}!`)
    },
    chooseNext,
  ]

  /** Runs the queue up to the next line to show or menu to answer. */
  const advance = (): BattleResult | null => {
    battle.message = null
    while (battle.message === null && battle.menus.length === 0) {
      const [first, ...rest] = queue
      if (!first) {
        // Victory has been written back already, before anybody grew.
        if (battle.result !== 'win') recordParty()
        return battle.result ?? 'flee'
      }
      queue = rest
      first()
      judge()
    }
    return null
  }

  const step = (input: GameInput): BattleResult | null => {
    if (battle.message !== null) {
      lineTicks -= 1
      return input.confirm || (!mustConfirm && lineTicks <= 0) ? advance() : null
    }
    const menu = battle.menus.at(-1)
    if (!menu) return advance()
    const outcome = stepMenu(menu.menu, input)
    if (outcome === 'moved') changed()
    if (outcome === 'cancel') back()
    const picked = outcome === 'confirm' ? menu.options[menu.menu.index] : undefined
    if (picked) choose(menu, picked)
    return battle.menus.length === 0 ? advance() : null
  }

  return { state: battle, step }
}
