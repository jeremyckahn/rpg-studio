import {
  type Effect,
  type Item,
  type Project,
  type Rng,
  type Skill,
  type Stats,
} from '@rpgstudio/core'

/**
 * The arithmetic of battles, apart from their flow. Everything random comes from the `Rng` that is
 * passed in, so a battle with the same seed and the same orders always ends the same way.
 */

/** Blows vary by a tenth either way. */
const VARIANCE = 0.1
const CRITICAL_FACTOR = 1.5
/** However lucky, at most this share of blows is critical. */
const MAX_CRITICAL_CHANCE = 0.3
/** Experience needed at level 1 to reach level 2; each level needs that much more. */
const EXPERIENCE_STEP = 50

/** Experience needed at `level` to reach the next one. */
export const experienceToNext = (level: number): number => EXPERIENCE_STEP * level

type Fighter = Pick<Stats, 'attack' | 'defense' | 'magic' | 'speed' | 'luck'>

export const attackPower = (user: Fighter, target: Fighter): number =>
  user.attack * 2 - target.defense

export const skillPower = (value: number, user: Fighter, target: Fighter): number =>
  value + user.magic - target.defense / 2

export interface Blow {
  readonly damage: number
  readonly critical: boolean
}

/** What a blow of `power` really does: a little more or less, more if lucky, half if defended. */
export const strike = (rng: Rng, power: number, luck: number, defending: boolean): Blow => {
  const critical = rng.next() < Math.min(MAX_CRITICAL_CHANCE, luck / 100)
  const varied = power * (1 - VARIANCE + rng.next() * VARIANCE * 2)
  const damage = varied * (critical ? CRITICAL_FACTOR : 1) * (defending ? 0.5 : 1)
  return { damage: Math.max(1, Math.round(damage)), critical }
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)

/** Even sides get away half the time. Faster parties do better, and so does every further try. */
export const fleeChance = (
  party: readonly Fighter[],
  enemies: readonly Fighter[],
  failedTries: number,
): number => {
  const ours = mean(party.map((fighter) => fighter.speed))
  const theirs = mean(enemies.map((fighter) => fighter.speed))
  const edge = (ours - theirs) / Math.max(1, ours, theirs)
  return Math.max(0.1, Math.min(1, 0.5 + edge / 2 + failedTries * 0.2))
}

export const harms = (effects: readonly Effect[]): boolean =>
  effects.some((effect) => effect.type === 'damageHp')

/** Whether an item can be used in battle: it is used up, and it does something. */
export const usableItem = (item: Item): boolean =>
  item.kind === 'consumable' && item.effects.length > 0

/** The skills a class has learned by `level`, in the order they are learned. */
export const skillsAtLevel = (
  project: Project,
  classId: number | undefined,
  level: number,
): readonly Skill[] => {
  const { classes, skills } = project.database
  const learned = (classes.find((row) => row.id === classId)?.learnings ?? [])
    .filter((learning) => learning.level <= level)
    .toSorted((a, b) => a.level - b.level)
    .map((learning) => learning.skillId)
  return [...new Set(learned)].flatMap((id) => skills.find((skill) => skill.id === id) ?? [])
}
