import { type Direction } from '@rpgstudio/core'

import { type GameInput } from '../game/types.ts'

const DIRECTION_KEYS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
}

const CONFIRM_KEYS: ReadonlySet<string> = new Set(['Enter', 'Space', 'KeyZ'])
// Not Escape: it leaves full screen in a browser and pauses the game in the editor's Play tab.
const CANCEL_KEYS: ReadonlySet<string> = new Set(['Backspace', 'KeyX'])

/** Anything that can supply the game's input once per tick. */
export interface PlayerInput {
  /** The input for the next tick. A confirm or cancel press is reported exactly once. */
  poll: () => GameInput
  dispose: () => void
}

export type KeyboardInput = PlayerInput

/**
 * Combines input sources (keyboard, gamepad and touch pad) into one. Every source is polled
 * each tick so none keeps a stale press; the first source holding a direction wins,
 * and a confirm or cancel from any source counts.
 */
export const mergeInputs = (...sources: readonly PlayerInput[]): PlayerInput => ({
  poll: () => {
    const polled = sources.map((source) => source.poll())
    return {
      direction: polled.find((input) => input.direction !== null)?.direction ?? null,
      confirm: polled.some((input) => input.confirm),
      cancel: polled.some((input) => input.cancel ?? false),
    }
  },
  dispose: () => {
    sources.forEach((source) => {
      source.dispose()
    })
  },
})

/** Anything key events can be listened to on: `window` for a game page, a focusable element in the editor. */
export interface KeyTarget {
  addEventListener: (type: string, listener: (event: KeyboardEvent) => void) => void
  removeEventListener: (type: string, listener: (event: KeyboardEvent) => void) => void
}

/**
 * Reads arrows/WASD for movement, Enter/Space/Z to confirm and X/Backspace to cancel. When several
 * direction keys are held the most recently pressed one wins, which feels
 * right when changing direction without lifting the previous key.
 */
export const createKeyboardInput = (target: KeyTarget): KeyboardInput => {
  let held: readonly Direction[] = []
  /** A direction pressed since the last poll, so a tap shorter than one frame still counts. */
  let tapped: Direction | null = null
  let confirmPressed = false
  let cancelPressed = false

  const onKeyDown = (event: KeyboardEvent): void => {
    // A chord belongs to the host page (undo, save, browser shortcuts), never to the game.
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const direction = DIRECTION_KEYS[event.code]
    if (direction) {
      event.preventDefault()
      held = [...held.filter((d) => d !== direction), direction]
      tapped = direction
    } else if (CONFIRM_KEYS.has(event.code)) {
      event.preventDefault()
      if (!event.repeat) confirmPressed = true
    } else if (CANCEL_KEYS.has(event.code)) {
      event.preventDefault()
      if (!event.repeat) cancelPressed = true
    }
  }
  const onKeyUp = (event: KeyboardEvent): void => {
    const direction = DIRECTION_KEYS[event.code]
    if (direction) {
      // Both keys mapped to one direction (W and ArrowUp) release it together.
      held = held.filter((d) => d !== direction)
    }
  }

  target.addEventListener('keydown', onKeyDown)
  target.addEventListener('keyup', onKeyUp)

  return {
    poll: () => {
      const input: GameInput = {
        direction: held.at(-1) ?? tapped,
        confirm: confirmPressed,
        cancel: cancelPressed,
      }
      tapped = null
      confirmPressed = false
      cancelPressed = false
      return input
    },
    dispose: () => {
      target.removeEventListener('keydown', onKeyDown)
      target.removeEventListener('keyup', onKeyUp)
    },
  }
}
