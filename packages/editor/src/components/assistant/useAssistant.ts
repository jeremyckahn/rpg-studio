import { useSyncExternalStore } from 'react'

import { type Assistant, type AssistantState } from '../../ai/assistant.ts'
import { useServices } from '../services.tsx'

export const useAssistant = (): {
  readonly assistant: Assistant
  readonly state: AssistantState
} => {
  const { assistant } = useServices()
  return { assistant, state: useSyncExternalStore(assistant.subscribe, assistant.getState) }
}
