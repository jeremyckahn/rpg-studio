import { MAX_GOLD, MAX_ITEM_COUNT } from '@rpgstudio/core'

import { type Runtime } from './types.ts'

/** Gives (or, with a negative `change`, takes) items. The party never holds fewer than none. */
export const changeItems = (rt: Runtime, itemId: number, change: number): void => {
  const { inventory } = rt.state
  const before = inventory[itemId] ?? 0
  // A plugin may have put more than the limit there; giving must not take that away.
  const most = Math.max(before, MAX_ITEM_COUNT)
  const count = Math.max(0, Math.min(most, before + change))
  if (count === before) return
  // A save lists only what is carried, so an item that runs out is taken off the list.
  if (count === 0) delete inventory[itemId]
  else inventory[itemId] = count
  rt.state.pagesDirty = true
  rt.bus.emit('itemsChanged', { itemId, count })
}

export const changeGold = (rt: Runtime, change: number): void => {
  const before = rt.state.gold
  const gold = Math.max(0, Math.min(Math.max(before, MAX_GOLD), before + change))
  if (gold === before) return
  rt.state.gold = gold
  rt.state.pagesDirty = true
  rt.bus.emit('goldChanged', { gold })
}
