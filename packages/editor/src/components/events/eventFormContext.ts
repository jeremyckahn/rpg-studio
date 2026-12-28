import { type Tilemap } from '@rpgstudio/core'
import { createContext, use } from 'react'

import { type Names } from './schemaForm.ts'

export type Flag = 'switch' | 'variable'

/** What the pickers inside the event editor choose from, supplied once by the dialog. */
export interface EventForm {
  /** The map the event is on. */
  readonly map: Tilemap
  readonly maps: readonly Tilemap[]
  readonly assetPaths: readonly string[]
  readonly names: Names
  /** Switch and variable ids that are named or in use, this unsaved event included. */
  readonly known: Readonly<Record<Flag, readonly number[]>>
  /** Names a switch or variable. Kept with the event's other changes until it is saved. */
  readonly rename: (flag: Flag, id: number, name: string) => void
}

export const EventFormContext = createContext<EventForm | null>(null)

export const useEventForm = (): EventForm => {
  const form = use(EventFormContext)
  if (!form) throw new Error('useEventForm must be used inside the event editor')
  return form
}
