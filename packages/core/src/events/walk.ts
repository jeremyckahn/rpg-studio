import { type EventCommand } from '../schemas/event.ts'

/** The command lists directly inside a command: the arms of a branch, what follows each choice or each end of a battle. */
export const nestedCommands = (command: EventCommand): readonly (readonly EventCommand[])[] => {
  switch (command.command) {
    case 'ConditionalBranch':
      return [command.then, command.else]
    case 'Choices':
      return command.options.map((option) => option.commands)
    case 'StartBattle':
      return [command.win, command.lose, command.flee]
    default:
      return []
  }
}

/** Every command in `commands`, descending into every nested list. */
export const flattenCommands = (commands: readonly EventCommand[]): EventCommand[] =>
  commands.flatMap((command) => [command, ...nestedCommands(command).flatMap(flattenCommands)])
