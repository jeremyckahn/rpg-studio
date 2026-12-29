import AddIcon from '@mui/icons-material/Add'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import {
  Button,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Tooltip,
  Typography,
} from '@mui/material'

import { freeCell, newEvent } from '../../canvas/events.ts'
import { selectCurrentMap, selectSelectedEvent } from '../../store/index.ts'
import { editorUiSlice } from '../../store/slices/editorUi.ts'
import { projectActions } from '../../store/slices/project.ts'
import { Section } from '../fields.tsx'
import { useAppDispatch, useAppSelector } from '../services.tsx'

/** The events of the current map: select, edit, delete, or add one without the canvas. */
export const EventsSection = () => {
  const dispatch = useAppDispatch()
  const map = useAppSelector(selectCurrentMap)
  const selected = useAppSelector(selectSelectedEvent)
  if (!map) return null
  const cell = freeCell(map)

  return (
    <Section title="Events">
      {map.events.length === 0 ? (
        <Typography variant="caption" color="text.secondary">
          No events yet. Pick the Events tool and click a cell of the map, or add one here.
        </Typography>
      ) : (
        <List dense disablePadding aria-label="Events on this map">
          {map.events.map((event) => {
            const ref = { mapId: map.id, eventId: event.id }
            const name = event.name || `Event ${event.id}`
            return (
              <ListItem
                key={event.id}
                disablePadding
                sx={{ '& .MuiListItemButton-root': { pr: 10 } }}
                secondaryAction={
                  <>
                    <Tooltip title="Edit event">
                      <IconButton
                        size="small"
                        aria-label={`Edit ${name}`}
                        onClick={() => dispatch(editorUiSlice.actions.eventEditorOpened(ref))}
                      >
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete event">
                      <IconButton
                        size="small"
                        edge="end"
                        aria-label={`Delete ${name}`}
                        onClick={() => dispatch(projectActions.removeMapEvent(ref))}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </>
                }
              >
                <ListItemButton
                  selected={event.id === selected?.id}
                  onClick={() => dispatch(editorUiSlice.actions.eventSelected(ref))}
                >
                  <ListItemText
                    primary={`${event.id}. ${name}`}
                    secondary={`(${event.x}, ${event.y})`}
                    slotProps={{ primary: { noWrap: true } }}
                  />
                </ListItemButton>
              </ListItem>
            )
          })}
        </List>
      )}
      <Button
        size="small"
        variant="outlined"
        startIcon={<AddIcon />}
        disabled={!cell}
        onClick={() => {
          if (!cell) return
          const event = newEvent(map, cell)
          dispatch(projectActions.upsertMapEvent({ mapId: map.id, event }))
          dispatch(editorUiSlice.actions.eventEditorOpened({ mapId: map.id, eventId: event.id }))
        }}
      >
        Add event
      </Button>
    </Section>
  )
}
