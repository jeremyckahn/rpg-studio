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
  Tooltip,
  Typography,
} from '@mui/material'
import { type EventCommand, type EventCommandName } from '@rpgstudio/core'
import { type ReactNode, useState } from 'react'

import { useEventForm } from './eventFormContext.ts'
import { SchemaFields } from './SchemaFields.tsx'
import {
  COMMAND_NAMES,
  blankCommand,
  commandFields,
  describeCommand,
  humanize,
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
                  <Stack direction="row" sx={{ alignItems: 'center' }}>
                    <CommandMenu
                      label="Insert a command below"
                      text="Insert below"
                      onPick={(name) => {
                        insert(index + 1, blankCommand(name, map))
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
              {command.command === 'ConditionalBranch'
                ? (['then', 'else'] as const).map((arm) => (
                    <Box key={arm} sx={{ pl: 1.5, pr: 0.5, pb: 0.5 }}>
                      <Typography variant="caption" color="text.secondary">
                        {humanize(arm)}
                      </Typography>
                      <CommandList
                        label={humanize(arm)}
                        path={`${id}.${arm}.`}
                        commands={command[arm]}
                        onChange={(next) => {
                          replace(index, { ...command, [arm]: next })
                        }}
                        open={open}
                        onOpen={onOpen}
                      />
                    </Box>
                  ))
                : null}
            </Box>
          )
        })}
      </Stack>
      <CommandMenu
        label={path === '' ? 'Add command' : `Add command to ${label.toLowerCase()}`}
        text="Add command"
        onPick={(name) => {
          insert(commands.length, blankCommand(name, map))
        }}
      />
    </Box>
  )
}
