import { type Direction } from '@rpgstudio/core'

import { type PlayerInput } from './input.ts'

/** How far a stick must be pushed before it counts. */
const STICK_THRESHOLD = 0.5

/** Button numbers of the W3C "standard" layout. */
const CONFIRM = 0
const CANCEL = 1
const DPAD: readonly (readonly [button: number, direction: Direction])[] = [
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
]

const stickDirection = (x: number, y: number): Direction | null => {
  if (Math.max(Math.abs(x), Math.abs(y)) < STICK_THRESHOLD) return null
  if (Math.abs(x) > Math.abs(y)) return x > 0 ? 'right' : 'left'
  return y > 0 ? 'down' : 'up'
}

type Pad = Pick<Gamepad, 'axes' | 'buttons'>

/** The connected gamepads, or none where the browser has no support or forbids it. */
const connectedPads = (): readonly (Pad | null)[] => {
  try {
    return typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : []
  } catch {
    return [] // A page may be embedded without permission to use gamepads.
  }
}

/**
 * Reads every connected gamepad: the D-pad or left stick to move, the bottom button (A) to confirm
 * and the right one (B) to cancel. Gamepads send no events, so presses are found by comparing polls.
 */
export const createGamepadInput = (
  read: () => readonly (Pad | null)[] = connectedPads,
): PlayerInput => {
  // As if pressed, so that a button already down when the game starts does nothing.
  let before = { confirm: true, cancel: true }
  return {
    poll: () => {
      const pads = read().filter((pad): pad is Pad => pad !== null)
      const pressed = (button: number): boolean =>
        pads.some((pad) => pad.buttons[button]?.pressed ?? false)
      const now = { confirm: pressed(CONFIRM), cancel: pressed(CANCEL) }
      const input = {
        direction:
          DPAD.find(([button]) => pressed(button))?.[1] ??
          pads
            .map((pad) => stickDirection(pad.axes[0] ?? 0, pad.axes[1] ?? 0))
            .find((direction) => direction !== null) ??
          null,
        confirm: now.confirm && !before.confirm,
        cancel: now.cancel && !before.cancel,
      }
      before = now
      return input
    },
    dispose: () => undefined,
  }
}
