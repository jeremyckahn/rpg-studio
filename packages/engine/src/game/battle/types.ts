import { type SpriteSheetRef, type Skill, type Stats } from '@rpgstudio/core'

import { type Menu } from '../menu.ts'

export type BattleResult = 'win' | 'lose' | 'flee'

/** One fighter, of either side. */
export interface Battler {
  readonly side: 'party' | 'enemy'
  /** Unique among its side: "Bat A" and "Bat B" when there are two. */
  readonly name: string
  /** The actor or enemy record it comes from. */
  readonly recordId: number
  readonly level: number
  readonly stats: Stats
  readonly skills: readonly Skill[]
  readonly sprite: SpriteSheetRef | undefined
  hp: number
  mp: number
  defending: boolean
}

export type Order =
  | { readonly kind: 'attack'; readonly target: Battler }
  | { readonly kind: 'defend' }
  | { readonly kind: 'skill'; readonly skill: Skill; readonly target: Battler | undefined }
  | { readonly kind: 'item'; readonly itemId: number; readonly target: Battler }

/** What picking a line of a battle menu means. */
export type BattlePick =
  | { readonly kind: 'attack' | 'skills' | 'items' | 'defend' | 'flee' }
  | { readonly kind: 'skill'; readonly skill: Skill }
  | { readonly kind: 'item'; readonly itemId: number }
  | { readonly kind: 'target'; readonly target: Battler }

export interface BattleOption {
  readonly label: string
  /** Shown at the right: an MP cost, a count, HP left. */
  readonly detail: string
  readonly enabled: boolean
  readonly pick: BattlePick
}

export interface BattleMenu {
  /** Whose order is being chosen. */
  readonly member: Battler
  readonly title: string
  readonly options: readonly BattleOption[]
  readonly menu: Menu
}

/** A battle in progress. The player draws it; only `battle.ts` writes to it. */
export interface BattleState {
  readonly party: readonly Battler[]
  readonly enemies: readonly Battler[]
  readonly canFlee: boolean
  /** The open menus, the innermost last; empty while the round plays out. */
  menus: readonly BattleMenu[]
  /** What just happened, and nothing while orders are chosen. */
  message: string | null
  /** The result, from the moment it is decided; closing messages may still follow. */
  result: BattleResult | null
}
