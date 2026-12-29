import { type ActorClass, type Project, type Stats } from '@rpgstudio/core'

import { type PartyMember, type Runtime } from './types.ts'

const STAT_KEYS = ['maxHp', 'maxMp', 'attack', 'defense', 'magic', 'speed', 'luck'] as const

/** Base stats plus per-level growth, floored (the formula RPG Maker classes use). */
export const statsAtLevel = (actorClass: ActorClass, level: number): Stats =>
  Object.fromEntries(
    STAT_KEYS.map((key) => [
      key,
      Math.floor(actorClass.baseStats[key] + actorClass.growth[key] * (level - 1)),
    ]),
  ) as Stats

export const partyMemberStats = (project: Project, member: PartyMember): Stats | undefined => {
  const actor = project.database.actors.find((candidate) => candidate.id === member.actorId)
  const actorClass = project.database.classes.find((candidate) => candidate.id === actor?.classId)
  return actorClass && statsAtLevel(actorClass, member.level)
}

/** A fresh party member at the actor's initial level with full HP and MP. */
export const createPartyMember = (project: Project, actorId: number): PartyMember => {
  const actor = project.database.actors.find((candidate) => candidate.id === actorId)
  if (!actor) throw new RangeError(`Actor ${actorId} does not exist`)
  const member: PartyMember = {
    actorId,
    level: actor.initialLevel,
    experience: 0,
    hp: 0,
    mp: 0,
  }
  const stats = partyMemberStats(project, member)
  if (!stats) throw new RangeError(`Actor ${actorId} has no class ${actor.classId}`)
  return { ...member, hp: stats.maxHp, mp: stats.maxMp }
}

/** The player looks like whoever leads the party, or like nobody when they have no picture. */
export const showLeader = (rt: Runtime): void => {
  const { party, player } = rt.state
  const actor = rt.project.database.actors.find((row) => row.id === party[0]?.actorId)
  if (actor?.sprite) rt.world.update(player, 'sprite', { ...actor.sprite, frame: 0 })
  else rt.world.removeComponent(player, 'sprite')
}

const setParty = (rt: Runtime, party: PartyMember[], reserve: PartyMember[]): void => {
  rt.state.party = party
  rt.state.reserve = reserve
  showLeader(rt)
  rt.bus.emit('partyChanged', { actorIds: party.map((member) => member.actorId) })
}

/** Adds an actor to the end of the party: as they were when they left, or fresh the first time. */
export const addMember = (rt: Runtime, actorId: number): void => {
  const { party, reserve } = rt.state
  if (party.some((member) => member.actorId === actorId)) return
  const member =
    reserve.find((candidate) => candidate.actorId === actorId) ??
    createPartyMember(rt.project, actorId)
  setParty(
    rt,
    [...party, member],
    reserve.filter((candidate) => candidate !== member),
  )
}

/** Takes an actor out of the party. The last member always stays: somebody has to play. */
export const removeMember = (rt: Runtime, actorId: number): void => {
  const { party, reserve } = rt.state
  const member = party.find((candidate) => candidate.actorId === actorId)
  if (!member || party.length === 1) return
  setParty(
    rt,
    party.filter((candidate) => candidate !== member),
    [...reserve, member],
  )
}
