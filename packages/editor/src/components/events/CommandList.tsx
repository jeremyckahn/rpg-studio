import AddIcon from '@mui/icons-material/Add'
import ArrowDownward from '@mui/icons-material/ArrowDownward'
import ArrowUpward from '@mui/icons-material/ArrowUpward'
import ContentCopy from '@mui/icons-material/ContentCopy'
import DeleteIcon from '@mui/icons-material/Delete'
import {
  Box,
  Button,
  ButtonBase,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  type ChoicesCommand,
  type EventCommand,
  type EventCommandName,
  MAX_CHOICES,
  MIN_CHOICES,
} from '@rpgstudio/core'
import { type ReactNode, useState } from 'react'

import { useEventForm } from './eventFormContext.ts'
import { SchemaFields } from './SchemaFields.tsx'
import {
  COMMAND_NAMES,
  addOption,
  blankCommand,
  branchesOf,
  commandFields,
  describeCommand,
  humanize,
  removeOption,
} from './schemaForm.ts'

/** A button that opens the list of commands and reports the chosen one. */
const CommandMenu = ({
  label,
  text,
  onPick,
}: {
  label: string
  text: string
  onPick: (name: EventCommandName) => void
}) => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  return (
    <>
      <Button
        size="small"
        startIcon={<AddIcon />}
        aria-label={label}
        aria-haspopup="menu"
        onClick={(event) => {
          setAnchor(event.currentTarget)
        }}
      >
        {text}
      </Button>
      <Menu
        open={anchor !== null}
        anchorEl={anchor}
        onClose={() => {
          setAnchor(null)
        }}
      >
        {COMMAND_NAMES.map((name) => (
          <MenuItem
            key={name}
            onClick={() => {
              setAnchor(null)
              onPick(name)
            }}
          >
            {humanize(name)}
          </MenuItem>
        ))}
      </Menu>
    </>
  )
}

const RowAction = ({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) => (
  <Tooltip title={label}>
    <span>
      <IconButton size="small" aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </IconButton>
    </span>
  </Tooltip>
)

/** The options of a question. What follows each one is a command list below the form. */
const ChoiceOptions = ({
  command,
  onChange,
}: {
  command: ChoicesCommand
  onChange: (command: ChoicesCommand) => void
}) => (
  <Stack spacing={1}>
    {command.options.map((option, index) => (
      <Stack key={index} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <TextField
          size="small"
          label={`Option ${index + 1}`}
          value={option.text}
          slotProps={{ htmlInput: { maxLength: 64 } }}
          onChange={(event) => {
            onChange({
              ...command,
              options: command.options.toSpliced(index, 1, { ...option, text: event.target.value }),
            })
          }}
          sx={{ flex: 1 }}
        />
        <RowAction
          label={`Delete option ${index + 1}`}
          disabled={command.options.length <= MIN_CHOICES}
          onClick={() => {
            onChange(removeOption(command, index))
          }}
        >
          <DeleteIcon fontSize="small" />
        </RowAction>
      </Stack>
    ))}
    <Button
      size="small"
      startIcon={<AddIcon />}
      disabled={command.options.length >= MAX_CHOICES}
      onClick={() => {
        onChange(addOption(command))
      }}
      sx={{ alignSelf: 'flex-start' }}
    >
      Add option
    </Button>
  </Stack>
)

interface CommandListProps {
  /** Names the list for screen readers: "Commands", "Then", "Else". */
  label: string
  /** Where this list is in the page, e.g. `2.then.`; `''` for the page's own list. */
  path: string
  commands: readonly EventCommand[]
  onChange: (commands: EventCommand[]) => void
  /** Path of the one command whose form is open, anywhere in the page. */
  open: string | null
  onOpen: (path: string | null) => void
}

/** An ordered list of commands. Clicking one opens its form; branches hold two more lists. */
export const CommandList = ({
  label,
  path,
  commands,
  onChange,
  open,
  onOpen,
}: CommandListProps) => {
  const { map, names } = useEventForm()

  const insert = (index: number, command: EventCommand): void => {
    onChange(commands.toSpliced(index, 0, command))
    onOpen(`${path}${index}`)
  }
  const replace = (index: number, command: EventCommand): void => {
    onChange(commands.toSpliced(index, 1, command))
  }
  const move = (index: number, to: number): void => {
    const command = commands[index]
    if (!command) return
    onChange(commands.toSpliced(index, 1).toSpliced(to, 0, command))
    onOpen(`${path}${to}`)
  }

  return (
    <Box role="group" aria-label={label}>
      <Stack component="ol" spacing={0.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {commands.map((command, index) => {
          const id = `${path}${index}`
          const expanded = open === id
          return (
            <Box
              component="li"
              key={index}
              sx={{
                border: 1,
                borderColor: expanded ? 'primary.main' : 'divider',
                borderRadius: 1,
              }}
            >
              <ButtonBase
                aria-expanded={expanded}
                onClick={() => {
                  onOpen(expanded ? null : id)
                }}
                sx={{ width: '100%', justifyContent: 'flex-start', px: 1, py: 0.75 }}
              >
                <Typography variant="body2" noWrap>
                  {describeCommand(command, names)}
                </Typography>
              </ButtonBase>
              {expanded ? (
                <Stack spacing={1} sx={{ px: 1, pt: 1, pb: 0.5 }}>
                  <SchemaFields
                    fields={commandFields(command)}
                    record={command}
                    onChange={(next) => {
                      replace(index, next)
                    }}
                  />
                  {command.command === 'Choices' ? (
                    <ChoiceOptions
                      command={command}
                      onChange={(next) => {
                        replace(index, next)
                      }}
                    />
                  ) : null}
                  <Stack direction="row" sx={{ alignItems: 'center' }}>
                    <CommandMenu
                      label="Insert a command below"
                      text="Insert below"
                      onPick={(name) => {
                        insert(index + 1, blankCommand(name, map, names))
                      }}
                    />
                    <Box sx={{ flex: 1 }} />
                    <RowAction
                      label="Move command up"
                      disabled={index === 0}
                      onClick={() => {
                        move(index, index - 1)
                      }}
                    >
                      <ArrowUpward fontSize="small" />
                    </RowAction>
                    <RowAction
                      label="Move command down"
                      disabled={index === commands.length - 1}
                      onClick={() => {
                        move(index, index + 1)
                      }}
                    >
                      <ArrowDownward fontSize="small" />
                    </RowAction>
                    <RowAction
                      label="Duplicate command"
                      onClick={() => {
                        insert(index + 1, command)
                      }}
                    >
                      <ContentCopy fontSize="small" />
                    </RowAction>
                    <RowAction
                      label="Delete command"
                      onClick={() => {
                        onChange(commands.toSpliced(index, 1))
                        onOpen(null)
                      }}
                    >
                      <DeleteIcon fontSize="small" />
                    </RowAction>
                  </Stack>
                </Stack>
              ) : null}
              {branchesOf(command).map((branch) => (
                <Box key={branch.key} sx={{ pl: 1.5, pr: 0.5, pb: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">
                    {branch.label}
                  </Typography>
                  <CommandList
                    label={branch.label}
                    path={`${id}.${branch.key}.`}
                    commands={branch.commands}
                    onChange={(next) => {
                      replace(index, branch.replace(next))
                    }}
                    open={open}
                    onOpen={onOpen}
                  />
                </Box>
              ))}
            </Box>
          )
        })}
      </Stack>
      <CommandMenu
        label={
          path === ''
            ? 'Add command'
            : `Add command to ${label.charAt(0).toLowerCase()}${label.slice(1)}`
        }
        text="Add command"
        onPick={(name) => {
          insert(commands.length, blankCommand(name, map, names))
        }}
      />
    </Box>
  )
}
