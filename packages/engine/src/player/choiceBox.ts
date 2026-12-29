import { type EventBus } from '@rpgstudio/core'

import { type ChoicePrompt, type GameEventMap } from '../game/types.ts'
import { WINDOW_STYLE } from './messageBox.ts'
import { createOptionList } from './optionList.ts'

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
    const list = createOptionList(
      doc,
      question.textContent || 'Choices',
      options.map((label) => ({ label })),
      menu.index,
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
