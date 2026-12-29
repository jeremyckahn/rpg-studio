import {
  type ChoicesCommand,
  type Condition,
  type EventCommand,
  type LeafCommand,
  type StartBattleCommand,
} from '@rpgstudio/core'

import { createBattle } from './battle/battle.ts'
import { changeGold, changeItems } from './inventory.ts'
import { createMenu, stepMenu } from './menu.ts'
import { addMember, partyMemberStats, removeMember } from './party.ts'
import { type AudioCue, type GameInput, type Interpreter, type Runtime } from './types.ts'

const VARIABLE_LIMIT = 99_999_999

export const createInterpreter = (
  commands: readonly EventCommand[],
  sourceEventId: number | null,
): Interpreter => ({
  sourceEventId,
  stack: [{ commands, index: 0 }],
  waitTicks: 0,
  waitingFor: null,
})

export const conditionHolds = (state: Runtime['state'], condition: Condition): boolean => {
  if (condition.type === 'switch') {
    return (state.switches[condition.switchId] ?? false) === condition.equals
  }
  if (condition.type === 'item') {
    return (state.inventory[condition.itemId] ?? 0) >= condition.count
  }
  if (condition.type === 'gold') return state.gold >= condition.amount
  const value = state.variables[condition.variableId] ?? 0
  switch (condition.comparator) {
    case '==':
      return value === condition.value
    case '!=':
      return value !== condition.value
    case '>':
      return value > condition.value
    case '>=':
      return value >= condition.value
    case '<':
      return value < condition.value
    case '<=':
      return value <= condition.value
  }
}

export const setSwitch = (rt: Runtime, switchId: number, value: boolean): void => {
  if ((rt.state.switches[switchId] ?? false) === value) return
  rt.state.switches[switchId] = value
  rt.state.pagesDirty = true
  rt.bus.emit('switchChanged', { switchId, value })
}

export const setVariable = (rt: Runtime, variableId: number, value: number): void => {
  const clamped = Math.max(-VARIABLE_LIMIT, Math.min(VARIABLE_LIMIT, value))
  if ((rt.state.variables[variableId] ?? 0) === clamped) return
  rt.state.variables[variableId] = clamped
  rt.state.pagesDirty = true
  rt.bus.emit('variableChanged', { variableId, value: clamped })
}

const heal = (
  rt: Runtime,
  { actorId, restore, amount }: Extract<LeafCommand, { command: 'Heal' }>,
): void => {
  const members = rt.state.party.filter((member) => (actorId ?? member.actorId) === member.actorId)
  members.forEach((member) => {
    const stats = partyMemberStats(rt.project, member)
    if (!stats) return
    const filled = (now: number, most: number): number =>
      Math.max(now, Math.min(most, now + (amount ?? most)))
    if (restore !== 'mp') member.hp = filled(member.hp, stats.maxHp)
    if (restore !== 'hp') member.mp = filled(member.mp, stats.maxMp)
  })
}

const ask = (rt: Runtime, interpreter: Interpreter, command: ChoicesCommand): void => {
  const prompt = {
    face: command.face,
    text: command.text,
    options: command.options.map((option) => option.text),
    menu: createMenu(command.options.length),
  }
  rt.state.choices = prompt
  interpreter.waitingFor = 'choice'
  rt.bus.emit('choices', prompt)
}

const startBattle = (rt: Runtime, interpreter: Interpreter, command: StartBattleCommand): void => {
  const battle = createBattle(rt, command)
  // Every member has at least 1 HP outside battles, so there is always somebody to fight.
  if (!battle) return
  rt.state.battle = battle
  interpreter.waitingFor = 'battle'
  rt.bus.emit('battleStarted', battle.state)
}

const cueOf = ({ name, volume, pitch }: AudioCue): AudioCue => ({ name, volume, pitch })

const execute = (rt: Runtime, interpreter: Interpreter, command: EventCommand): void => {
  switch (command.command) {
    case 'ShowText': {
      const message = { face: command.face, text: command.text }
      rt.state.message = message
      interpreter.waitingFor = 'message'
      rt.bus.emit('message', message)
      return
    }
    case 'Wait':
      interpreter.waitTicks = command.frames
      return
    case 'ConditionalBranch': {
      const branch = conditionHolds(rt.state, command.condition) ? command.then : command.else
      interpreter.stack.push({ commands: branch, index: 0 })
      return
    }
    case 'SetSwitch':
      setSwitch(rt, command.switchId, command.value)
      return
    case 'SetVariable': {
      const current = rt.state.variables[command.variableId] ?? 0
      const next =
        command.operation === 'set'
          ? command.value
          : command.operation === 'add'
            ? current + command.value
            : command.operation === 'subtract'
              ? current - command.value
              : current * command.value
      setVariable(rt, command.variableId, next)
      return
    }
    case 'Choices':
      ask(rt, interpreter, command)
      return
    case 'StartBattle':
      startBattle(rt, interpreter, command)
      return
    case 'ChangeItems':
      changeItems(rt, command.itemId, command.operation === 'give' ? command.count : -command.count)
      return
    case 'ChangeGold':
      changeGold(rt, command.operation === 'give' ? command.amount : -command.amount)
      return
    case 'ChangeParty':
      if (command.operation === 'add') addMember(rt, command.actorId)
      else removeMember(rt, command.actorId)
      return
    case 'Heal':
      heal(rt, command)
      return
    case 'TransferPlayer':
      rt.transferPlayer(command.mapId, command.x, command.y, command.direction)
      return
    case 'PlayBGM':
      rt.state.currentBgm = command.name
      rt.audio.play('bgm', cueOf(command))
      return
    case 'PlayBGS':
      rt.state.currentBgs = command.name
      rt.audio.play('bgs', cueOf(command))
      return
    case 'PlayME':
      rt.audio.play('me', cueOf(command))
      return
    case 'PlaySE':
      rt.audio.play('se', cueOf(command))
      return
  }
}

type StepResult = { readonly finished: boolean; readonly inputUsed: boolean }

/** The command whose wait an interpreter is in: the last one it started. */
const currentCommand = (interpreter: Interpreter): EventCommand | undefined => {
  const frame = interpreter.stack.at(-1)
  return frame?.commands[frame.index - 1]
}

/** Moves the cursor of the open question, and goes into the option that is picked. */
const stepChoice = (rt: Runtime, interpreter: Interpreter, input: GameInput): StepResult => {
  const waiting = { finished: false, inputUsed: false }
  const prompt = rt.state.choices
  const command = currentCommand(interpreter)
  if (!prompt || command?.command !== 'Choices') return waiting
  const outcome = stepMenu(prompt.menu, input)
  if (outcome === 'moved') rt.bus.emit('choiceMoved', prompt)
  if (outcome === null || outcome === 'moved') return waiting
  if (outcome === 'cancel' && command.cancelOption === undefined) return waiting

  const index = outcome === 'cancel' ? (command.cancelOption ?? 1) - 1 : prompt.menu.index
  interpreter.waitingFor = null
  interpreter.stack.push({ commands: command.options[index]?.commands ?? [], index: 0 })
  rt.state.choices = null
  rt.bus.emit('choicesClosed', { index })
  return { finished: false, inputUsed: true }
}

/** Advances the battle, and goes into the branch for how it ended. */
const stepBattle = (rt: Runtime, interpreter: Interpreter, input: GameInput): StepResult => {
  const command = currentCommand(interpreter)
  const result = rt.state.battle?.step(input)
  if (!result || command?.command !== 'StartBattle') return { finished: false, inputUsed: false }
  interpreter.waitingFor = null
  rt.state.battle = null
  rt.bus.emit('battleEnded', { result })
  if (result === 'lose' && command.lose.length === 0) {
    // The rest of the event belongs to a game that is over.
    interpreter.stack.splice(0)
    rt.restart()
  } else interpreter.stack.push({ commands: command[result], index: 0 })
  return { finished: false, inputUsed: true }
}

/**
 * Advances an interpreter by one tick. `finished` is true once it has run out of commands. A press
 * that dismissed a message or picked an option is reported as used, so nothing else reacts to it.
 */
export const stepInterpreter = (
  rt: Runtime,
  interpreter: Interpreter,
  input: GameInput,
): StepResult => {
  if (interpreter.waitingFor === 'choice') return stepChoice(rt, interpreter, input)
  if (interpreter.waitingFor === 'battle') return stepBattle(rt, interpreter, input)
  if (interpreter.waitingFor === 'message') {
    if (!input.confirm) return { finished: false, inputUsed: false }
    interpreter.waitingFor = null
    rt.state.message = null
    rt.bus.emit('messageClosed')
    return { finished: false, inputUsed: true }
  }
  if (interpreter.waitTicks > 0) {
    interpreter.waitTicks -= 1
    return { finished: false, inputUsed: false }
  }

  while (interpreter.waitingFor === null && interpreter.waitTicks === 0) {
    const frame = interpreter.stack.at(-1)
    if (!frame) return { finished: true, inputUsed: false }
    const command = frame.commands[frame.index]
    if (command === undefined) {
      interpreter.stack.pop()
      continue
    }
    frame.index += 1
    execute(rt, interpreter, command)
  }
  return { finished: false, inputUsed: false }
}
