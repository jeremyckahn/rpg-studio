import { type Direction } from '@rpgstudio/core'

import { type GameInput } from './types.ts'

/** Ticks a direction is held before the cursor starts repeating, and between repeats. */
const REPEAT_DELAY = 24
const REPEAT_EVERY = 6

/** A list the player moves a cursor through: the choices of an event, a menu of a battle. */
export interface Menu {
  readonly size: number
  index: number
  /** `undefined` until the first tick, so a key held since before the menu opened moves nothing. */
  held: Direction | null | undefined
  heldTicks: number
}

export type MenuOutcome = 'moved' | 'confirm' | 'cancel' | null

export const createMenu = (size: number, index = 0): Menu => ({
  size,
  index,
  held: undefined,
  heldTicks: 0,
})

/** Advances a menu by one tick. Up and left go back, down and right go on; the ends are joined. */
export const stepMenu = (menu: Menu, input: GameInput): MenuOutcome => {
  if (input.confirm) return 'confirm'
  if (input.cancel) return 'cancel'
  const first = menu.held === undefined
  const { direction } = input
  if (direction !== menu.held) {
    menu.held = direction
    menu.heldTicks = 0
    if (first) return null
  } else {
    menu.heldTicks += 1
    const repeating = menu.heldTicks - REPEAT_DELAY
    if (repeating < 0 || repeating % REPEAT_EVERY !== 0) return null
  }
  if (direction === null || menu.size < 2) return null
  const step = direction === 'up' || direction === 'left' ? -1 : 1
  menu.index = (menu.index + step + menu.size) % menu.size
  return 'moved'
}
