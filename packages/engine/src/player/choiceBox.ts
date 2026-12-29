import { type EventBus } from '@rpgstudio/core'

import { type ChoicePrompt, type GameEventMap } from '../game/types.ts'
import { WINDOW_STYLE } from './messageBox.ts'

export interface ChoiceBox {
  readonly element: HTMLElement
  dispose: () => void
}

/** A DOM overlay that shows the question an event is asking, with the cursor on one option. */
export const createChoiceBox = (parent: HTMLElement, bus: EventBus<GameEventMap>): ChoiceBox => {
  const doc = parent.ownerDocument
  const element = doc.createElement('div')
  element.setAttribute('data-choices', '')
  element.setAttribute('style', `${WINDOW_STYLE};display:none`)
  parent.append(element)

  const show = ({ face, text, options, menu }: ChoicePrompt): void => {
    const question = doc.createElement('div')
    question.setAttribute('aria-live', 'polite')
    question.textContent = text ? (face ? `${face}: ${text}` : text) : (face ?? '')
    const list = doc.createElement('div')
    list.setAttribute('role', 'listbox')
    list.setAttribute('aria-label', question.textContent || 'Choices')
    list.append(
      ...options.map((option, index) => {
        const selected = index === menu.index
        const row = doc.createElement('div')
        row.setAttribute('role', 'option')
        row.setAttribute('aria-selected', String(selected))
        row.textContent = option
        row.setAttribute(
          'style',
          `padding:2px 8px;border-radius:4px;${selected ? 'background:#dfe6ff;color:#080c28' : ''}`,
        )
        return row
      }),
    )
    element.replaceChildren(...(question.textContent ? [question] : []), list)
    element.style.display = 'block'
  }
  const stopShown = bus.on('choices', show)
  const stopMoved = bus.on('choiceMoved', show)
  const stopClosed = bus.on('choicesClosed', () => {
    element.replaceChildren()
    element.style.display = 'none'
  })

  return {
    element,
    dispose: () => {
      stopShown()
      stopMoved()
      stopClosed()
      element.remove()
    },
  }
}
