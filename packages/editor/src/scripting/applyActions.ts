import {
  type Project,
  type ProjectAction,
  ProjectActionSchema,
  type Result,
  fail,
  ok,
} from '@rpgstudio/core'

import { type EditorStoreHandle, applyProjectAction } from '../store/index.ts'

const describe = (action: unknown, index: number): string => {
  const type =
    typeof action === 'object' &&
    action !== null &&
    'type' in action &&
    typeof action.type === 'string'
      ? action.type
      : 'unknown action'
  return `Action ${index + 1} (${type})`
}

const parseAll = (
  inputs: readonly unknown[],
  group: string | undefined,
): Result<readonly ProjectAction[]> => {
  const checked = inputs.map((input, index) => ({
    input,
    index,
    result: ProjectActionSchema.safeParse(input),
  }))
  const invalid = checked.find(({ result }) => !result.success)
  if (invalid && !invalid.result.success) {
    const issue = invalid.result.error.issues[0]
    return fail(
      `${describe(invalid.input, invalid.index)} is invalid: ${issue ? `${issue.path.join('.') || 'action'}: ${issue.message}` : 'unknown error'}`,
    )
  }
  return ok(
    checked.flatMap(({ result }) =>
      result.success
        ? [
            group === undefined
              ? result.data
              : { ...result.data, meta: { historyGroup: result.data.meta?.historyGroup ?? group } },
          ]
        : [],
    ),
  )
}

/**
 * The one door for project changes that do not come from the UI: the AI assistant's tools and
 * the console API. Each input is validated by its Zod schema, then the whole list is tried on
 * a working copy, so a failure halfway applies nothing and says which action was refused and
 * why. Actions that share `group` are one undo step.
 */
export const applyActions = (
  { store }: EditorStoreHandle,
  inputs: readonly unknown[],
  group?: string,
): Result<{ readonly project: Project; readonly applied: number; readonly revision: number }> => {
  const parsed = parseAll(inputs, group)
  if (!parsed.success) return parsed

  let working = store.getState().project.data
  for (const [index, action] of parsed.data.entries()) {
    const result = applyProjectAction(working, action)
    if (!result.success) return fail(`${describe(action, index)} was refused: ${result.error}`)
    working = result.data
  }
  parsed.data.forEach((action) => {
    store.dispatch(action)
  })
  const { data: project, revision } = store.getState().project
  return ok({ project, applied: parsed.data.length, revision })
}
