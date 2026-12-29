import AddIcon from '@mui/icons-material/Add'
import ArrowBack from '@mui/icons-material/ArrowBack'
import ArrowForward from '@mui/icons-material/ArrowForward'
import ContentCopy from '@mui/icons-material/ContentCopy'
import DeleteIcon from '@mui/icons-material/Delete'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  type EventPage,
  EventPageSchema,
  type MapEvent,
  MapEventSchema,
  type ProjectAction,
  type Tilemap,
} from '@rpgstudio/core'
import { useMemo, useState } from 'react'

import { applyProjectAction, selectEditedEventMap } from '../../store/index.ts'
import { editorUiSlice } from '../../store/slices/editorUi.ts'
import { projectActions } from '../../store/slices/project.ts'
import { useAppDispatch, useAppSelector } from '../services.tsx'
import { useLayoutMode } from '../useLayoutMode.ts'
import { CommandList } from './CommandList.tsx'
import { type EventForm, EventFormContext, useEventForm } from './eventFormContext.ts'
import { GraphicFields } from './GraphicFields.tsx'
import { ConditionFields, NumberField, SchemaFields } from './SchemaFields.tsx'
import {
  blankCondition,
  collectIds,
  describeProblem,
  formFields,
  knownIds,
  setField,
  withName,
} from './schemaForm.ts'

const MAX_PAGES = 32
/** Everything about a page but the parts with an editor of their own. */
const PAGE_FIELDS = formFields(EventPageSchema).filter(
  (field) => !['conditions', 'graphic', 'commands'].includes(field.field),
)
const BLANK_PAGE: EventPage = EventPageSchema.parse({})

const Heading = ({ children }: { children: string }) => (
  <Typography variant="overline" component="h3" color="text.secondary">
    {children}
  </Typography>
)

const PageEditor = ({
  page,
  onChange,
}: {
  page: EventPage
  onChange: (page: EventPage) => void
}) => {
  const [open, setOpen] = useState<string | null>(null)
  const { names } = useEventForm()
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
      <Stack spacing={2} sx={{ flex: 2, minWidth: 0 }}>
        <Box role="group" aria-label="Conditions">
          <Heading>Conditions</Heading>
          <Typography variant="caption" component="p" color="text.secondary">
            {page.conditions.length === 0
              ? 'None: this page can always be used.'
              : 'All must be true for this page to be used.'}
          </Typography>
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            {page.conditions.map((condition, index) => (
              <Stack key={index} direction="row" spacing={0.5} sx={{ alignItems: 'flex-start' }}>
                <ConditionFields
                  condition={condition}
                  onChange={(next) => {
                    onChange({ ...page, conditions: page.conditions.toSpliced(index, 1, next) })
                  }}
                />
                <IconButton
                  size="small"
                  aria-label={`Delete condition ${index + 1}`}
                  onClick={() => {
                    onChange({ ...page, conditions: page.conditions.toSpliced(index, 1) })
                  }}
                >
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Stack>
            ))}
          </Stack>
          <Button
            size="small"
            startIcon={<AddIcon />}
            onClick={() => {
              onChange({
                ...page,
                conditions: [...page.conditions, blankCondition('switch', names)],
              })
            }}
          >
            Add condition
          </Button>
        </Box>
        <Box>
          <Heading>Behaviour</Heading>
          <Box sx={{ mt: 1 }}>
            <SchemaFields fields={PAGE_FIELDS} record={page} onChange={onChange} />
          </Box>
        </Box>
        <Box>
          <Heading>Graphic</Heading>
          <Box sx={{ mt: 1 }}>
            <GraphicFields
              graphic={page.graphic}
              onChange={(graphic) => {
                onChange({ ...page, graphic })
              }}
            />
          </Box>
        </Box>
      </Stack>
      <Box sx={{ flex: 3, minWidth: 0 }}>
        <Heading>Commands</Heading>
        <Box sx={{ mt: 1 }}>
          <CommandList
            label="Commands"
            path=""
            commands={page.commands}
            onChange={(commands) => {
              onChange({ ...page, commands })
            }}
            open={open}
            onOpen={setOpen}
          />
        </Box>
      </Box>
    </Stack>
  )
}

/** The event's pages as tabs, with the buttons that add, copy, move and delete them. */
const PagesEditor = ({
  pages,
  onChange,
}: {
  pages: readonly EventPage[]
  onChange: (pages: EventPage[]) => void
}) => {
  const [selected, setSelected] = useState(0)
  // Bumped when pages are rearranged, so no page inherits another's half-typed fields.
  const [arrangement, setArrangement] = useState(0)
  const page = pages[selected]
  const arrange = (next: EventPage[], show: number): void => {
    onChange(next)
    setSelected(show)
    setArrangement(arrangement + 1)
  }
  const move = (to: number): void => {
    if (page) arrange(pages.toSpliced(selected, 1).toSpliced(to, 0, page), to)
  }
  const full = pages.length >= MAX_PAGES
  const actions = [
    {
      label: 'Add page',
      icon: <AddIcon fontSize="small" />,
      disabled: full,
      run: () => {
        arrange([...pages, BLANK_PAGE], pages.length)
      },
    },
    {
      label: 'Copy page',
      icon: <ContentCopy fontSize="small" />,
      disabled: full,
      run: () => {
        if (page) arrange(pages.toSpliced(selected + 1, 0, page), selected + 1)
      },
    },
    {
      label: 'Move page left',
      icon: <ArrowBack fontSize="small" />,
      disabled: selected === 0,
      run: () => {
        move(selected - 1)
      },
    },
    {
      label: 'Move page right',
      icon: <ArrowForward fontSize="small" />,
      disabled: selected === pages.length - 1,
      run: () => {
        move(selected + 1)
      },
    },
    {
      label: 'Delete page',
      icon: <DeleteIcon fontSize="small" />,
      disabled: pages.length === 1,
      run: () => {
        arrange(pages.toSpliced(selected, 1), Math.min(selected, pages.length - 2))
      },
    },
  ]
  return (
    <Box>
      <Stack
        direction="row"
        sx={{
          alignItems: 'center',
          flexWrap: 'wrap',
          borderBottom: 1,
          borderColor: 'divider',
          mb: 2,
        }}
      >
        <Tabs
          value={selected}
          variant="scrollable"
          scrollButtons="auto"
          aria-label="Event pages"
          onChange={(_event, index: number) => {
            setSelected(index)
          }}
          sx={{ flex: 1, minWidth: 160 }}
        >
          {pages.map((_page, index) => (
            <Tab key={index} value={index} label={`Page ${index + 1}`} />
          ))}
        </Tabs>
        <Box role="group" aria-label="Page actions" sx={{ display: 'flex' }}>
          {actions.map(({ label, icon, disabled, run }) => (
            <Tooltip key={label} title={label}>
              <span>
                <IconButton size="small" aria-label={label} disabled={disabled} onClick={run}>
                  {icon}
                </IconButton>
              </span>
            </Tooltip>
          ))}
        </Box>
      </Stack>
      {page ? (
        <PageEditor
          key={`${arrangement}:${selected}`}
          page={page}
          onChange={(next) => {
            onChange(pages.toSpliced(selected, 1, next))
          }}
        />
      ) : null}
    </Box>
  )
}

const Editor = ({ map, stored }: { map: Tilemap; stored: MapEvent | undefined }) => {
  const dispatch = useAppDispatch()
  const { compact } = useLayoutMode()
  const project = useAppSelector((state) => state.project.data)
  const paths = useAppSelector((state) => state.assets.paths)
  const { meta, maps, database } = project
  const [initial] = useState(stored)
  const [draft, setDraft] = useState(stored)
  // Only the names changed here, so saving does not undo a name given elsewhere meanwhile.
  const [renamed, setRenamed] = useState<Record<'switch' | 'variable', Record<string, string>>>({
    switch: {},
    variable: {},
  })
  const [problem, setProblem] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const form = useMemo((): EventForm => {
    const merged = (names: Readonly<Record<string, string>>, changes: Record<string, string>) => ({
      ...names,
      ...changes,
    })
    const switches = merged(meta.switchNames, renamed.switch)
    const variables = merged(meta.variableNames, renamed.variable)
    const used = [maps, draft]
    return {
      map,
      maps,
      assetPaths: paths,
      names: {
        switches,
        variables,
        maps,
        items: database.items,
        actors: database.actors,
        enemies: database.enemies,
      },
      known: {
        switch: knownIds(switches, collectIds(used, 'switchId')),
        variable: knownIds(variables, collectIds(used, 'variableId')),
      },
      rename: (flag, id, name) => {
        setRenamed((names) => ({ ...names, [flag]: { ...names[flag], [id]: name } }))
      },
    }
  }, [map, maps, meta, database, paths, renamed, draft])

  if (!initial || !draft) return null

  const close = (): void => {
    dispatch(editorUiSlice.actions.eventEditorClosed())
  }
  const touched =
    draft !== initial ||
    [renamed.switch, renamed.variable].some((names) => Object.keys(names).length)
  const cancel = (): void => {
    if (touched) setConfirming(true)
    else close()
  }

  const save = (): void => {
    setConfirming(false)
    const parsed = MapEventSchema.safeParse(draft)
    if (!parsed.success) {
      setProblem(parsed.error.issues.slice(0, 3).map(describeProblem).join('\n'))
      return
    }
    const applyNames = (names: Readonly<Record<string, string>>, changes: Record<string, string>) =>
      Object.entries(changes).reduce((result, [id, name]) => withName(result, Number(id), name), {
        ...names,
      })
    const changes = {
      switchNames: applyNames(meta.switchNames, renamed.switch),
      variableNames: applyNames(meta.variableNames, renamed.variable),
    }
    const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
    const actions: readonly ProjectAction[] = [
      ...(same(changes.switchNames, meta.switchNames) &&
      same(changes.variableNames, meta.variableNames)
        ? []
        : [{ type: 'project/updateMeta', payload: { changes } } as const]),
      ...(same(parsed.data, stored)
        ? []
        : [
            {
              type: 'project/upsertMapEvent',
              payload: { mapId: map.id, event: parsed.data },
            } as const,
          ]),
    ]
    // Try everything on a copy first, so a refusal leaves the project as it was.
    const result = actions.reduce<ReturnType<typeof applyProjectAction>>(
      (working, action) => (working.success ? applyProjectAction(working.data, action) : working),
      { success: true, data: project },
    )
    if (!result.success) {
      setProblem(result.error)
      return
    }
    const group = `event-${Date.now().toString(36)}`
    actions.forEach((action) => {
      if (action.type === 'project/updateMeta') {
        dispatch(projectActions.updateMeta(action.payload, group))
      } else if (action.type === 'project/upsertMapEvent') {
        dispatch(projectActions.upsertMapEvent(action.payload, group))
      }
    })
    close()
  }

  return (
    <Dialog
      open
      fullScreen={compact}
      fullWidth
      maxWidth="lg"
      aria-labelledby="event-editor-title"
      onClose={(_event, reason) => {
        // A stray click beside the dialog must not raise a question about the work in it.
        if (reason === 'escapeKeyDown' || !touched) cancel()
      }}
    >
      <DialogTitle id="event-editor-title">{`Edit event ${draft.id} on ${map.name}`}</DialogTitle>
      <DialogContent dividers>
        <EventFormContext value={form}>
          <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 1.5, mb: 1 }}>
            <TextField
              size="small"
              label="Event name"
              value={draft.name}
              slotProps={{ htmlInput: { maxLength: 64 } }}
              onChange={(event) => {
                setDraft({ ...draft, name: event.target.value })
              }}
              sx={{ flex: '1 1 220px' }}
            />
            {(['x', 'y'] as const).map((axis) => (
              <NumberField
                key={axis}
                label={`Event ${axis.toUpperCase()}`}
                value={draft[axis]}
                min={0}
                max={(axis === 'x' ? map.width : map.height) - 1}
                onChange={(value) => {
                  setDraft(setField(draft, axis, value))
                }}
              />
            ))}
          </Stack>
          <PagesEditor
            pages={draft.pages}
            onChange={(pages) => {
              setDraft({ ...draft, pages })
            }}
          />
        </EventFormContext>
      </DialogContent>
      {stored !== initial ? (
        <Alert severity="warning">
          This event changed while you were editing it. Saving replaces that change.
        </Alert>
      ) : null}
      {problem && !confirming ? (
        <Alert severity="error" sx={{ whiteSpace: 'pre-wrap' }}>
          {problem}
        </Alert>
      ) : null}
      {confirming ? (
        <Alert
          severity="warning"
          action={
            <>
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  setConfirming(false)
                }}
              >
                Keep editing
              </Button>
              <Button color="inherit" size="small" onClick={close}>
                Discard
              </Button>
            </>
          }
        >
          Discard the changes to this event?
        </Alert>
      ) : null}
      <DialogActions>
        <Button onClick={cancel}>Cancel</Button>
        <Button variant="contained" onClick={save}>
          Save event
        </Button>
      </DialogActions>
    </Dialog>
  )
}

/**
 * The event editor. It works on a draft, which may be invalid while it is being written; Save
 * validates it and stores it, new switch and variable names included, as one undo step.
 */
export const EventEditorDialog = () => {
  const target = useAppSelector((state) => state.editorUi.eventEditor)
  const map = useAppSelector(selectEditedEventMap)
  if (!target || !map) return null
  return (
    <Editor
      key={`${target.mapId}:${target.eventId}`}
      map={map}
      stored={map.events.find((event) => event.id === target.eventId)}
    />
  )
}
