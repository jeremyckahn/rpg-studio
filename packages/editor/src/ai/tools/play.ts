import { PlaytestSetupSchema, PlaytestStepSchema, runPlaytest } from '@rpgstudio/engine'
import { type Tool, defineTool } from '@rpgstudio/harness'
import { z } from 'zod'

import { describePreview } from '../../preview/previewHub.ts'
import { type ToolHost, toText } from '../toolHost.ts'

export const playTools = (host: ToolHost): readonly Tool[] => [
  defineTool({
    name: 'playtest',
    description:
      'Plays the game in the background, without a screen, by following steps, and tells you what a player would have seen. Use it to prove that quests, doors and cutscenes work. Plugins do not run in it.',
    kind: 'read',
    parameters: z.strictObject({
      steps: z.array(PlaytestStepSchema).min(1).max(200),
      setup: PlaytestSetupSchema.optional(),
    }),
    summarize: ({ steps }) => `Plays ${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`,
    execute: ({ steps, setup }) => {
      const { passed, problem, stepsRun, transcript, end } = runPlaytest(
        host.project(),
        steps,
        setup,
      )
      return [
        passed ? 'PASSED' : `FAILED after ${stepsRun} steps: ${problem ?? 'unknown problem'}`,
        'What happened:',
        ...(transcript.length > 0 ? transcript : ['nothing']),
        `At the end: ${toText(end)}`,
      ].join('\n')
    },
  }),
  defineTool({
    name: 'play_state',
    description:
      'What the game in the user’s Play tab is doing right now: whether it runs, errors, the map, switches, variables, message. Status `untrusted` means it waits for the user to allow the project’s plugins, which only they can do.',
    kind: 'read',
    parameters: z.strictObject({}),
    execute: () => toText(describePreview(host.preview?.current() ?? null)),
  }),
]
